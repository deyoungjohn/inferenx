from __future__ import annotations

import asyncio
import base64
import json
import unittest

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PrivateFormat, NoEncryption

from inferenx import (
    AsyncInferenxTransport,
    CHANNEL_AUTH_SIGNATURE_HEADER,
    CHANNEL_AUTH_TIMESTAMP_HEADER,
    InferenxOriginMismatchError,
    InferenxReceiptVerificationError,
    InferenxSpendCapError,
    verify_receipt,
    InferenxTransport,
    build_channel_auth_message,
    decode_stellar_seed,
    sign_channel_auth_headers,
    stellar_public_key_from_seed,
)
from inferenx.auth import _VERSION_BYTE_SEED, _crc16_xmodem

CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH"


def make_test_stellar_seed() -> tuple[str, Ed25519PrivateKey]:
    priv = Ed25519PrivateKey.generate()
    raw = priv.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())
    body = bytes([_VERSION_BYTE_SEED]) + raw
    crc = _crc16_xmodem(body).to_bytes(2, "little")
    return base64.b32encode(body + crc).decode("ascii"), priv


def signed_receipt(gateway: tuple[str, Ed25519PrivateKey], cost_units: str) -> dict:
    seed, priv = gateway
    payload = {
        "channelId": CHANNEL_ID,
        "completionTokens": 1,
        "costUnits": cost_units,
        "cumulativeCommittedUnits": "0",
        "model": "m",
        "promptTokens": 1,
        "requestId": "req-1",
        "timestamp": "2026-12-26T00:00:00.000Z",
    }
    msg = ("inferenx:receipt:v1:" + json.dumps(payload, separators=(",", ":"))).encode("utf-8")
    return {
        **payload,
        "gatewayPublicKey": stellar_public_key_from_seed(seed),
        "gatewaySignature": priv.sign(msg).hex(),
    }


