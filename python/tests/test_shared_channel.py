"""Spend caps and 402 handling when a channel is resumed or shared."""

from __future__ import annotations

import asyncio
import hashlib
import json
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

import httpx

from inferenx import AsyncInferenxTransport, InferenxSpendCapError, InferenxTransport
from inferenx.transport import TESTNET_PASSPHRASE, build_commitment_payload
from test_transport import CHANNEL_ID, make_test_stellar_seed

GATEWAY = "https://api.inferenx.incepture.dev"
CHAT_URL = f"{GATEWAY}/v1/chat/completions"


def sign(_channel: str, units: int, _secret: str) -> str:
    return hashlib.sha512(str(units).encode()).hexdigest()


class FakeGateway:
    """Reserves budget per request like the real gateway, so parallel callers race for credit."""

    def __init__(self, *, committed: int = 0, cost: int = 100, asset: str = "USDC") -> None:
        self.committed = committed
        self.signature = sign("", committed, "")
        self.reserved = 0
        self.billed = committed
        self.cost = cost
        self.asset = asset
        self.commits: list[int] = []
        self.commit_failures: list[int] = []
        self.lock = threading.Lock()

    def _start(self, request: httpx.Request) -> httpx.Response | None:
        """Returns a finished response, or None once budget is reserved."""
        path = request.url.path
        with self.lock:
            if path == "/v1/models":
                price = {"inputPriceUnitsPer1M": "1500000", "outputPriceUnitsPer1M": "6000000"}
                return httpx.Response(200, json={"data": [{"id": "cheap", **price}]})
            if path == f"/v1/channels/{CHANNEL_ID}":
                return httpx.Response(
                    200,
                    json={
                        "assetCode": self.asset,
                        "latestCommittedUnits": str(self.committed),
                        "latestSignatureHex": self.signature,
                    },
                )
            if path.endswith("/commit"):
                if self.commit_failures:
                    return httpx.Response(self.commit_failures.pop(0), json={"error": "x"})
                body = json.loads(request.content)
                units = int(body["cumulativeAmountUnits"])
                self.commits.append(units)
                if units > self.committed:
                    self.committed, self.signature = units, body["signatureHex"]
                return httpx.Response(200, json={"ok": True})
            required = self.billed + self.reserved + self.cost
            if required > self.committed:
                return httpx.Response(
                    402,
                    json={
                        "requiredCumulativeUnits": str(required),
                        "requiredDeltaUnits": str(required - self.committed),
                        "currentCommittedUnits": str(self.committed),
                        "currentCommittedSignatureHex": self.signature,
                    },
                )
            self.reserved += self.cost
            return None

    def _finish(self) -> httpx.Response:
        with self.lock:
            self.reserved -= self.cost
            self.billed += self.cost
        return httpx.Response(200, json={"ok": True})

    def handle(self, request: httpx.Request) -> httpx.Response:
        time.sleep(0.002)
        return self._start(request) or (time.sleep(0.02), self._finish())[1]

    async def handle_async(self, request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.002)
        early = self._start(request)
        if early is not None:
            return early
        await asyncio.sleep(0.02)
        return self._finish()

    def transport(self, **kwargs) -> InferenxTransport:
        return InferenxTransport(inner=httpx.MockTransport(self.handle), **_options(kwargs))

    def async_transport(self, **kwargs) -> AsyncInferenxTransport:
        return AsyncInferenxTransport(
            inner=httpx.MockTransport(self.handle_async), **_options(kwargs)
        )


def _options(overrides: dict) -> dict:
    seed, _ = make_test_stellar_seed()
    return {
        "channel_id": CHANNEL_ID,
        "commitment_secret": seed,
        "commitment_signer": sign,
        **overrides,
    }


def chat(transport: InferenxTransport) -> int:
    with httpx.Client(transport=transport) as client:
        return client.post(CHAT_URL, json={"model": "cheap", "max_tokens": 100}).status_code


async def chat_async(transport: AsyncInferenxTransport) -> int:
    async with httpx.AsyncClient(transport=transport) as client:
        return (await client.post(CHAT_URL, json={"model": "cheap", "max_tokens": 100})).status_code


