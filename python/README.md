# `inferenx` (Python `httpx` Transport)

Drop-in synchronous and asynchronous `httpx` transports that connect the official `openai` Python SDK, **LangGraph** and **LangChain** directly to an **Inferenx** Stellar Soroban MPP payment channel — with zero API keys, automatic Ed25519 PoP auth, HTTP 402 resolution, mid-stream `mpp_checkpoint` signing, and client-side spend caps.

## Install

```bash
pip install "inferenx[openai]"
```

To work on the package itself, run `pip install -e "./python[openai]"` in a clone of the repository.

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

The transport signs only for the hosted gateway of its `network`. For a gateway of your own, pass its address: `InferenxTransport(..., allowed_origin="https://gateway.example")`. Any other address is refused before anything is sent.

## Spend caps

By default a request may spend up to 16 times its quoted worst-case price (from the model's price and `max_tokens`), with a minimum of $0.05 and a maximum of $1.00. Channels in XLM always use the maximum. This only bounds what the transport signs, and never stops an answer.

Set `max_cost_units_per_request` to limit what each request may cost. The gateway then stops an answer that reaches the limit:

- The answer ends with `finish_reason="cost_limit"`. It is incomplete, but this is not an error.
- The reason and your options (raise the limit, continue from the partial answer, use a cheaper model) are logged as a warning on the `inferenx` logger. To handle them yourself, pass `on_cost_limit=callback`; it receives the notice as a dict.
- If the limit cannot cover the prompt and a short answer, the request is refused with HTTP 400 `COST_LIMIT_TOO_LOW` and nothing is billed.

```python
transport = InferenxTransport(
    ...,
    max_cost_units_per_request=20_000,  # 0.002 USDC
    on_cost_limit=lambda notice: print(notice["message"], notice["options"]),
)
```

To set a lower limit for one request, pass `extra_body={"max_cost_units": "5000"}`.

## LangChain / LangGraph

Pass the same `httpx.Client(transport=InferenxTransport(...))` into `ChatOpenAI(base_url="https://api.inferenx.incepture.dev/v1", api_key="inferenx-mpp-channel", http_client=...)` (or `http_async_client=httpx.AsyncClient(transport=AsyncInferenxTransport(...))`).

## CrewAI

CrewAI does not accept a custom HTTP client, so run the local proxy and point it there:

```bash
npx -y @inferenx/cli proxy --port 4020   # prints OPENAI_BASE_URL and OPENAI_API_KEY to set
```

```python
import os

from crewai import LLM

llm = LLM(
    model="nvidia/nemotron-3.5-super-vl:free",
    provider="openai",
    base_url="http://127.0.0.1:4020/v1",
    api_key=os.environ["OPENAI_API_KEY"],
)
```
