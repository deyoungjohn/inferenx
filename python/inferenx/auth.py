"""Stellar StrKey Ed25519 utilities and Inferenx channel PoP auth v2 signing."""

from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
from typing import Dict, Optional

import re
from urllib.parse import urlparse
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

CHANNEL_AUTH_TIMESTAMP_HEADER = "x-inferenx-auth-ts"
CHANNEL_AUTH_SIGNATURE_HEADER = "x-inferenx-auth-sig"

_VERSION_BYTE_ACCOUNT_ID = 6 << 3  # 'G' (48)
_VERSION_BYTE_SEED = 18 << 3       # 'S' (144)


def _crc16_xmodem(data: bytes) -> int:
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def decode_stellar_seed(secret: str) -> bytes:
    """Decodes a Stellar StrKey secret seed (`S...`) into raw 32-byte Ed25519 seed bytes."""
    cleaned = secret.strip()
    if not cleaned or not cleaned.startswith("S"):
        raise ValueError("Stellar commitment secret must start with 'S'")
    raw = base64.b32decode(cleaned)
    if len(raw) != 35:
        raise ValueError(f"Invalid Stellar seed length: expected 35 bytes, got {len(raw)}")
    version = raw[0]
    payload = raw[1:33]
    checksum = int.from_bytes(raw[33:35], "little")
    if version != _VERSION_BYTE_SEED:
        raise ValueError("Invalid Stellar seed version byte")
    expected_crc = _crc16_xmodem(raw[:33])
    if checksum != expected_crc:
        raise ValueError("Invalid Stellar seed CRC-16 checksum")
    return payload


def encode_stellar_public_key(public_key_bytes: bytes) -> str:
    """Encodes raw 32-byte Ed25519 public key bytes into a Stellar StrKey (`G...`)."""
    if len(public_key_bytes) != 32:
        raise ValueError("Ed25519 public key must be 32 bytes")
    body = bytes([_VERSION_BYTE_ACCOUNT_ID]) + public_key_bytes
    crc = _crc16_xmodem(body).to_bytes(2, "little")
    return base64.b32encode(body + crc).decode("ascii")


def private_key_from_stellar_seed(secret: str) -> Ed25519PrivateKey:
    """Builds a `cryptography` Ed25519PrivateKey from a Stellar `S...` secret."""
    return Ed25519PrivateKey.from_private_bytes(decode_stellar_seed(secret))


def stellar_public_key_from_seed(secret: str) -> str:
    """Derives the Stellar `G...` public key corresponding to a `S...` secret."""
    priv = private_key_from_stellar_seed(secret)
    pub_bytes = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    return encode_stellar_public_key(pub_bytes)


def sha256_hex(data: bytes | str) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def build_channel_auth_message(
    *,
    method: str,
    path: str,
    channel_id: str,
    timestamp: str,
    body: bytes | str = b"",
) -> bytes:
    """Produces canonical `inferenx:auth:v2` bytes matching `@inferenx/shared`."""
    canonical = ":".join(
        [
            "inferenx:auth:v2",
            method.upper(),
            path,
            channel_id,
            timestamp,
            sha256_hex(body),
        ]
    )
    return canonical.encode("utf-8")


_timestamp_lock = threading.Lock()
_last_timestamp_ms = 0


def _unique_timestamp() -> str:
    """The gateway accepts a signed request once, so equal requests must not share a timestamp."""
    global _last_timestamp_ms
    with _timestamp_lock:
        now = int(time.time() * 1000)
        # A clock that was set back must not leave timestamps in the future.
        ahead = _last_timestamp_ms - now > 1000
        _last_timestamp_ms = now if ahead else max(now, _last_timestamp_ms + 1)
        return str(_last_timestamp_ms)


def sign_channel_auth_headers(
    *,
    method: str,
    path: str,
    channel_id: str,
    commitment_secret: str,
    body: bytes | str = b"",
    timestamp: Optional[str] = None,
) -> Dict[str, str]:
    """Signs `x-inferenx-auth-ts` and `x-inferenx-auth-sig` PoP headers."""
    ts = timestamp if timestamp is not None else _unique_timestamp()
    priv = private_key_from_stellar_seed(commitment_secret)
    msg = build_channel_auth_message(
        method=method,
        path=path,
        channel_id=channel_id,
        timestamp=ts,
        body=body,
    )
    sig_hex = priv.sign(msg).hex()
    return {
        CHANNEL_AUTH_TIMESTAMP_HEADER: ts,
        CHANNEL_AUTH_SIGNATURE_HEADER: sig_hex,
    }