class SharedChannelTests(unittest.TestCase):
    def test_resumes_a_channel_past_the_delta_cap_after_a_restart(self) -> None:
        gateway = FakeGateway(committed=5_000_000)
        self.assertEqual(chat(gateway.transport()), 200)
        self.assertEqual(gateway.commits, [5_000_100])

        gateway = FakeGateway(committed=5_000_000)
        self.assertEqual(asyncio.run(chat_async(gateway.async_transport())), 200)

    def test_rejects_a_claimed_total_without_our_signature(self) -> None:
        gateway = FakeGateway(committed=5_000_000)
        gateway.signature = "ab" * 64
        with self.assertRaises(InferenxSpendCapError):
            chat(gateway.transport())
        with self.assertRaises(InferenxSpendCapError):
            asyncio.run(chat_async(gateway.async_transport()))
        self.assertEqual(gateway.commits, [])

    def test_parallel_sync_requests_all_complete(self) -> None:
        for shared in (True, False):
            with self.subTest(shared_transport=shared):
                gateway = FakeGateway()
                one = gateway.transport()
                transports = [one if shared else gateway.transport() for _ in range(6)]
                with ThreadPoolExecutor(6) as pool:
                    self.assertEqual(list(pool.map(chat, transports)), [200] * 6)
                self.assertEqual((gateway.billed, gateway.reserved), (600, 0))

    def test_parallel_async_requests_all_complete(self) -> None:
        async def run(gateway: FakeGateway, shared: bool) -> list[int]:
            one = gateway.async_transport()
            return await asyncio.gather(
                *(chat_async(one if shared else gateway.async_transport()) for _ in range(6))
            )

        for shared in (True, False):
            with self.subTest(shared_transport=shared):
                self.assertEqual(asyncio.run(run(FakeGateway(), shared)), [200] * 6)

    def test_default_cap_follows_the_quoted_price(self) -> None:
        # 1,900,000 units is inside the checkpoint cap but far above this request's price.
        gateway = FakeGateway(cost=1_900_000)
        with self.assertRaisesRegex(InferenxSpendCapError, "default for this model"):
            chat(gateway.transport())
        with self.assertRaisesRegex(InferenxSpendCapError, "default for this model"):
            asyncio.run(chat_async(gateway.async_transport()))
        self.assertEqual(gateway.commits, [])

        self.assertEqual(chat(gateway.transport(max_cost_units_per_request=2_000_000)), 200)
        # XLM is not worth about a dollar, so the USD price says nothing about its units.
        self.assertEqual(chat(FakeGateway(cost=1_900_000, asset="XLM").transport()), 200)


class CommitmentTests(unittest.TestCase):
    # Returned by simulating prepare_commitment(110) on this Testnet channel.
    CONTRACT_OUTPUT = (
        "0000001100000001000000040000000f00000006616d6f756e7400000000000a0000000000000000000000000000006e0000000f000000076368616e6e656c000000001200000001c437f4413d9518c9e3a0874692ed09731a750a63b0915432"
        "5b4edb2621bf7cbc0000000f00000006646f6d61696e00000000000f000000086368616e636d6d740000000f000000076e6574776f726b000000000d00000020cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472"
    )

    def test_payload_matches_the_contract(self) -> None:
        payload = build_commitment_payload(
            "CDCDP5CBHWKRRSPDUCDUNEXNBFZRU5IKMOYJCVBSLNHNWJRBX56LY467", 110, TESTNET_PASSPHRASE
        )
        self.assertEqual(payload.hex(), self.CONTRACT_OUTPUT)

    def test_retries_transient_commit_failures(self) -> None:
        gateway = FakeGateway()
        gateway.commit_failures = [503, 500]
        self.assertEqual(chat(gateway.transport()), 200)
        gateway = FakeGateway()
        gateway.commit_failures = [503, 500]
        self.assertEqual(asyncio.run(chat_async(gateway.async_transport())), 200)

    def test_does_not_retry_a_rejected_commit(self) -> None:
        gateway = FakeGateway()
        gateway.commit_failures = [401, 401]
        with self.assertRaisesRegex(RuntimeError, "401"):
            chat(gateway.transport())
        self.assertEqual(gateway.commit_failures, [401])


