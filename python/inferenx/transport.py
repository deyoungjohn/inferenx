"""Drop-in sync & async `httpx` transports for Inferenx Stellar Soroban MPP channels."""

from __future__ import annotations

import base64
import binascii
import hashlib
import inspect
import json
import logging
import random
import struct
import threading
import time
from dataclasses import dataclass
from typing import Awaitable, Callable, Iterator, AsyncIterator, Optional, Union

import anyio
import httpx

from urllib.parse import urlparse
from .auth import decode_agent_token, is_allowed_gateway_url, private_key_from_stellar_seed, sign_channel_auth_headers, verify_receipt

DEFAULT_MAX_COST_UNITS_PER_REQUEST = 10_000_000   # 1.00 USD (7 decimals)
DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT = 2_000_000  # 0.20 USD per checkpoint
# When max_cost_units_per_request is not set, a request may spend this multiple of its quoted
# worst-case price, within these bounds. The margin is wide because one signature covers the whole
# channel: with several signers, one can end up authorizing its siblings' usage too.
DEFAULT_COST_CAP_MULTIPLIER = 16
MIN_DEFAULT_COST_CAP_UNITS = 500_000  # 0.05 USD
GATEWAY_DEFAULT_OUTPUT_TOKENS = 2048
MODEL_PRICE_CACHE_SECONDS = 600
# Assets worth at least about 1 USD, where USD prices are a safe upper bound in asset units.
USD_PRICED_ASSETS = {"USDC", "PYUSD", "USDT0", "USDE", "EURC"}
MAX_402_ATTEMPTS = 12
MAX_COMMIT_ATTEMPTS = 5
RETRYABLE_COMMIT_STATUSES = {429, 500, 502, 503, 504}
# A gateway of your own needs `allowed_origin`. Without it, only these get signed requests.
HOSTED_GATEWAYS = {
    "mainnet": "https://api.inferenx.incepture.dev",
    "testnet": "https://testnet-api.inferenx.incepture.dev",
}
MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015"
TESTNET_PASSPHRASE = "Test SDF Network ; September 2015"

logger = logging.getLogger("inferenx")

CostLimitCallback = Callable[[dict], None]
SyncCommitmentSigner = Callable[[str, int, str], str]
AsyncCommitmentSigner = Callable[[str, int, str], Union[str, Awaitable[str]]]


class InferenxSpendCapError(RuntimeError):
    """Raised when a gateway 402 or mpp_checkpoint exceeds configured client spend caps."""


class InferenxOriginMismatchError(RuntimeError):
    """Raised when a request targets an origin that does not match the pinned Inferenx gateway."""


class InferenxReceiptVerificationError(RuntimeError):
    """Raised when a gateway Ed25519 receipt fails verification against expected_gateway_public_key."""


def _normalize_origin(url: str) -> str:
    p = urlparse(url)
    return f"{p.scheme.lower()}://{p.netloc.lower()}"


def _pinned_origin(allowed_origin: Optional[str], network: str) -> str:
    """The one address that may see signatures. They would let any other server pose as the caller."""
    if allowed_origin is None:
        if network not in HOSTED_GATEWAYS:
            raise ValueError(f"network must be mainnet or testnet, not {network!r}")
        return HOSTED_GATEWAYS[network]
    if not is_allowed_gateway_url(allowed_origin):
        raise ValueError("allowed_origin must use https:// (or http:// on loopback only)")
    return _normalize_origin(allowed_origin)


def prepare_and_sign_commitment(
    channel_id: str,
    cumulative_amount_units: int,
    commitment_secret: str,
    *,
    network: str = "mainnet",
    rpc_url: Optional[str] = None,
    network_passphrase: Optional[str] = None,
) -> str:
    """Signs the payload of `Channel::prepare_commitment(i128)`.

    The payload is built locally, so no RPC call or `stellar-sdk` install is needed. `rpc_url` is
    accepted for backwards compatibility and ignored.
    """
    del rpc_url
    passphrase = network_passphrase or (
        MAINNET_PASSPHRASE if network == "mainnet" else TESTNET_PASSPHRASE
    )
    payload = build_commitment_payload(channel_id, cumulative_amount_units, passphrase)
    return private_key_from_stellar_seed(commitment_secret).sign(payload).hex()


