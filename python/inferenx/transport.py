"""Drop-in sync & async `httpx` transports for Inferenx Stellar Soroban MPP channels."""

from __future__ import annotations

import inspect
import json
from typing import Awaitable, Callable, Iterator, AsyncIterator, Optional, Union

import httpx

from urllib.parse import urlparse
from .auth import decode_agent_token, is_allowed_gateway_url, private_key_from_stellar_seed, sign_channel_auth_headers, verify_receipt

DEFAULT_MAX_COST_UNITS_PER_REQUEST = 10_000_000   # 1.00 USD (7 decimals)
DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT = 2_000_000  # 0.20 USD per checkpoint
DEFAULT_MAINNET_RPC = "https://mainnet.sorobanrpc.com"
DEFAULT_TESTNET_RPC = "https://soroban-testnet.stellar.org"
MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015"
TESTNET_PASSPHRASE = "Test SDF Network ; September 2015"
SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"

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


def prepare_and_sign_commitment(
    channel_id: str,
    cumulative_amount_units: int,
    commitment_secret: str,
    *,
    network: str = "mainnet",
    rpc_url: Optional[str] = None,
    network_passphrase: Optional[str] = None,
) -> str:
    """Simulates `Channel::prepare_commitment(i128)` via Soroban RPC and signs the XDR bytes.

    Requires the optional `stellar-sdk` package (`pip install inferenx[stellar]`).
    """
    try:
        from stellar_sdk import Account, SorobanServer, TransactionBuilder, scval
        from stellar_sdk.xdr import SCVal
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise ImportError(
            "Default on-chain commitment signing requires `stellar-sdk`. "
            "Install it with `pip install inferenx[stellar]` or pass a custom `commitment_signer`."
        ) from exc

    resolved_rpc = rpc_url or (DEFAULT_MAINNET_RPC if network == "mainnet" else DEFAULT_TESTNET_RPC)
    resolved_passphrase = network_passphrase or (
        MAINNET_PASSPHRASE if network == "mainnet" else TESTNET_PASSPHRASE
    )
    server = SorobanServer(resolved_rpc)
    dummy = Account(SIMULATION_DUMMY_ACCOUNT, 0)
    tx = (
        TransactionBuilder(dummy, network_passphrase=resolved_passphrase, base_fee=100)
        .append_invoke_contract_function_op(
            contract_id=channel_id,
            function_name="prepare_commitment",
            parameters=[scval.to_int128(cumulative_amount_units)],
        )
        .set_timeout(30)
        .build()
    )
    sim = server.simulate_transaction(tx)
    if sim.error or not sim.results:
        raise RuntimeError(f"prepare_commitment simulation failed on {channel_id}: {sim.error}")
    retval_xdr = sim.results[0].xdr
    sc_val = SCVal.from_xdr(retval_xdr)
    payload_bytes = bytes(sc_val.bytes.sc_bytes)
    priv = private_key_from_stellar_seed(commitment_secret)
    return priv.sign(payload_bytes).hex()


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


class _SpendTracker:
    def __init__(
        self,
        *,
        channel_id: str,
        max_cost_units_per_request: int,
        max_delta_units_per_checkpoint: int,
    ) -> None:
        self.channel_id = channel_id
        self.max_cost_units_per_request = max_cost_units_per_request
        self.max_delta_units_per_checkpoint = max_delta_units_per_checkpoint
        self.last_signed_units = 0

    def assert_within_cap(self, required_units: int, request_baseline_units: int) -> None:
        if required_units <= 0:
            raise InferenxSpendCapError(f"Invalid required cumulative units: {required_units}")
        delta = required_units - self.last_signed_units
        if delta > self.max_delta_units_per_checkpoint:
            raise InferenxSpendCapError(
                f"Checkpoint delta {delta} exceeds max_delta_units_per_checkpoint "
                f"({self.max_delta_units_per_checkpoint})"
            )
        request_total = required_units - request_baseline_units
        if request_total > self.max_cost_units_per_request:
            raise InferenxSpendCapError(
                f"Request spend {request_total} exceeds max_cost_units_per_request "
                f"({self.max_cost_units_per_request})"
            )

    def record_signed(self, cumulative_units: int) -> None:
        if cumulative_units > self.last_signed_units:
            self.last_signed_units = cumulative_units