NOTICE = {
    "code": "COST_LIMIT_REACHED",
    "message": "Stopped early.",
    "maxCostUnits": "5000",
    "costUnits": "4900",
    "options": [{"action": "raise_limit", "description": "Raise it.", "maxCostUnits": "9000"}],
}


class CostLimitTests(unittest.TestCase):
    def run_chat(self, response, *, use_async: bool, body: dict | None = None, **kwargs):
        """Returns the body the gateway received, the reply text and the reported notices."""
        sent: list[httpx.Request] = []
        notices: list[dict] = []

        def handle(request: httpx.Request) -> httpx.Response:
            if request.method != "POST":
                return httpx.Response(200, json={"data": []})
            sent.append(request)
            return response()

        options = _options({"on_cost_limit": notices.append, **kwargs})
        inner = httpx.MockTransport(handle)
        payload = {"model": "cheap", **(body or {})}
        if use_async:

            async def run() -> str:
                transport = AsyncInferenxTransport(inner=inner, **options)
                async with httpx.AsyncClient(transport=transport) as client:
                    return (await client.post(CHAT_URL, json=payload)).text

            text = asyncio.run(run())
        else:
            with httpx.Client(transport=InferenxTransport(inner=inner, **options)) as client:
                text = client.post(CHAT_URL, json=payload).text
        self.assertEqual(int(sent[0].headers["content-length"]), len(sent[0].content))
        return json.loads(sent[0].content), text, notices

    def test_sends_the_limit_and_reports_every_kind_of_notice(self) -> None:
        final = {"choices": [{"finish_reason": "cost_limit"}], "inferenx_cost_limit": NOTICE}
        refused = {**NOTICE, "code": "COST_LIMIT_TOO_LOW"}
        cases = {
            "json": (lambda: httpx.Response(200, json=final), NOTICE),
            "stream": (
                lambda: httpx.Response(
                    200,
                    headers={"content-type": "text/event-stream"},
                    content=f"data: {json.dumps(final)}\n\ndata: [DONE]\n\n".encode(),
                ),
                NOTICE,
            ),
            "refused": (
                lambda: httpx.Response(400, json={"error": {"message": "x"}, **refused}),
                refused,
            ),
        }
        for name, (response, expected) in cases.items():
            for use_async in (False, True):
                with self.subTest(name, use_async=use_async):
                    body, text, notices = self.run_chat(
                        response, use_async=use_async, max_cost_units_per_request=5000
                    )
                    self.assertEqual(body["max_cost_units"], "5000")
                    self.assertEqual(notices, [expected])
                    self.assertIn("COST_LIMIT", text)

    def test_the_lower_limit_wins_and_none_is_sent_by_default(self) -> None:
        def ok() -> httpx.Response:
            return httpx.Response(200, json={"ok": True})

        def sent_limit(own: str | None, limit: int | None) -> object:
            body = {"max_cost_units": own} if own else {}
            sent, _, _ = self.run_chat(
                ok, use_async=False, body=body, max_cost_units_per_request=limit
            )
            return sent.get("max_cost_units")

        self.assertIsNone(sent_limit(None, None))
        self.assertEqual(sent_limit("300", 5000), "300")
        self.assertEqual(sent_limit("9000", 5000), "5000")
        self.assertEqual(sent_limit("300", None), "300")

    def test_logs_a_warning_when_no_callback_is_given(self) -> None:
        with self.assertLogs("inferenx", "WARNING") as logs:
            self.run_chat(
                lambda: httpx.Response(200, json={"inferenx_cost_limit": NOTICE}),
                use_async=False,
                max_cost_units_per_request=5000,
                on_cost_limit=None,
            )
        self.assertIn("Stopped early.", logs.output[0])
        self.assertIn("- Raise it.", logs.output[0])

    def test_parallel_requests_do_not_trip_each_others_limit(self) -> None:
        gateway = FakeGateway()
        transport = gateway.transport(max_cost_units_per_request=150)
        with ThreadPoolExecutor(6) as pool:
            codes = list(pool.map(lambda _: chat(transport), range(6)))
        self.assertEqual(codes, [200] * 6)
        self.assertLessEqual(gateway.committed, 6 * 150)


if __name__ == "__main__":
    unittest.main()