def _xdr_opaque(data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + data + b"\0" * (-len(data) % 4)


def build_commitment_payload(
    channel_id: str, cumulative_amount_units: int, network_passphrase: str
) -> bytes:
    """Returns the bytes `Channel::prepare_commitment` returns: an XDR-encoded `Commitment` map."""
    symbol, i128, address, scbytes, scmap = 15, 10, 18, 13, 17
    contract_address = 1

    def key(name: bytes) -> bytes:
        return struct.pack(">I", symbol) + _xdr_opaque(name)

    # Soroban orders struct fields by name.
    return b"".join(
        (
            struct.pack(">III", scmap, 1, 4),
            key(b"amount"),
            struct.pack(">I", i128) + cumulative_amount_units.to_bytes(16, "big", signed=True),
            key(b"channel"),
            struct.pack(">II", address, contract_address) + _decode_contract_id(channel_id),
            key(b"domain"),
            key(b"chancmmt"),
            key(b"network"),
            struct.pack(">I", scbytes)
            + _xdr_opaque(hashlib.sha256(network_passphrase.encode("utf-8")).digest()),
        )
    )


def _decode_contract_id(channel_id: str) -> bytes:
    raw = base64.b32decode(channel_id)
    if len(raw) != 35 or raw[0] != 2 << 3 or binascii.crc_hqx(raw[:33], 0) != int.from_bytes(
        raw[33:], "little"
    ):
        raise ValueError(f"Invalid contract ID: {channel_id}")
    return raw[1:33]


def _commit_retry_delay(attempt: int) -> float:
    """0.1-0.2 s, doubling: all attempts together stay well inside a checkpoint deadline."""
    return 0.1 * 2**attempt * (1 + random.random())


def _should_attach_channel_auth(path: str) -> bool:
    return (
        path.startswith("/v1/chat/completions")
        or path.startswith("/v1/images/generations")
        or path.startswith("/v1/channels/")
    )


def _strip_mpp_and_extract_events(
    raw_lines: list[str],
    *,
    passthrough_mpp: bool,
) -> tuple[list[dict], list[object], list[bytes]]:
    """Parses complete SSE frames from `raw_lines` (which ends with empty separator line).

    Returns `(checkpoints_to_sign, receipts_to_verify, bytes_to_forward)`.
    """
    event_name = "message"
    data_lines: list[str] = []
    for line in raw_lines:
        stripped = line.strip()
        if stripped.startswith("event:"):
            event_name = stripped[6:].strip()
        elif stripped.startswith("data:"):
            data_lines.append(stripped[5:].strip())

    checkpoints: list[dict] = []
    receipts: list[object] = []
    if event_name == "mpp_checkpoint" and data_lines:
        try:
            checkpoints.append(json.loads("\n".join(data_lines)))
        except json.JSONDecodeError:
            pass
    elif event_name == "mpp_receipt" and data_lines:
        try:
            receipts.append(json.loads("\n".join(data_lines)))
        except json.JSONDecodeError:
            receipts.append(None)

    if event_name.startswith("mpp_") and not passthrough_mpp:
        return checkpoints, receipts, []

    frame_bytes = ("\n".join(raw_lines) + "\n\n").encode("utf-8")
    return checkpoints, receipts, [frame_bytes]


@dataclass
class _SpendGuard:
    """What a single in-flight request may authorize."""

    baseline: int
    max_cost: int
    explicit: bool
    released: bool = False
    # One request has one cost, however many receipts the gateway sends for it.
    cost_recorded: bool = False


def _parse_units(value: object) -> Optional[int]:
    text = str(value)
    return int(text) if text.isascii() and text.isdigit() and int(text) > 0 else None


def _apply_cost_limit(path: str, body: bytes, limit: Optional[int]) -> tuple[bytes, Optional[int]]:
    """Adds a cost limit to an inference request, keeping a lower one the caller already set."""
    if not path.endswith(("/chat/completions", "/images/generations")):
        return body, limit
    try:
        payload = json.loads(body)
    except ValueError:
        return body, limit
    if not isinstance(payload, dict):
        return body, limit
    own = _parse_units(payload.get("max_cost_units"))
    if limit is None or (own is not None and own <= limit):
        return body, own
    payload["max_cost_units"] = str(limit)
    return json.dumps(payload).encode("utf-8"), limit


def _cost_limit_notice(data: object) -> Optional[dict]:
    """Finds the gateway's explanation of how a cost limit shaped an answer, if there is one."""
    if not isinstance(data, dict):
        return None
    if data.get("code") == "COST_LIMIT_TOO_LOW":
        return {key: value for key, value in data.items() if key != "error"}
    notice = data.get("inferenx_cost_limit")
    return notice if isinstance(notice, dict) else None


def _frame_cost_limit_notice(frame: bytes) -> Optional[dict]:
    if b'"inferenx_cost_limit"' not in frame:
        return None
    data = [line[5:].strip() for line in frame.splitlines() if line.startswith(b"data:")]
    try:
        return _cost_limit_notice(json.loads(b"\n".join(data)))
    except ValueError:
        return None


def format_cost_limit_notice(notice: dict) -> str:
    """Renders a cost limit notice and its options as plain text."""
    options = notice.get("options") or []
    lines = [str(notice.get("message", ""))]
    if options:
        lines += ["Options:", *(f"- {option.get('description', '')}" for option in options)]
    return "\n".join(lines)


def _log_cost_limit(notice: dict) -> None:
    logger.warning("%s", format_cost_limit_notice(notice))


class _SpendTracker:
    """Signed totals and spend caps for one channel. Thread-safe."""

    def __init__(
        self,
        *,
        channel_id: str,
        max_cost_units_per_request: Optional[int],
        max_delta_units_per_checkpoint: int,
    ) -> None:
        if max_cost_units_per_request is not None and max_cost_units_per_request <= 0:
            raise ValueError("max_cost_units_per_request must be greater than zero")
        self.channel_id = channel_id
        self.max_cost_units_per_request = max_cost_units_per_request
        self.max_delta_units_per_checkpoint = max_delta_units_per_checkpoint
        self.last_signed_units = 0
        # Signed total when this client started, plus what its own requests cost since.
        self._accounted_units: Optional[int] = None
        self.hydrated = False
        self.asset_code = ""
        self._in_flight = 0
        # Highest total the caps of requests now in flight allow. Pooled, so parallel
        # requests do not count each other's spend against their own cap.
        self._pooled_ceiling: Optional[int] = None
        self._catalogs: dict[str, tuple[float, list]] = {}
        self._lock = threading.RLock()

    def begin(self, max_cost: int, *, explicit: bool) -> _SpendGuard:
        with self._lock:
            self._in_flight += 1
            if self._accounted_units is None:
                self._accounted_units = self.last_signed_units
            # The end of an answer can cost a little more than was signed while it streamed. The
            # gateway asks for that with the next request, but it is not a cost of the next request.
            baseline = max(self.last_signed_units, self._accounted_units)
            pooled = baseline if self._pooled_ceiling is None else self._pooled_ceiling
            self._pooled_ceiling = pooled + max_cost
            return _SpendGuard(baseline=baseline, max_cost=max_cost, explicit=explicit)

    def end(self, guard: _SpendGuard) -> None:
        with self._lock:
            if guard.released:
                return
            guard.released = True
            self._in_flight -= 1
            if self._in_flight == 0:
                self._pooled_ceiling = None

    def record_cost(self, guard: _SpendGuard, receipt: object) -> None:
        """Remembers what a request cost, from one verified receipt and never above its own limit."""
        if not isinstance(receipt, dict) or receipt.get("channelId") != self.channel_id:
            return
        cost = _parse_units(receipt.get("costUnits"))
        if cost is not None:
            with self._lock:
                if guard.cost_recorded:
                    return
                guard.cost_recorded = True
                self._accounted_units = (self._accounted_units or 0) + min(cost, guard.max_cost)

    def _ceiling(self, guard: _SpendGuard) -> int:
        own = guard.baseline + guard.max_cost
        if self._pooled_ceiling is None:
            return own
        return self._pooled_ceiling

    def assert_within_cap(self, required_units: int, guard: _SpendGuard) -> None:
        with self._lock:
            if required_units <= 0:
                raise InferenxSpendCapError(f"Invalid required cumulative units: {required_units}")
            delta = required_units - self.last_signed_units
            if delta > self.max_delta_units_per_checkpoint:
                raise InferenxSpendCapError(
                    f"Checkpoint delta {delta} exceeds max_delta_units_per_checkpoint "
                    f"({self.max_delta_units_per_checkpoint})"
                )
            if required_units > self._ceiling(guard):
                hint = (
                    ""
                    if guard.explicit
                    else ", the default for this model and max_tokens; "
                    "set max_cost_units_per_request to change it"
                )
                raise InferenxSpendCapError(
                    f"Request spend {required_units - guard.baseline} exceeds "
                    f"max_cost_units_per_request ({guard.max_cost}{hint})"
                )

    def record_signed(self, cumulative_units: int) -> None:
        with self._lock:
            if cumulative_units > self.last_signed_units:
                self.last_signed_units = cumulative_units

    def accept_proven(self, cumulative_units: int, guard: Optional[_SpendGuard] = None) -> bool:
        """Adopts a total this key already signed elsewhere. Callers must have verified the proof."""
        with self._lock:
            raised_by = cumulative_units - self.last_signed_units
            if raised_by <= 0:
                return False
            self.last_signed_units = cumulative_units
            if self._accounted_units is not None:
                self._accounted_units += raised_by
            if guard is not None:
                guard.baseline += raised_by
                if self._pooled_ceiling is not None:
                    self._pooled_ceiling += raised_by
            return True

    def commitment_target(self, challenge: dict, guard: _SpendGuard, attempt: int) -> int:
        """The total to sign for a 402, with headroom for sibling requests, within the caps."""
        required = int(challenge["requiredCumulativeUnits"])
        with self._lock:
            # Losing a race means other signers are active too, so widen headroom on each retry.
            contenders = self._in_flight - 1 + attempt
            if contenders > 0:
                single = int(challenge.get("requiredDeltaUnits") or 0)
                if single <= 0:
                    single = max(0, required - self.last_signed_units)
                limit = min(
                    self.last_signed_units + self.max_delta_units_per_checkpoint,
                    self._ceiling(guard),
                )
                required = max(required, min(required + single * contenders, limit))
        self.assert_within_cap(required, guard)
        return required

    def cached_catalog(self, path: str) -> Optional[list]:
        with self._lock:
            cached = self._catalogs.get(path)
        if cached and time.monotonic() - cached[0] < MODEL_PRICE_CACHE_SECONDS:
            return cached[1]
        return None

    def store_catalog(self, path: str, payload: object) -> list:
        data = payload.get("data") if isinstance(payload, dict) else None
        entries = data if isinstance(data, list) else []
        with self._lock:
            self._catalogs[path] = (time.monotonic(), entries)
        return entries

    def note_status(self, payload: object) -> Optional[tuple[int, str]]:
        """Reads a channel status and returns the total and signature it claims for this key."""
        if not isinstance(payload, dict):
            return None
        self.asset_code = str(payload.get("assetCode") or self.asset_code)
        return _claimed_total(payload.get("latestCommittedUnits"), payload.get("latestSignatureHex"))

    def default_cap(self, catalog: list, body: bytes, *, network: str, images: bool) -> int:
        """Bounds a request by its own quoted price; the flat ceiling applies when that is unknown."""
        if network != "testnet" and self.asset_code.upper() not in USD_PRICED_ASSETS:
            return DEFAULT_MAX_COST_UNITS_PER_REQUEST
        try:
            request = json.loads(body)
            entry = next(m for m in catalog if m.get("id") == request.get("model"))
            if images:
                quoted = int(entry["priceUnitsPerImage"]) * int(request.get("n") or 1)
            else:
                # Two bytes per token over-counts prompts in practice; the multiplier absorbs the rest.
                prompt_tokens = -(-len(body) // 2)
                output_tokens = int(request.get("max_tokens") or GATEWAY_DEFAULT_OUTPUT_TOKENS)
                quoted = -(-prompt_tokens * int(entry["inputPriceUnitsPer1M"]) // 1_000_000) + -(
                    -output_tokens * int(entry["outputPriceUnitsPer1M"]) // 1_000_000
                )
        except (AttributeError, KeyError, StopIteration, TypeError, ValueError):
            return DEFAULT_MAX_COST_UNITS_PER_REQUEST
        cap = max(MIN_DEFAULT_COST_CAP_UNITS, quoted * DEFAULT_COST_CAP_MULTIPLIER)
        return min(cap, DEFAULT_MAX_COST_UNITS_PER_REQUEST)


def _claimed_total(units: object, signature: object) -> Optional[tuple[int, str]]:
    try:
        total = int(str(units))
    except ValueError:
        return None
    if total <= 0 or not isinstance(signature, str) or len(signature) != 128:
        return None
    return total, signature.lower()


def _json_or_none(res: httpx.Response) -> object:
    if res.status_code != 200:
        return None
    try:
        return res.json()
    except ValueError:
        return None


def _retry_delay(attempt: int) -> float:
    """Jitter so separate signers sharing a channel do not retry in lockstep."""
    return random.random() * min(1.0, 0.05 * 2**attempt)


class _SyncMppSseStream(httpx.SyncByteStream):
    def __init__(
        self,
        upstream: httpx.Response,
        *,
        channel_id: str,
        passthrough_mpp: bool,
        on_checkpoint: Callable[[int], None],
        on_receipt: Optional[Callable[[object], None]] = None,
        on_close: Optional[Callable[[], None]] = None,
        on_cost_limit: CostLimitCallback = _log_cost_limit,
    ) -> None:
        self._upstream = upstream
        self._channel_id = channel_id
        self._passthrough_mpp = passthrough_mpp
        self._on_checkpoint = on_checkpoint
        self._on_receipt = on_receipt
        self._on_close = on_close
        self._on_cost_limit = on_cost_limit

    def __iter__(self) -> Iterator[bytes]:
        buf = ""
        for chunk in self._upstream.iter_bytes():
            buf += chunk.decode("utf-8", errors="replace")
            while "\n\n" in buf:
                raw_frame, buf = buf.split("\n\n", 1)
                lines = [ln.rstrip("\r") for ln in raw_frame.split("\n") if ln.rstrip("\r") != ""]
                if not lines:
                    continue
                checkpoints, receipts, out = _strip_mpp_and_extract_events(
                    lines, passthrough_mpp=self._passthrough_mpp
                )
                for cp in checkpoints:
                    cp_channel = cp.get("channelId")
                    if cp_channel and cp_channel != self._channel_id:
                        raise InferenxSpendCapError(
                            f"Checkpoint channelId mismatch: expected {self._channel_id}, got {cp_channel}"
                        )
                    req_units = int(cp["requiredCumulativeUnits"])
                    self._on_checkpoint(req_units)
                if self._on_receipt is not None:
                    for rec in receipts:
                        self._on_receipt(rec)
                for b in out:
                    if notice := _frame_cost_limit_notice(b):
                        self._on_cost_limit(notice)
                    yield b
        if buf.strip():
            lines = [ln.rstrip("\r") for ln in buf.split("\n") if ln.rstrip("\r") != ""]
            _, receipts, out = _strip_mpp_and_extract_events(
                lines, passthrough_mpp=self._passthrough_mpp
            )
            if self._on_receipt is not None:
                for rec in receipts:
                    self._on_receipt(rec)
            for b in out:
                if notice := _frame_cost_limit_notice(b):
                    self._on_cost_limit(notice)
                yield b

    def close(self) -> None:
        if self._on_close is not None:
            self._on_close()
        self._upstream.close()


class _AsyncMppSseStream(httpx.AsyncByteStream):
    def __init__(
        self,
        upstream: httpx.Response,
        *,
        channel_id: str,
        passthrough_mpp: bool,
        on_checkpoint: Callable[[int], Awaitable[None]],
        on_receipt: Optional[Callable[[object], None]] = None,
        on_close: Optional[Callable[[], None]] = None,
        on_cost_limit: CostLimitCallback = _log_cost_limit,
    ) -> None:
        self._upstream = upstream
        self._channel_id = channel_id
        self._passthrough_mpp = passthrough_mpp
        self._on_checkpoint = on_checkpoint
        self._on_receipt = on_receipt
        self._on_close = on_close
        self._on_cost_limit = on_cost_limit

    async def __aiter__(self) -> AsyncIterator[bytes]:
        buf = ""
        async for chunk in self._upstream.aiter_bytes():
            buf += chunk.decode("utf-8", errors="replace")
            while "\n\n" in buf:
                raw_frame, buf = buf.split("\n\n", 1)
                lines = [ln.rstrip("\r") for ln in raw_frame.split("\n") if ln.rstrip("\r") != ""]
                if not lines:
                    continue
                checkpoints, receipts, out = _strip_mpp_and_extract_events(
                    lines, passthrough_mpp=self._passthrough_mpp
                )
                for cp in checkpoints:
                    cp_channel = cp.get("channelId")
                    if cp_channel and cp_channel != self._channel_id:
                        raise InferenxSpendCapError(
                            f"Checkpoint channelId mismatch: expected {self._channel_id}, got {cp_channel}"
                        )
                    req_units = int(cp["requiredCumulativeUnits"])
                    await self._on_checkpoint(req_units)
                if self._on_receipt is not None:
                    for rec in receipts:
                        self._on_receipt(rec)
                for b in out:
                    if notice := _frame_cost_limit_notice(b):
                        self._on_cost_limit(notice)
                    yield b
        if buf.strip():
            lines = [ln.rstrip("\r") for ln in buf.split("\n") if ln.rstrip("\r") != ""]
            _, receipts, out = _strip_mpp_and_extract_events(
                lines, passthrough_mpp=self._passthrough_mpp
            )
            if self._on_receipt is not None:
                for rec in receipts:
                    self._on_receipt(rec)
            for b in out:
                if notice := _frame_cost_limit_notice(b):
                    self._on_cost_limit(notice)
                yield b

    async def aclose(self) -> None:
        if self._on_close is not None:
            self._on_close()
        await self._upstream.aclose()


class InferenxTransport(httpx.BaseTransport):
    """Synchronous `httpx.BaseTransport` for `openai.OpenAI`, LangChain, and CrewAI."""

    def __init__(
        self,
        *,
        channel_id: str,
        commitment_secret: str,
        network: str = "mainnet",
        mode: str = "stream-checkpoint",
        rpc_url: Optional[str] = None,
        network_passphrase: Optional[str] = None,
        max_cost_units_per_request: Optional[int] = None,
        max_delta_units_per_checkpoint: int = DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT,
        allowed_origin: Optional[str] = None,
        expected_gateway_public_key: Optional[str] = None,
        passthrough_mpp: bool = False,
        on_cost_limit: Optional[CostLimitCallback] = None,
        commitment_signer: Optional[SyncCommitmentSigner] = None,
        inner: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.channel_id = channel_id
        self.commitment_secret = commitment_secret
        self.network = network
        self.mode = mode
        self.rpc_url = rpc_url
        self.network_passphrase = network_passphrase
        self.allowed_origin = _pinned_origin(allowed_origin, network)
        self.expected_gateway_public_key = expected_gateway_public_key
        self.last_receipt_verified: Optional[bool] = None
        self.passthrough_mpp = passthrough_mpp
        self._on_cost_limit = on_cost_limit or _log_cost_limit
        self._inner = inner or httpx.HTTPTransport()
        self._owns_inner = inner is None
        self._tracker = _SpendTracker(
            channel_id=channel_id,
            max_cost_units_per_request=max_cost_units_per_request,
            max_delta_units_per_checkpoint=max_delta_units_per_checkpoint,
        )
        self._signer: SyncCommitmentSigner = commitment_signer or (
            lambda ch_id, amount, secret: prepare_and_sign_commitment(
                ch_id,
                amount,
                secret,
                network=self.network,
                rpc_url=self.rpc_url,
                network_passphrase=self.network_passphrase,
            )
        )

    @classmethod
    def from_agent_token(cls, token: str, **kwargs) -> "InferenxTransport":
        decoded = decode_agent_token(token)
        return cls(
            channel_id=decoded["channel_id"],
            commitment_secret=decoded["commitment_secret"],
            network=decoded["network"],
            allowed_origin=kwargs.pop("allowed_origin", decoded["gateway_url"]),
            **kwargs,
        )

    def _build_signed_request(self, request: httpx.Request, body: bytes) -> httpx.Request:
        headers = httpx.Headers(request.headers)
        if "content-length" in headers:
            headers["content-length"] = str(len(body))  # The body may have gained a cost limit.
        if _should_attach_channel_auth(request.url.path):
            headers["x-inferenx-channel-id"] = self.channel_id
            headers["x-mpp-mode"] = self.mode
            pop = sign_channel_auth_headers(
                method=request.method,
                path=request.url.path,
                channel_id=self.channel_id,
                commitment_secret=self.commitment_secret,
                body=body,
            )
            for k, v in pop.items():
                headers[k] = v
        return httpx.Request(
            method=request.method,
            url=request.url,
            headers=headers,
            content=body,
            extensions=request.extensions,
        )

    def _sign(self, units: int) -> str:
        return self._signer(self.channel_id, units, self.commitment_secret)

    def _get_json(self, url: str) -> object:
        """Best-effort read of a public gateway endpoint."""
        try:
            res = self._inner.handle_request(httpx.Request("GET", url))
            try:
                res.read()
                return _json_or_none(res)
            finally:
                res.close()
        except httpx.HTTPError:
            return None

    def _accept_if_proven(
        self, claim: Optional[tuple[int, str]], guard: Optional[_SpendGuard] = None
    ) -> bool:
        """Trusts a gateway-reported total only if it carries our own signature over it."""
        if claim is None or claim[0] <= self._tracker.last_signed_units:
            return False
        if (self._sign(claim[0])).lower() != claim[1]:
            return False
        return self._tracker.accept_proven(claim[0], guard)

    def _refresh_status(self, origin: str, guard: Optional[_SpendGuard] = None) -> bool:
        status = self._get_json(f"{origin}/v1/channels/{self.channel_id}")
        return self._accept_if_proven(self._tracker.note_status(status), guard)

    def _open_guard(self, origin: str, path: str, body: bytes, limit: Optional[int]) -> _SpendGuard:
        if not self._tracker.hydrated:
            # Recover the signed total after a restart, so long-lived channels are not refused.
            self._refresh_status(origin)
            self._tracker.hydrated = True
        cap = limit
        if cap is None:
            images = path.endswith("/images/generations")
            catalog_path = "/v1/images/models" if images else "/v1/models"
            catalog = self._tracker.cached_catalog(catalog_path)
            if catalog is None:
                catalog = self._tracker.store_catalog(
                    catalog_path, self._get_json(f"{origin}{catalog_path}")
                )
            cap = self._tracker.default_cap(catalog, body, network=self.network, images=images)
        return self._tracker.begin(cap, explicit=limit is not None)

    def _submit_commitment(self, origin: str, units: int) -> None:
        if units <= self._tracker.last_signed_units:
            return
        commit_body = json.dumps(
            {"cumulativeAmountUnits": str(units), "signatureHex": self._sign(units)}
        ).encode("utf-8")
        # Commits are idempotent, so transient failures are retried.
        for attempt in range(MAX_COMMIT_ATTEMPTS):
            is_last = attempt == MAX_COMMIT_ATTEMPTS - 1
            commit_req = httpx.Request(
                method="POST",
                url=f"{origin}/v1/channels/{self.channel_id}/commit",
                headers={"content-type": "application/json"},
                content=commit_body,
            )
            try:
                commit_res = self._inner.handle_request(commit_req)
                try:
                    commit_res.read()
                finally:
                    commit_res.close()
            except httpx.TransportError:
                if is_last:
                    raise
            else:
                if commit_res.status_code < 400:
                    break
                if is_last or commit_res.status_code not in RETRYABLE_COMMIT_STATUSES:
                    raise RuntimeError(
                        f"Inferenx commitment failed ({commit_res.status_code}): {commit_res.text}"
                    )
            time.sleep(_commit_retry_delay(attempt))
        self._tracker.record_signed(units)

    def _pay_checkpoint(self, origin: str, units: int, guard: _SpendGuard) -> None:
        try:
            self._tracker.assert_within_cap(units, guard)
        except InferenxSpendCapError:
            # Another signer on this channel may have moved the total on; check before refusing.
            if not self._refresh_status(origin, guard):
                raise
            self._tracker.assert_within_cap(units, guard)
        self._submit_commitment(origin, units)

    def _send_paying_402(
        self, request: httpx.Request, body: bytes, origin: str, guard: _SpendGuard
    ) -> httpx.Response:
        """Pays 402 challenges until the request is accepted, so parallel callers converge."""
        res = self._inner.handle_request(self._build_signed_request(request, body))
        for attempt in range(MAX_402_ATTEMPTS):
            if res.status_code != 402:
                break
            try:
                res.read()
                challenge = res.json()
            finally:
                res.close()
            if not challenge.get("requiredCumulativeUnits"):
                raise RuntimeError(f"Received 402 without requiredCumulativeUnits: {challenge}")
            if attempt > 0:
                time.sleep(_retry_delay(attempt))
            self._accept_if_proven(
                _claimed_total(
                    challenge.get("currentCommittedUnits"),
                    challenge.get("currentCommittedSignatureHex"),
                ),
                guard,
            )
            target = self._tracker.commitment_target(challenge, guard, attempt)
            self._submit_commitment(origin, target)
            res = self._inner.handle_request(self._build_signed_request(request, body))
        return res

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        body = request.read()
        origin = f"{request.url.scheme}://{request.url.netloc.decode('ascii')}"
        if _normalize_origin(origin) != self.allowed_origin:
            raise InferenxOriginMismatchError(
                f"Refusing to attach Inferenx credentials for {origin}; pinned to {self.allowed_origin}. "
                "For a gateway of your own, pass its address as allowed_origin."
            )
        if _should_attach_channel_auth(request.url.path) and not is_allowed_gateway_url(origin):
            raise InferenxOriginMismatchError(
                f"Refusing to send Inferenx credentials over non-HTTPS origin {origin}"
            )

        if request.method != "POST" or not _should_attach_channel_auth(request.url.path):
            return self._inner.handle_request(self._build_signed_request(request, body))

        body, limit = _apply_cost_limit(
            request.url.path, body, self._tracker.max_cost_units_per_request
        )
        guard = self._open_guard(origin, request.url.path, body, limit)
        streaming = False
        try:
            res = self._send_paying_402(request, body, origin, guard)
            content_type = res.headers.get("content-type", "")
            if res.status_code == 200 and "text/event-stream" in content_type.lower():
                stream = _SyncMppSseStream(
                    res,
                    channel_id=self.channel_id,
                    passthrough_mpp=self.passthrough_mpp,
                    on_checkpoint=lambda units: self._pay_checkpoint(origin, units, guard),
                    on_receipt=lambda receipt: self._verify_receipt_payload(receipt, guard),
                    on_close=lambda: self._tracker.end(guard),
                    on_cost_limit=self._on_cost_limit,
                )
                streaming = True
                return httpx.Response(
                    status_code=res.status_code,
                    headers=res.headers,
                    stream=stream,
                    extensions=res.extensions,
                )

            self._verify_response_receipt_header(res, guard)
            if limit is not None and res.status_code in (200, 400):
                res.read()
                self._report_cost_limit(res)
            return res
        finally:
            if not streaming:
                self._tracker.end(guard)

    def _report_cost_limit(self, res: httpx.Response) -> None:
        try:
            notice = _cost_limit_notice(res.json())
        except ValueError:
            return
        if notice:
            self._on_cost_limit(notice)

    def _verify_receipt_payload(self, receipt_obj: object, guard: _SpendGuard) -> None:
        verified = isinstance(receipt_obj, dict) and verify_receipt(
            receipt_obj, self.expected_gateway_public_key
        )
        if verified:
            self._tracker.record_cost(guard, receipt_obj)
        self.last_receipt_verified = verified
        if self.expected_gateway_public_key and not verified:
            raise InferenxReceiptVerificationError(
                "Gateway receipt Ed25519 signature verification failed against pinned expected_gateway_public_key"
            )

    def _verify_response_receipt_header(self, res: httpx.Response, guard: _SpendGuard) -> None:
        raw_header = res.headers.get("x-inferenx-receipt")
        if not raw_header:
            return
        try:
            parsed: object = json.loads(raw_header)
        except json.JSONDecodeError:
            parsed = None
        self._verify_receipt_payload(parsed, guard)

    def close(self) -> None:
        if self._owns_inner:
            self._inner.close()


class AsyncInferenxTransport(httpx.AsyncBaseTransport):
    """Asynchronous `httpx.AsyncBaseTransport` for `openai.AsyncOpenAI` and LangGraph."""

    def __init__(
        self,
        *,
        channel_id: str,
        commitment_secret: str,
        network: str = "mainnet",
        mode: str = "stream-checkpoint",
        rpc_url: Optional[str] = None,
        network_passphrase: Optional[str] = None,
        max_cost_units_per_request: Optional[int] = None,
        max_delta_units_per_checkpoint: int = DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT,
        allowed_origin: Optional[str] = None,
        expected_gateway_public_key: Optional[str] = None,
        passthrough_mpp: bool = False,
        on_cost_limit: Optional[CostLimitCallback] = None,
        commitment_signer: Optional[AsyncCommitmentSigner] = None,
        inner: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.channel_id = channel_id
        self.commitment_secret = commitment_secret
        self.network = network
        self.mode = mode
        self.rpc_url = rpc_url
        self.network_passphrase = network_passphrase
        self.allowed_origin = _pinned_origin(allowed_origin, network)
        self.expected_gateway_public_key = expected_gateway_public_key
        self.last_receipt_verified: Optional[bool] = None
        self.passthrough_mpp = passthrough_mpp
        self._on_cost_limit = on_cost_limit or _log_cost_limit
        self._inner = inner or httpx.AsyncHTTPTransport()
        self._owns_inner = inner is None
        self._tracker = _SpendTracker(
            channel_id=channel_id,
            max_cost_units_per_request=max_cost_units_per_request,
            max_delta_units_per_checkpoint=max_delta_units_per_checkpoint,
        )
        self._signer: AsyncCommitmentSigner = commitment_signer or (
            lambda ch_id, amount, secret: prepare_and_sign_commitment(
                ch_id,
                amount,
                secret,
                network=self.network,
                rpc_url=self.rpc_url,
                network_passphrase=self.network_passphrase,
            )
        )

    @classmethod
    def from_agent_token(cls, token: str, **kwargs) -> "AsyncInferenxTransport":
        decoded = decode_agent_token(token)
        return cls(
            channel_id=decoded["channel_id"],
            commitment_secret=decoded["commitment_secret"],
            network=decoded["network"],
            allowed_origin=kwargs.pop("allowed_origin", decoded["gateway_url"]),
            **kwargs,
        )

    def _build_signed_request(self, request: httpx.Request, body: bytes) -> httpx.Request:
        headers = httpx.Headers(request.headers)
        if "content-length" in headers:
            headers["content-length"] = str(len(body))  # The body may have gained a cost limit.
        if _should_attach_channel_auth(request.url.path):
            headers["x-inferenx-channel-id"] = self.channel_id
            headers["x-mpp-mode"] = self.mode
            pop = sign_channel_auth_headers(
                method=request.method,
                path=request.url.path,
                channel_id=self.channel_id,
                commitment_secret=self.commitment_secret,
                body=body,
            )
            for k, v in pop.items():
                headers[k] = v
        return httpx.Request(
            method=request.method,
            url=request.url,
            headers=headers,
            content=body,
            extensions=request.extensions,
        )

    async def _sign(self, units: int) -> str:
        maybe_sig = self._signer(self.channel_id, units, self.commitment_secret)
        return await maybe_sig if inspect.isawaitable(maybe_sig) else maybe_sig

    async def _get_json(self, url: str) -> object:
        """Best-effort read of a public gateway endpoint."""
        try:
            res = await self._inner.handle_async_request(httpx.Request("GET", url))
            try:
                await res.aread()
                return _json_or_none(res)
            finally:
                await res.aclose()
        except httpx.HTTPError:
            return None

    async def _accept_if_proven(
        self, claim: Optional[tuple[int, str]], guard: Optional[_SpendGuard] = None
    ) -> bool:
        """Trusts a gateway-reported total only if it carries our own signature over it."""
        if claim is None or claim[0] <= self._tracker.last_signed_units:
            return False
        if (await self._sign(claim[0])).lower() != claim[1]:
            return False
        return self._tracker.accept_proven(claim[0], guard)

    async def _refresh_status(self, origin: str, guard: Optional[_SpendGuard] = None) -> bool:
        status = await self._get_json(f"{origin}/v1/channels/{self.channel_id}")
        return await self._accept_if_proven(self._tracker.note_status(status), guard)

    async def _open_guard(self, origin: str, path: str, body: bytes, limit: Optional[int]) -> _SpendGuard:
        if not self._tracker.hydrated:
            # Recover the signed total after a restart, so long-lived channels are not refused.
            await self._refresh_status(origin)
            self._tracker.hydrated = True
        cap = limit
        if cap is None:
            images = path.endswith("/images/generations")
            catalog_path = "/v1/images/models" if images else "/v1/models"
            catalog = self._tracker.cached_catalog(catalog_path)
            if catalog is None:
                catalog = self._tracker.store_catalog(
                    catalog_path, await self._get_json(f"{origin}{catalog_path}")
                )
            cap = self._tracker.default_cap(catalog, body, network=self.network, images=images)
        return self._tracker.begin(cap, explicit=limit is not None)

    async def _submit_commitment(self, origin: str, units: int) -> None:
        if units <= self._tracker.last_signed_units:
            return
        commit_body = json.dumps(
            {"cumulativeAmountUnits": str(units), "signatureHex": await self._sign(units)}
        ).encode("utf-8")
        # Commits are idempotent, so transient failures are retried.
        for attempt in range(MAX_COMMIT_ATTEMPTS):
            is_last = attempt == MAX_COMMIT_ATTEMPTS - 1
            commit_req = httpx.Request(
                method="POST",
                url=f"{origin}/v1/channels/{self.channel_id}/commit",
                headers={"content-type": "application/json"},
                content=commit_body,
            )
            try:
                commit_res = await self._inner.handle_async_request(commit_req)
                try:
                    await commit_res.aread()
                finally:
                    await commit_res.aclose()
            except httpx.TransportError:
                if is_last:
                    raise
            else:
                if commit_res.status_code < 400:
                    break
                if is_last or commit_res.status_code not in RETRYABLE_COMMIT_STATUSES:
                    raise RuntimeError(
                        f"Inferenx commitment failed ({commit_res.status_code}): {commit_res.text}"
                    )
            await anyio.sleep(_commit_retry_delay(attempt))
        self._tracker.record_signed(units)

    async def _pay_checkpoint(self, origin: str, units: int, guard: _SpendGuard) -> None:
        try:
            self._tracker.assert_within_cap(units, guard)
        except InferenxSpendCapError:
            # Another signer on this channel may have moved the total on; check before refusing.
            if not await self._refresh_status(origin, guard):
                raise
            self._tracker.assert_within_cap(units, guard)
        await self._submit_commitment(origin, units)

    async def _send_paying_402(
        self, request: httpx.Request, body: bytes, origin: str, guard: _SpendGuard
    ) -> httpx.Response:
        """Pays 402 challenges until the request is accepted, so parallel callers converge."""
        res = await self._inner.handle_async_request(self._build_signed_request(request, body))
        for attempt in range(MAX_402_ATTEMPTS):
            if res.status_code != 402:
                break
            try:
                await res.aread()
                challenge = res.json()
            finally:
                await res.aclose()
            if not challenge.get("requiredCumulativeUnits"):
                raise RuntimeError(f"Received 402 without requiredCumulativeUnits: {challenge}")
            if attempt > 0:
                await anyio.sleep(_retry_delay(attempt))
            await self._accept_if_proven(
                _claimed_total(
                    challenge.get("currentCommittedUnits"),
                    challenge.get("currentCommittedSignatureHex"),
                ),
                guard,
            )
            target = self._tracker.commitment_target(challenge, guard, attempt)
            await self._submit_commitment(origin, target)
            res = await self._inner.handle_async_request(self._build_signed_request(request, body))
        return res

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body = await request.aread()
        origin = f"{request.url.scheme}://{request.url.netloc.decode('ascii')}"
        if _normalize_origin(origin) != self.allowed_origin:
            raise InferenxOriginMismatchError(
                f"Refusing to attach Inferenx credentials for {origin}; pinned to {self.allowed_origin}. "
                "For a gateway of your own, pass its address as allowed_origin."
            )
        if _should_attach_channel_auth(request.url.path) and not is_allowed_gateway_url(origin):
            raise InferenxOriginMismatchError(
                f"Refusing to send Inferenx credentials over non-HTTPS origin {origin}"
            )

        if request.method != "POST" or not _should_attach_channel_auth(request.url.path):
            return await self._inner.handle_async_request(self._build_signed_request(request, body))

        body, limit = _apply_cost_limit(
            request.url.path, body, self._tracker.max_cost_units_per_request
        )
        guard = await self._open_guard(origin, request.url.path, body, limit)
        streaming = False
        try:
            res = await self._send_paying_402(request, body, origin, guard)
            content_type = res.headers.get("content-type", "")
            if res.status_code == 200 and "text/event-stream" in content_type.lower():
                stream = _AsyncMppSseStream(
                    res,
                    channel_id=self.channel_id,
                    passthrough_mpp=self.passthrough_mpp,
                    on_checkpoint=lambda units: self._pay_checkpoint(origin, units, guard),
                    on_receipt=lambda receipt: self._verify_receipt_payload(receipt, guard),
                    on_close=lambda: self._tracker.end(guard),
                    on_cost_limit=self._on_cost_limit,
                )
                streaming = True
                return httpx.Response(
                    status_code=res.status_code,
                    headers=res.headers,
                    stream=stream,
                    extensions=res.extensions,
                )

            self._verify_response_receipt_header(res, guard)
            if limit is not None and res.status_code in (200, 400):
                await res.aread()
                self._report_cost_limit(res)
            return res
        finally:
            if not streaming:
                self._tracker.end(guard)

    def _report_cost_limit(self, res: httpx.Response) -> None:
        try:
            notice = _cost_limit_notice(res.json())
        except ValueError:
            return
        if notice:
            self._on_cost_limit(notice)

    def _verify_receipt_payload(self, receipt_obj: object, guard: _SpendGuard) -> None:
        verified = isinstance(receipt_obj, dict) and verify_receipt(
            receipt_obj, self.expected_gateway_public_key
        )
        if verified:
            self._tracker.record_cost(guard, receipt_obj)
        self.last_receipt_verified = verified
        if self.expected_gateway_public_key and not verified:
            raise InferenxReceiptVerificationError(
                "Gateway receipt Ed25519 signature verification failed against pinned expected_gateway_public_key"
            )

    def _verify_response_receipt_header(self, res: httpx.Response, guard: _SpendGuard) -> None:
        raw_header = res.headers.get("x-inferenx-receipt")
        if not raw_header:
            return
        try:
            parsed: object = json.loads(raw_header)
        except json.JSONDecodeError:
            parsed = None
        self._verify_receipt_payload(parsed, guard)

    async def aclose(self) -> None:
        if self._owns_inner:
            await self._inner.aclose()
