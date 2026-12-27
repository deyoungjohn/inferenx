"""Uses the Python client against a live gateway. Started by python-client.ts, which opens the channel.

Reads INFERENX_AGENT_TOKEN, MODEL, GATEWAY and GATEWAY_KEY, and prints one JSON line per check.
"""

import asyncio
import json
import os
import sys

import httpx

from inferenx import AsyncInferenxTransport, InferenxTransport

TOKEN = os.environ["INFERENX_AGENT_TOKEN"]
GATEWAY = os.environ["GATEWAY"]
CHAT = GATEWAY + "/v1/chat/completions"


def options(**extra):
    return {"expected_gateway_public_key": os.environ["GATEWAY_KEY"], **extra}


def body(prompt, **extra):
    messages = [{"role": "user", "content": prompt}]
    return {"model": os.environ["MODEL"], "messages": messages, "max_tokens": 600, **extra}


def answer(response):
    if response.status_code != 200:
        raise RuntimeError(f"upstream: {response.status_code} {response.text[:200]}")
    return response.json()["choices"][0]["message"].get("content") or ""


def plain():
    transport = InferenxTransport.from_agent_token(TOKEN, **options())
    with httpx.Client(transport=transport, timeout=120) as client:
        text = answer(client.post(CHAT, json=body("Reply with the single word: ready")))
    assert transport.last_receipt_verified is True, "the receipt did not verify"
    return f'"{text.strip()[:40]}", receipt verified'


def streaming():
    transport = InferenxTransport.from_agent_token(TOKEN, **options())
    text, events = "", 0
    with httpx.Client(transport=transport, timeout=180) as client:
        request = body("Write 120 words about tea.", stream=True, max_tokens=2000)
        with client.stream("POST", CHAT, json=request) as response:
            if response.status_code != 200:
                raise RuntimeError(f"upstream: {response.status_code}")
            for line in response.iter_lines():
                assert "mpp_" not in line, "a payment event reached the caller"
                if line.startswith("data: {"):
                    events += 1
                    for choice in json.loads(line[6:]).get("choices", []):
                        text += choice.get("delta", {}).get("content") or ""
    if not text:
        raise RuntimeError("upstream: empty answer")
    assert transport.last_receipt_verified is True, "the receipt did not verify"
    return f"{len(text.split())} words in {events} events, payment events hidden, receipt verified"


def parallel():
    async def run():
        transport = AsyncInferenxTransport.from_agent_token(TOKEN, **options())
        async with httpx.AsyncClient(transport=transport, timeout=180) as client:
            calls = [client.post(CHAT, json=body(f"What is {n} + {n}? Reply with the number.")) for n in range(1, 4)]
            return [answer(r) for r in await asyncio.gather(*calls)]

    return f"{len(asyncio.run(run()))} answers at once from one client"


def limit():
    transport = InferenxTransport.from_agent_token(TOKEN, **options(max_cost_units_per_request=1))
    with httpx.Client(transport=transport, timeout=120) as client:
        try:
            response = client.post(CHAT, json=body("Write 300 words about tea.", max_tokens=2000))
        except Exception as error:
            return f"refused: {str(error)[:120]}"
    assert response.status_code == 400 and "COST_LIMIT" in response.text, f"{response.status_code} {response.text[:150]}"
    return f"refused: {response.json().get('error')}"


def other_host():
    transport = InferenxTransport.from_agent_token(TOKEN, **options())
    with httpx.Client(transport=transport, timeout=20) as client:
        try:
            client.post("https://example.com/v1/chat/completions", json=body("hi"))
        except Exception as error:
            return f"refused: {type(error).__name__}"
    raise AssertionError("a signed request was sent to another host")


CHECKS = {f.__name__: f for f in (plain, streaming, parallel, limit, other_host)}

if __name__ == "__main__":
    try:
        print(json.dumps({"ok": True, "detail": CHECKS[sys.argv[1]]()}))
    except AssertionError as error:
        print(json.dumps({"ok": False, "detail": str(error)}))
