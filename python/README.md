# `inferenx` (Python `httpx` Transport)

Drop-in synchronous and asynchronous `httpx` transports that connect the official `openai` Python SDK, **LangGraph**, **LangChain**, and **CrewAI** directly to an **Inferenx** Stellar Soroban MPP payment channel — with zero API keys, automatic Ed25519 PoP auth, HTTP 402 resolution, mid-stream `mpp_checkpoint` signing, and client-side spend caps.

## Install

```bash
pip install "inferenx[stellar,openai]"
```

(Or from this repository before PyPI publish: `pip install -e "./python[stellar]"`.)

## Quick Start (`openai.OpenAI` / `AsyncOpenAI`)

```python
import os
import httpx
from openai import OpenAI
from inferenx import InferenxTransport

transport = InferenxTransport(
    channel_id=os.environ["INFERENX_CHANNEL_ID"],
    commitment_secret=os.environ["INFERENX_COMMITMENT_SECRET"],
    network="mainnet",
)

client = OpenAI(
    base_url="https://api.inferenx.incepture.dev/v1",
    api_key="inferenx-mpp-channel",  # placeholder; auth is Ed25519 PoP
    http_client=httpx.Client(transport=transport),
)

resp = client.chat.completions.create(
    model="openai/gpt-4o-mini",
    messages=[{"role": "user", "content": "Explain Stellar payment channels in one sentence."}],
)
print(resp.choices[0].message.content)
```

## Spend caps

By default a request may spend up to 16 times its quoted worst-case price (from the model's price and `max_tokens`), with a minimum of $0.05 and a maximum of $1.00. Channels in XLM always use the maximum. Set `max_cost_units_per_request` to choose your own limit.

## LangChain / LangGraph / CrewAI

Pass the same `httpx.Client(transport=InferenxTransport(...))` into `ChatOpenAI(base_url="https://api.inferenx.incepture.dev/v1", api_key="inferenx-mpp-channel", http_client=...)` (or `http_async_client=httpx.AsyncClient(transport=AsyncInferenxTransport(...))`).
