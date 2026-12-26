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