AGENT_TOKEN_PREFIX = "ifx_tok_v1."
_CHANNEL_ID_RE = re.compile(r"^C[A-Z2-7]{55}$")
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}


def is_allowed_gateway_url(raw_url: str) -> bool:
    """Returns True only for `https://` URLs or loopback `http://` dev URLs."""
    parsed = urlparse(raw_url)
    if parsed.scheme == "https" and bool(parsed.netloc):
        return True
    if parsed.scheme == "http" and (parsed.hostname or "").lower() in _LOOPBACK_HOSTS:
        return True
    return False


def decode_stellar_public_key(public_key: str) -> bytes:
    """Decodes a Stellar StrKey public key (`G...`) into raw 32-byte Ed25519 bytes."""
    cleaned = public_key.strip()
    if not cleaned or not cleaned.startswith("G"):
        raise ValueError("Stellar public key must start with 'G'")
    raw = base64.b32decode(cleaned)
    if len(raw) != 35:
        raise ValueError(f"Invalid Stellar public key length: expected 35 bytes, got {len(raw)}")
    if raw[0] != _VERSION_BYTE_ACCOUNT_ID:
        raise ValueError("Invalid Stellar public key version byte")
    checksum = int.from_bytes(raw[33:35], "little")
    if checksum != _crc16_xmodem(raw[:33]):
        raise ValueError("Invalid Stellar public key CRC-16 checksum")
    return raw[1:33]


def verify_receipt(
    receipt: Dict[str, object],
    expected_gateway_public_key: Optional[str] = None,
) -> bool:
    """Verifies an Inferenx `mpp_receipt` Ed25519 signature matching `@inferenx/shared`."""
    try:
        gw_pub = str(receipt["gatewayPublicKey"])
        gw_sig = str(receipt["gatewaySignature"])
        if expected_gateway_public_key and gw_pub != expected_gateway_public_key:
            return False
        canonical_obj = {
            "channelId": str(receipt["channelId"]),
            "completionTokens": int(receipt["completionTokens"]),
            "costUnits": str(receipt["costUnits"]),
            "cumulativeCommittedUnits": str(receipt["cumulativeCommittedUnits"]),
            "model": str(receipt["model"]),
            "promptTokens": int(receipt["promptTokens"]),
            "requestId": str(receipt["requestId"]),
            "timestamp": str(receipt["timestamp"]),
        }
        canonical = json.dumps(canonical_obj, separators=(",", ":"))
        msg = f"inferenx:receipt:v1:{canonical}".encode("utf-8")
        pub = Ed25519PublicKey.from_public_bytes(decode_stellar_public_key(gw_pub))
        pub.verify(bytes.fromhex(gw_sig), msg)
        return True
    except Exception:
        return False


def decode_agent_token(token: str) -> Dict[str, str]:
    """Decodes and strictly validates a portable `ifx_tok_v1.<base64url>` Agent Token."""
    cleaned = token.strip()
    if not cleaned.startswith(AGENT_TOKEN_PREFIX):
        raise ValueError(f"Invalid Inferenx agent token: expected prefix {AGENT_TOKEN_PREFIX!r}")
    b64 = cleaned[len(AGENT_TOKEN_PREFIX) :]
    pad = "=" * ((4 - len(b64) % 4) % 4)
    raw = base64.urlsafe_b64decode(b64 + pad)
    payload = json.loads(raw.decode("utf-8"))
    if payload.get("v") != 1:
        raise ValueError(f"Unsupported agent token version: {payload.get('v')}")
    for key in ("network", "gatewayUrl", "channelId", "assetCode", "commitmentSecret"):
        if not isinstance(payload.get(key), str) or not payload[key].strip():
            raise ValueError(f"Missing required agent token field: {key}")
    if payload["network"] not in ("mainnet", "testnet"):
        raise ValueError(f"Invalid agent token network: {payload['network']}")
    if not _CHANNEL_ID_RE.match(payload["channelId"]):
        raise ValueError("Invalid agent token channelId format")
    gw_url = payload["gatewayUrl"].rstrip("/")
    if not is_allowed_gateway_url(gw_url):
        raise ValueError("Agent token gatewayUrl must use https:// (or http:// on loopback only)")
    # Validate seed checksum eagerly
    decode_stellar_seed(payload["commitmentSecret"])
    return {
        "network": payload["network"],
        "gateway_url": gw_url,
        "channel_id": payload["channelId"],
        "asset_code": payload["assetCode"],
        "commitment_secret": payload["commitmentSecret"],
    }