class _SyncMppSseStream(httpx.SyncByteStream):
    def __init__(
        self,
        upstream: httpx.Response,
        *,
        channel_id: str,
        passthrough_mpp: bool,
        on_checkpoint: Callable[[int], None],
        on_receipt: Optional[Callable[[object], None]] = None,
    ) -> None:
        self._upstream = upstream
        self._channel_id = channel_id
        self._passthrough_mpp = passthrough_mpp
        self._on_checkpoint = on_checkpoint
        self._on_receipt = on_receipt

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
                yield b

    def close(self) -> None:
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
    ) -> None:
        self._upstream = upstream
        self._channel_id = channel_id
        self._passthrough_mpp = passthrough_mpp
        self._on_checkpoint = on_checkpoint
        self._on_receipt = on_receipt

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
                yield b

    async def aclose(self) -> None:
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
        max_cost_units_per_request: int = DEFAULT_MAX_COST_UNITS_PER_REQUEST,
        max_delta_units_per_checkpoint: int = DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT,
        allowed_origin: Optional[str] = None,
        expected_gateway_public_key: Optional[str] = None,
        passthrough_mpp: bool = False,
        commitment_signer: Optional[SyncCommitmentSigner] = None,
        inner: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.channel_id = channel_id
        self.commitment_secret = commitment_secret
        self.network = network
        self.mode = mode
        self.rpc_url = rpc_url
        self.network_passphrase = network_passphrase
        if allowed_origin is not None and not is_allowed_gateway_url(allowed_origin):
            raise ValueError("allowed_origin must use https:// (or http:// on loopback only)")
        self.allowed_origin = _normalize_origin(allowed_origin) if allowed_origin else None
        self.expected_gateway_public_key = expected_gateway_public_key
        self.last_receipt_verified: Optional[bool] = None
        self.passthrough_mpp = passthrough_mpp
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

    def _submit_commitment(self, origin: str, required_units: int, request_baseline: int) -> None:
        self._tracker.assert_within_cap(required_units, request_baseline)
        sig_hex = self._signer(self.channel_id, required_units, self.commitment_secret)
        commit_body = json.dumps(
            {
                "cumulativeAmountUnits": str(required_units),
                "signatureHex": sig_hex,
            }
        ).encode("utf-8")
        commit_req = httpx.Request(
            method="POST",
            url=f"{origin}/v1/channels/{self.channel_id}/commit",
            headers={"content-type": "application/json"},
            content=commit_body,
        )
        commit_res = self._inner.handle_request(commit_req)
        try:
            commit_res.read()
            if commit_res.status_code >= 400:
                raise RuntimeError(
                    f"Inferenx commitment failed ({commit_res.status_code}): {commit_res.text}"
                )
        finally:
            commit_res.close()
        self._tracker.record_signed(required_units)

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        body = request.read()
        baseline = self._tracker.last_signed_units
        origin = f"{request.url.scheme}://{request.url.netloc.decode('ascii')}"
        if self.allowed_origin and _normalize_origin(origin) != self.allowed_origin:
            raise InferenxOriginMismatchError(
                f"Refusing to attach Inferenx credentials for {origin}; pinned to {self.allowed_origin}"
            )
        if _should_attach_channel_auth(request.url.path) and not is_allowed_gateway_url(origin):
            raise InferenxOriginMismatchError(
                f"Refusing to send Inferenx credentials over non-HTTPS origin {origin}"
            )

        signed_req = self._build_signed_request(request, body)
        res = self._inner.handle_request(signed_req)

        if res.status_code == 402:
            try:
                res.read()
                challenge = res.json()
            finally:
                res.close()
            req_units_raw = challenge.get("requiredCumulativeUnits")
            if not req_units_raw:
                raise RuntimeError(f"Received 402 without requiredCumulativeUnits: {challenge}")
            self._submit_commitment(origin, int(req_units_raw), baseline)
            retry_req = self._build_signed_request(request, body)
            res = self._inner.handle_request(retry_req)

        content_type = res.headers.get("content-type", "")
        if res.status_code == 200 and "text/event-stream" in content_type.lower():
            stream = _SyncMppSseStream(
                res,
                channel_id=self.channel_id,
                passthrough_mpp=self.passthrough_mpp,
                on_checkpoint=lambda units: self._submit_commitment(origin, units, baseline),
                on_receipt=self._verify_receipt_payload,
            )
            return httpx.Response(
                status_code=res.status_code,
                headers=res.headers,
                stream=stream,
                extensions=res.extensions,
            )

        self._verify_response_receipt_header(res)
        return res

    def _verify_receipt_payload(self, receipt_obj: object) -> None:
        verified = isinstance(receipt_obj, dict) and verify_receipt(
            receipt_obj, self.expected_gateway_public_key
        )
        self.last_receipt_verified = verified
        if self.expected_gateway_public_key and not verified:
            raise InferenxReceiptVerificationError(
                "Gateway receipt Ed25519 signature verification failed against pinned expected_gateway_public_key"
            )

    def _verify_response_receipt_header(self, res: httpx.Response) -> None:
        raw_header = res.headers.get("x-inferenx-receipt")
        if not raw_header:
            return
        try:
            parsed: object = json.loads(raw_header)
        except json.JSONDecodeError:
            parsed = None
        self._verify_receipt_payload(parsed)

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
        max_cost_units_per_request: int = DEFAULT_MAX_COST_UNITS_PER_REQUEST,
        max_delta_units_per_checkpoint: int = DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT,
        allowed_origin: Optional[str] = None,
        expected_gateway_public_key: Optional[str] = None,
        passthrough_mpp: bool = False,
        commitment_signer: Optional[AsyncCommitmentSigner] = None,
        inner: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.channel_id = channel_id
        self.commitment_secret = commitment_secret
        self.network = network
        self.mode = mode
        self.rpc_url = rpc_url
        self.network_passphrase = network_passphrase
        if allowed_origin is not None and not is_allowed_gateway_url(allowed_origin):
            raise ValueError("allowed_origin must use https:// (or http:// on loopback only)")
        self.allowed_origin = _normalize_origin(allowed_origin) if allowed_origin else None
        self.expected_gateway_public_key = expected_gateway_public_key
        self.last_receipt_verified: Optional[bool] = None
        self.passthrough_mpp = passthrough_mpp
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

    async def _submit_commitment(
        self, origin: str, required_units: int, request_baseline: int
    ) -> None:
        self._tracker.assert_within_cap(required_units, request_baseline)
        maybe_sig = self._signer(self.channel_id, required_units, self.commitment_secret)
        sig_hex = await maybe_sig if inspect.isawaitable(maybe_sig) else maybe_sig
        commit_body = json.dumps(
            {
                "cumulativeAmountUnits": str(required_units),
                "signatureHex": sig_hex,
            }
        ).encode("utf-8")
        commit_req = httpx.Request(
            method="POST",
            url=f"{origin}/v1/channels/{self.channel_id}/commit",
            headers={"content-type": "application/json"},
            content=commit_body,
        )
        commit_res = await self._inner.handle_async_request(commit_req)
        try:
            await commit_res.aread()
            if commit_res.status_code >= 400:
                raise RuntimeError(
                    f"Inferenx commitment failed ({commit_res.status_code}): {commit_res.text}"
                )
        finally:
            await commit_res.aclose()
        self._tracker.record_signed(required_units)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        body = await request.aread()
        baseline = self._tracker.last_signed_units
        origin = f"{request.url.scheme}://{request.url.netloc.decode('ascii')}"
        if self.allowed_origin and _normalize_origin(origin) != self.allowed_origin:
            raise InferenxOriginMismatchError(
                f"Refusing to attach Inferenx credentials for {origin}; pinned to {self.allowed_origin}"
            )
        if _should_attach_channel_auth(request.url.path) and not is_allowed_gateway_url(origin):
            raise InferenxOriginMismatchError(
                f"Refusing to send Inferenx credentials over non-HTTPS origin {origin}"
            )

        signed_req = self._build_signed_request(request, body)
        res = await self._inner.handle_async_request(signed_req)

        if res.status_code == 402:
            try:
                await res.aread()
                challenge = res.json()
            finally:
                await res.aclose()
            req_units_raw = challenge.get("requiredCumulativeUnits")
            if not req_units_raw:
                raise RuntimeError(f"Received 402 without requiredCumulativeUnits: {challenge}")
            await self._submit_commitment(origin, int(req_units_raw), baseline)
            retry_req = self._build_signed_request(request, body)
            res = await self._inner.handle_async_request(retry_req)

        content_type = res.headers.get("content-type", "")
        if res.status_code == 200 and "text/event-stream" in content_type.lower():
            stream = _AsyncMppSseStream(
                res,
                channel_id=self.channel_id,
                passthrough_mpp=self.passthrough_mpp,
                on_checkpoint=lambda units: self._submit_commitment(origin, units, baseline),
                on_receipt=self._verify_receipt_payload,
            )
            return httpx.Response(
                status_code=res.status_code,
                headers=res.headers,
                stream=stream,
                extensions=res.extensions,
            )

        self._verify_response_receipt_header(res)
        return res

    def _verify_receipt_payload(self, receipt_obj: object) -> None:
        verified = isinstance(receipt_obj, dict) and verify_receipt(
            receipt_obj, self.expected_gateway_public_key
        )
        self.last_receipt_verified = verified
        if self.expected_gateway_public_key and not verified:
            raise InferenxReceiptVerificationError(
                "Gateway receipt Ed25519 signature verification failed against pinned expected_gateway_public_key"
            )

    def _verify_response_receipt_header(self, res: httpx.Response) -> None:
        raw_header = res.headers.get("x-inferenx-receipt")
        if not raw_header:
            return
        try:
            parsed: object = json.loads(raw_header)
        except json.JSONDecodeError:
            parsed = None
        self._verify_receipt_payload(parsed)

    async def aclose(self) -> None:
        if self._owns_inner:
            await self._inner.aclose()