class InferenxPythonTransportTests(unittest.TestCase):
    def test_stellar_seed_and_pop_auth_signature(self) -> None:
        seed, priv = make_test_stellar_seed()
        self.assertEqual(len(decode_stellar_seed(seed)), 32)
        pub_str = stellar_public_key_from_seed(seed)
        self.assertTrue(pub_str.startswith("G"))

        body = b'{"model":"openai/gpt-4o-mini"}'
        headers = sign_channel_auth_headers(
            method="POST",
            path="/v1/chat/completions",
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            body=body,
            timestamp="1766700000000",
        )
        sig = bytes.fromhex(headers[CHANNEL_AUTH_SIGNATURE_HEADER])
        msg = build_channel_auth_message(
            method="POST",
            path="/v1/chat/completions",
            channel_id=CHANNEL_ID,
            timestamp=headers[CHANNEL_AUTH_TIMESTAMP_HEADER],
            body=body,
        )
        # Raises InvalidSignature on mismatch
        priv.public_key().verify(sig, msg)

    def test_sync_402_auto_commit_and_sse_checkpoint_stripping(self) -> None:
        seed, _ = make_test_stellar_seed()
        commits: list[dict] = []
        chat_calls = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal chat_calls
            if request.url.path == f"/v1/channels/{CHANNEL_ID}/commit":
                commits.append(json.loads(request.content.decode("utf-8")))
                return httpx.Response(200, json={"ok": True})

            if request.url.path == "/v1/chat/completions":
                chat_calls += 1
                self.assertEqual(request.headers["x-inferenx-channel-id"], CHANNEL_ID)
                self.assertIn(CHANNEL_AUTH_SIGNATURE_HEADER, request.headers)
                if chat_calls == 1:
                    return httpx.Response(
                        402,
                        json={"requiredCumulativeUnits": "5000", "currentCommittedUnits": "0"},
                    )
                sse = (
                    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'
                    f'event: mpp_checkpoint\ndata: {{"channelId":"{CHANNEL_ID}","requiredCumulativeUnits":"9000"}}\n\n'
                    'data: {"choices":[{"delta":{"content":"Stellar"}}]}\n\n'
                    'event: mpp_receipt\ndata: {"signatureHex":"ab"}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream; charset=utf-8"},
                    content=sse.encode("utf-8"),
                )
            return httpx.Response(404)

        transport = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            commitment_signer=lambda ch, amt, sec: "ab" * 64,
            inner=httpx.MockTransport(handler),
        )

        with httpx.Client(transport=transport) as client:
            with client.stream(
                "POST",
                "https://api.inferenx.incepture.dev/v1/chat/completions",
                json={"model": "openai/gpt-4o-mini", "messages": [], "stream": True},
            ) as res:
                self.assertEqual(res.status_code, 200)
                body = res.read().decode("utf-8")

        self.assertEqual(chat_calls, 2)
        self.assertEqual([c["cumulativeAmountUnits"] for c in commits], ["5000", "9000"])
        self.assertIn("Hello ", body)
        self.assertIn("Stellar", body)
        self.assertNotIn("mpp_checkpoint", body)
        self.assertNotIn("mpp_receipt", body)

    def test_spend_cap_rejection(self) -> None:
        seed, _ = make_test_stellar_seed()

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                402,
                json={"requiredCumulativeUnits": "5000000", "currentCommittedUnits": "0"},
            )

        transport = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            max_cost_units_per_request=10_000,
            commitment_signer=lambda ch, amt, sec: "ab" * 64,
            inner=httpx.MockTransport(handler),
        )

        with httpx.Client(transport=transport) as client:
            with self.assertRaises(InferenxSpendCapError):
                client.post(
                    "https://api.inferenx.incepture.dev/v1/chat/completions",
                    json={"model": "openai/gpt-4o-mini", "messages": []},
                )

    def test_a_limit_is_not_used_up_by_what_an_earlier_answer_still_owes(self) -> None:
        """The gateway bills 900 for the first answer, of which 500 was signed while it streamed."""
        seed, _ = make_test_stellar_seed()
        gateway = make_test_stellar_seed()
        signed: list[int] = []
        asked = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal asked
            if request.url.path.endswith("/commit"):
                signed.append(int(json.loads(request.content)["cumulativeAmountUnits"]))
                return httpx.Response(200, json={"ok": True})
            if request.url.path != "/v1/chat/completions":
                return httpx.Response(404)
            asked += 1
            required = 500 if asked <= 2 else 900 + 100
            if not signed or signed[-1] < required:
                return httpx.Response(402, json={"requiredCumulativeUnits": str(required), "currentCommittedUnits": "0"})
            receipt = json.dumps(signed_receipt(gateway, "900" if required == 500 else "100"))
            return httpx.Response(200, headers={"x-inferenx-receipt": receipt}, json={"choices": []})

        transport = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            commitment_signer=lambda ch, amt, sec: "ab" * 64,
            inner=httpx.MockTransport(handler),
        )
        url = "https://api.inferenx.incepture.dev/v1/chat/completions"
        with httpx.Client(transport=transport) as client:
            client.post(url, json={"model": "openai/gpt-4o-mini", "messages": []})
            limited = {"model": "openai/gpt-4o-mini", "messages": [], "max_cost_units": "150"}
            self.assertEqual(client.post(url, json=limited).status_code, 200)
            self.assertEqual(signed, [500, 1000])
            # Only that debt is let through: a request above its own limit is still refused.
            asked = 2
            signed.clear()
            transport._tracker.max_cost_units_per_request = None
            with self.assertRaises(InferenxSpendCapError):
                transport._tracker.assert_within_cap(
                    2000, transport._tracker.begin(150, explicit=True)
                )

    def test_receipts_cannot_lift_the_spending_cap(self) -> None:
        """A gateway that sends 500 receipts for one answer must not get more than two caps signed."""
        gateway = make_test_stellar_seed()
        valid = signed_receipt(gateway, "1000")
        for name, receipt in (("valid", valid), ("forged", {**valid, "gatewaySignature": "ab" * 64})):
            for is_async in (False, True):
                with self.subTest(receipts=name, is_async=is_async):
                    self._attack_with_receipts(receipt, is_async)

    def _attack_with_receipts(self, receipt: dict, is_async: bool) -> None:
        seed, _ = make_test_stellar_seed()
        signed = [0]
        answers = 0

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal answers
            if request.url.path.endswith("/commit"):
                signed.append(int(json.loads(request.content)["cumulativeAmountUnits"]))
                return httpx.Response(200, json={"ok": True})
            if request.url.path != "/v1/chat/completions":
                return httpx.Response(404)
            required = 100 if answers == 0 else 500_000
            if signed[-1] < required:
                return httpx.Response(402, json={"requiredCumulativeUnits": str(required), "currentCommittedUnits": "0"})
            answers += 1
            events = f"event: mpp_receipt\ndata: {json.dumps(receipt)}\n\n" * 500
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, content=(events + "data: [DONE]\n\n").encode()
            )

        url = "https://api.inferenx.incepture.dev/v1/chat/completions"
        body = {"model": "m", "messages": [], "stream": True}
        options = {
            "channel_id": CHANNEL_ID,
            "commitment_secret": seed,
            "max_cost_units_per_request": 1000,
        }
        if is_async:

            async def sign(ch: str, amt: int, sec: str) -> str:
                return "ab" * 64

            async def async_handler(request: httpx.Request) -> httpx.Response:
                return handler(request)

            async def run() -> None:
                transport = AsyncInferenxTransport(
                    **options, commitment_signer=sign, inner=httpx.MockTransport(async_handler)
                )
                async with httpx.AsyncClient(transport=transport) as client:
                    await client.post(url, json=body)
                    with self.assertRaises(InferenxSpendCapError):
                        await client.post(url, json=body)

            asyncio.run(run())
        else:
            transport = InferenxTransport(
                **options, commitment_signer=lambda ch, amt, sec: "ab" * 64, inner=httpx.MockTransport(handler)
            )
            with httpx.Client(transport=transport) as client:
                client.post(url, json=body)
                with self.assertRaises(InferenxSpendCapError):
                    client.post(url, json=body)
        self.assertLessEqual(max(signed), 2000)

    def test_async_402_and_sse_checkpoint(self) -> None:
        seed, _ = make_test_stellar_seed()
        commits: list[dict] = []
        chat_calls = 0

        async def handler(request: httpx.Request) -> httpx.Response:
            nonlocal chat_calls
            if request.url.path == f"/v1/channels/{CHANNEL_ID}/commit":
                commits.append(json.loads(request.content.decode("utf-8")))
                return httpx.Response(200, json={"ok": True})
            if request.url.path == "/v1/chat/completions":
                chat_calls += 1
                if chat_calls == 1:
                    return httpx.Response(402, json={"requiredCumulativeUnits": "2500"})
                sse = (
                    'data: {"choices":[{"delta":{"content":"Async OK"}}]}\n\n'
                    f'event: mpp_checkpoint\ndata: {{"channelId":"{CHANNEL_ID}","requiredCumulativeUnits":"4000"}}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream"},
                    content=sse.encode("utf-8"),
                )
            return httpx.Response(404)

        async def run() -> str:
            transport = AsyncInferenxTransport(
                channel_id=CHANNEL_ID,
                commitment_secret=seed,
                commitment_signer=lambda ch, amt, sec: "cd" * 64,
                inner=httpx.MockTransport(handler),
            )
            async with httpx.AsyncClient(transport=transport) as client:
                async with client.stream(
                    "POST",
                    "https://api.inferenx.incepture.dev/v1/chat/completions",
                    json={"model": "openai/gpt-4o-mini", "messages": [], "stream": True},
                ) as res:
                    self.assertEqual(res.status_code, 200)
                    return (await res.aread()).decode("utf-8")

        body = asyncio.run(run())
        self.assertEqual(chat_calls, 2)
        self.assertEqual([c["cumulativeAmountUnits"] for c in commits], ["2500", "4000"])
        self.assertIn("Async OK", body)
        self.assertNotIn("mpp_checkpoint", body)


    def test_from_agent_token(self) -> None:
        seed, _ = make_test_stellar_seed()
        payload = json.dumps(
            {
                "v": 1,
                "network": "mainnet",
                "gatewayUrl": "https://api.inferenx.incepture.dev",
                "channelId": CHANNEL_ID,
                "assetCode": "USDC",
                "commitmentSecret": seed,
            }
        ).encode("utf-8")
        token = "ifx_tok_v1." + base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
        sync_t = InferenxTransport.from_agent_token(token)
        self.assertEqual(sync_t.channel_id, CHANNEL_ID)
        self.assertEqual(sync_t.network, "mainnet")
        async_t = AsyncInferenxTransport.from_agent_token(token)
        self.assertEqual(async_t.channel_id, CHANNEL_ID)
        self.assertEqual(async_t.network, "mainnet")


    def test_origin_pinning_rejects_third_party_host(self) -> None:
        seed, _ = make_test_stellar_seed()
        payload = json.dumps(
            {
                "v": 1,
                "network": "mainnet",
                "gatewayUrl": "https://api.inferenx.incepture.dev",
                "channelId": CHANNEL_ID,
                "assetCode": "USDC",
                "commitmentSecret": seed,
            }
        ).encode("utf-8")
        token = "ifx_tok_v1." + base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
        transport = InferenxTransport.from_agent_token(
            token,
            inner=httpx.MockTransport(lambda req: httpx.Response(200)),
        )
        with httpx.Client(transport=transport) as client:
            with self.assertRaises(InferenxOriginMismatchError):
                client.post(
                    "https://evil.example.com/v1/chat/completions",
                    json={"model": "openai/gpt-4o-mini", "messages": []},
                )

    def test_without_allowed_origin_only_the_hosted_gateway_is_signed_for(self) -> None:
        seed, _ = make_test_stellar_seed()
        seen: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request.url.host)
            return httpx.Response(200, json={"ok": True})

        def ask(url: str, **options) -> None:
            transport = InferenxTransport(
                channel_id=CHANNEL_ID,
                commitment_secret=seed,
                commitment_signer=lambda *_: "00" * 64,
                inner=httpx.MockTransport(handler),
                **options,
            )
            with httpx.Client(transport=transport) as client:
                client.post(f"{url}/v1/chat/completions", json={"model": "m", "messages": []})

        for network in ("mainnet", "testnet"):
            with self.assertRaises(InferenxOriginMismatchError):
                ask("https://not-the-gateway.example", network=network)
        with self.assertRaises(InferenxOriginMismatchError):
            ask("https://api.inferenx.incepture.dev", network="testnet")
        self.assertEqual(seen, [])

        ask("https://testnet-api.inferenx.incepture.dev", network="testnet")
        ask("https://gateway.example", allowed_origin="https://gateway.example")
        self.assertEqual(set(seen), {"testnet-api.inferenx.incepture.dev", "gateway.example"})
        with self.assertRaises(ValueError):
            ask("https://api.inferenx.incepture.dev", network="staging")

    def test_verify_receipt_ed25519(self) -> None:
        seed, priv = make_test_stellar_seed()
        gw_pub = stellar_public_key_from_seed(seed)
        canonical_obj = {
            "channelId": CHANNEL_ID,
            "completionTokens": 12,
            "costUnits": "100",
            "cumulativeCommittedUnits": "500",
            "model": "openai/gpt-4o-mini",
            "promptTokens": 8,
            "requestId": "req-1",
            "timestamp": "2026-12-26T00:00:00.000Z",
        }
        msg = ("inferenx:receipt:v1:" + json.dumps(canonical_obj, separators=(",", ":"))).encode("utf-8")
        sig_hex = priv.sign(msg).hex()
        receipt = {**canonical_obj, "gatewayPublicKey": gw_pub, "gatewaySignature": sig_hex}
        self.assertTrue(verify_receipt(receipt, gw_pub))
        self.assertFalse(verify_receipt(receipt, "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"))



    def test_runtime_receipt_verification_sse_and_header(self) -> None:
        seed, _ = make_test_stellar_seed()
        gw_seed, gw_priv = make_test_stellar_seed()
        gw_pub = stellar_public_key_from_seed(gw_seed)

        canonical_obj = {
            "channelId": CHANNEL_ID,
            "completionTokens": 6,
            "costUnits": "100",
            "cumulativeCommittedUnits": "500",
            "model": "openai/gpt-4o-mini",
            "promptTokens": 4,
            "requestId": "req-rt-1",
            "timestamp": "2026-12-26T00:00:00.000Z",
        }
        msg = ("inferenx:receipt:v1:" + json.dumps(canonical_obj, separators=(",", ":"))).encode("utf-8")
        good_receipt = {
            **canonical_obj,
            "gatewayPublicKey": gw_pub,
            "gatewaySignature": gw_priv.sign(msg).hex(),
        }
        bad_receipt = {**good_receipt, "costUnits": "999999"}

        # 1. Valid SSE mpp_receipt updates last_receipt_verified=True
        sse_good = (
            'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'
            f'event: mpp_receipt\ndata: {json.dumps(good_receipt)}\n\n'
            "data: [DONE]\n\n"
        )
        t_good = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            expected_gateway_public_key=gw_pub,
            inner=httpx.MockTransport(
                lambda req: httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream"},
                    content=sse_good.encode("utf-8"),
                )
            ),
        )
        with httpx.Client(transport=t_good) as client:
            with client.stream(
                "POST",
                "https://api.inferenx.incepture.dev/v1/chat/completions",
                json={"model": "openai/gpt-4o-mini", "messages": [], "stream": True},
            ) as res:
                res.read()
        self.assertTrue(t_good.last_receipt_verified)

        # 2. Tampered SSE mpp_receipt raises InferenxReceiptVerificationError when pinned
        sse_bad = (
            'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'
            f'event: mpp_receipt\ndata: {json.dumps(bad_receipt)}\n\n'
            "data: [DONE]\n\n"
        )
        t_bad = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            expected_gateway_public_key=gw_pub,
            inner=httpx.MockTransport(
                lambda req: httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream"},
                    content=sse_bad.encode("utf-8"),
                )
            ),
        )
        with httpx.Client(transport=t_bad) as client:
            with self.assertRaises(InferenxReceiptVerificationError):
                with client.stream(
                    "POST",
                    "https://api.inferenx.incepture.dev/v1/chat/completions",
                    json={"model": "openai/gpt-4o-mini", "messages": [], "stream": True},
                ) as res:
                    res.read()
        self.assertFalse(t_bad.last_receipt_verified)

        # 3. Non-streaming x-inferenx-receipt header verified & enforced when pinned
        t_hdr = InferenxTransport(
            channel_id=CHANNEL_ID,
            commitment_secret=seed,
            expected_gateway_public_key=gw_pub,
            inner=httpx.MockTransport(
                lambda req: httpx.Response(
                    200,
                    headers={"x-inferenx-receipt": json.dumps(bad_receipt)},
                    json={"choices": []},
                )
            ),
        )
        with httpx.Client(transport=t_hdr) as client:
            with self.assertRaises(InferenxReceiptVerificationError):
                client.post(
                    "https://api.inferenx.incepture.dev/v1/chat/completions",
                    json={"model": "openai/gpt-4o-mini", "messages": []},
                )
        self.assertFalse(t_hdr.last_receipt_verified)

if __name__ == "__main__":
    unittest.main()
