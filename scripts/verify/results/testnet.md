# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `9251372`, 2026-12-28T10:59:12.371Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 25m 16s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 158 of 158 | 1m 30s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 21 of 21 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 43 of 43 | 49s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 38 of 38 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 31s | Pass |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 3m 18s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 32s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 2m 55s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 50s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 25s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 2m 14s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 26s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 8m 55s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 40s | Pass |

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/receipt.test.ts (3 tests) 78ms
 ✓ test/agent-token.test.ts (2 tests) 54ms
 ✓ test/schemas.test.ts (4 tests) 52ms
 ✓ test/commitment.test.ts (2 tests) 6ms
 ✓ test/assets.test.ts (4 tests) 4ms
 ✓ test/pricing.test.ts (5 tests) 3ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  11:33:56
   Duration  3.71s (transform 181ms, setup 0ms, collect 1.94s, tests 196ms, environment 1ms, prepare 595ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/regressions.test.ts (23 tests) 66743ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  6304ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  8654ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5832ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  8950ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5792ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  8468ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5706ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  7592ms
   ✓ ten separate signers on an expensive model stay within their default caps  6194ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1014ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2201ms
 ✓ test/integrations.test.ts (2 tests) 161ms
 ✓ test/sdk-client.test.ts (4 tests) 184ms
 ✓ test/checkout-and-wallet.test.ts (16 tests) 73ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  11:34:01
   Duration  69.88s (transform 535ms, setup 0ms, collect 2.05s, tests 67.16s, environment 0ms, prepare 220ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 186ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  11:35:12
   Duration  1.11s (transform 321ms, setup 0ms, collect 749ms, tests 186ms, environment 0ms, prepare 60ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/cost-limit.test.ts (12 tests) 371ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 219ms
 ✓ test/proxy.test.ts (3 tests) 178ms
 ✓ test/cli.test.ts (3 tests) 113ms
 ✓ test/output.test.ts (12 tests) 29ms
 ✓ test/agent-token-cli.test.ts (1 test) 24ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  11:35:13
   Duration  4.63s (transform 472ms, setup 0ms, collect 2.77s, tests 933ms, environment 1ms, prepare 287ms)

 RUN  v3.2.7 ./packages/gateway

stdout | test/payouts.test.ts > payouts (in-memory store) > claims disputes without a status read, with the smallest commitment that covers the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 20 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > forgoes a negligible shortfall instead of claiming far more than the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 13 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > does not let an early small commitment hide a large bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 3000000 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > sweeps with a commitment that does not exceed the bill
[inferenx-sweeper] Threshold auto-settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 150 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stderr | test/payouts.test.ts > chat requests > answers an upstream failure with JSON
[inferenx-gateway] Upstream request failed: Error: OpenRouter upstream error (500): secret detail
    at MockUpstreamProvider.upstream.streamChatCompletion (./packages/gateway/test/payouts.test.ts:268:13)
    at upstream.streamChatCompletion.next (<anonymous>)
    at runNonStreamingCompletion (./packages/gateway/src/sse-meter.ts:566:24)
    at ./packages/gateway/src/app.ts:1709:22
    at processTicksAndRejections (node:internal/process/task_queues:103:5)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at ./packages/gateway/src/app.ts:298:5
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at cors (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/middleware/cors/index.js:103:3)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)

 ✓ test/payouts.test.ts (20 tests) 430ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 396ms
 ✓ test/sse-meter.test.ts (3 tests) 198ms
 ✓ test/sponsor-open.test.ts (4 tests) 80ms
 ✓ test/images.test.ts (5 tests) 68ms
 ✓ test/discovery.test.ts (3 tests) 39ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 29ms
 ✓ test/store.test.ts (2 tests) 28ms
 ✓ test/config.test.ts (4 tests) 26ms
 ✓ test/models.test.ts (3 tests) 10ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  11:35:19
   Duration  6.47s (transform 413ms, setup 0ms, collect 3.69s, tests 1.30s, environment 1ms, prepare 452ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
.....................
----------------------------------------------------------------------
Ran 21 tests in 1.889s

OK
```

</details>

## contracts

<details><summary>Agent wallet and wallet factory contracts, tested with the deployed channel contract</summary>

```text
=== Inferenx: agent wallet contracts ===
channel.wasm           3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62
channel_factory.wasm   6a46b1b6de41671bbc87b0d2e8dfe7c58d442524e4b98ae1eb34ce011c30c46e

agent-wallet
PASS test bundled multi transfer cannot bypass daily budget
PASS test flattened factory open with constructor and transfer subcontexts
PASS test agent cannot self escalate or bypass when paused or revoked
PASS test high1 refund waiting period ceiling and ctor matching
PASS test med2 constructor rejects owner eq agent
PASS test med2 constructor rejects zero key
PASS test high4 per token budget isolation
PASS test med2 set agent and 2step owner transfer
PASS test x402 transfer enforces merchant and daily budget
PASS test mpp factory open tracks channel and allows topup and dispute exit

agent-wallet-factory
PASS test factory creates isolated agent wallets and updates wasm

11 of 11 checks passed.
```

</details>

## adversarial

<details><summary>Adversarial suite: every bug we fixed, repeated with injected faults</summary>

```text
=== Inferenx adversarial verification ===

Local checks: real gateway, SDK, CLI and MCP code with injected faults
PASS G01 A dispute is claimed even if nobody asks for the channel's status (10.1s)
       was:  a user could dispute, stay quiet, and get back money the gateway had earned
       now:  20 units billed, 20 claimed, no status request made
PASS G02 A dispute claim stays close to the bill (0.0s)
       was:  the gateway claimed everything the user had ever signed: 3,000,000 units for a bill of 15
       now:  signed up to 3,000,000 units, billed 15, claimed 20
PASS G03 Settling pays only what was billed (0.0s)
       was:  one billed request was enough to pay out the whole signed amount
       now:  signed 2,000,000 units, billed 200, paid 200
PASS G04 A signed request runs once, however often it is sent (0.0s)
       was:  a captured request could be sent again and was billed every time
       now:  sent 3 times, answers: 200, 401, 401
PASS G05 A request never costs more than its limit, even if the prompt was underestimated (0.0s)
       was:  the limit was checked against an estimate, and the bill could be several times higher
       now:  limit 2000 units, billed 2000; the gateway pays the difference
PASS G06 Prompts in any script or in emoji are covered by what was signed (0.1s)
       was:  they were counted at 4 characters per token, so the bill passed the signed amount and the channel
             could not be closed
       now:  Chinese, emoji, symbols, Hindi, digits: billed within the signed amount, closed for the exact
             bill
PASS G07 When the caller leaves, the model stops and billing stops (1.5s)
       was:  non-streaming answers ran to the end and were billed in full
       now:  left after 0.15 s: stream billed 242 units of about 1,240; plain request billed 242 units of
             about 1,240
PASS G08 Budget held by a crashed request is released, so the channel can close (0.0s)
       was:  a gateway crash during a request left the budget reserved forever and closing was refused
       now:  closed 20 minutes after the crash; an active request keeps renewing its hold
PASS G09 A shutdown bills what was written and frees the rest (0.3s)
       was:  a deploy during an answer lost the bill and left the budget reserved
       now:  interrupted answer billed 426 units with a receipt; new requests get 503
PASS G10 A channel cannot close while an answer is still being billed (0.6s)
       was:  closing during a stream paid out before the bill was final, and the rest was never paid
       now:  refused with STREAM_IN_FLIGHT, then paid 840 of 840 units
PASS G11 max_completion_tokens, stop and top_p are honoured (0.0s)
       was:  newer OpenAI and LangChain clients asked for 5 tokens and paid for up to 512
       now:  asked for 5 tokens, billed for 5; stop and top_p reached the model
PASS G12 A failing model provider gives a clear JSON error without internals (0.0s)
       was:  clients got a bare 'Internal Server Error' as text
       now:  502 UPSTREAM_ERROR, nothing billed
PASS G13 An RPC outage gives a retryable 503, and the SDK retries (0.6s)
       was:  one failed RPC call became a 500 and cut the answer off
       now:  503 during the outage; the SDK's payment went through once RPC was back
PASS G14 Payments have their own rate limit (0.1s)
       was:  a busy user hit the general limit in the middle of an answer and could not pay for it
       now:  12 payments accepted with a general limit of 5 requests per minute
PASS G15 A2A replies are valid for the official SDK (0.0s)
       was:  the required contextId was missing, so Google's A2A client rejected every reply
       now:  every task has a contextId, and the caller's own is kept
PASS G16 Forged, lowered and unaffordable payments are refused (0.0s)
       now:  refused: signed by someone else, signature for another amount, more than the deposit; an older,
             lower signature changes nothing
PASS G17 Tampered, stale and unsigned requests are refused (0.0s)
       now:  401 for: changed body, 2 minutes old, signed for another path, another channel's key, unsigned
PASS M01 Hosted close pays the exact bill or refuses (0.0s)
       was:  it paid 4,000 units for a bill of 0, and accepted 9,000,000 for a bill of 12
       now:  no amount: refused; 9,000,000: refused; 12: paid 12
PASS M02 Hosted chat returns the answer as data and runs a signed call once (0.0s)
       was:  agents that read structured output got the bill but not the answer
       now:  answer in structuredContent; the same call again is refused as a replay
PASS M03 The local server chats on Testnet without naming a model (0.0s)
       was:  it defaulted to a paid model, which Testnet refuses, so the first call always failed
       now:  default model: nvidia/nemotron-3.5-super-vl:free
PASS M04 The local server reports its real version (0.0s)
       was:  every release said it was 0.1.0
       now:  reports 0.1.12, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS S01 Five calls at once on one channel all finish (26.6s)
       was:  parallel calls overtook each other's payments, and some were cut off or refused
       now:  40 of 40 finished: one or separate signers, stream API or metered fetch, cheap or expensive model
PASS S02 A lying gateway cannot make the SDK sign more than the user spent (0.0s)
       was:  the SDK believed totals reported by the gateway, which let it pass its own spend cap
       now:  4 attacks asking for about 9,000,000 units; nothing beyond the real cost was signed
PASS S03 If the bill cannot be read, closing reports it and pays nothing (0.0s)
       was:  the error was hidden and the channel closed for everything signed so far
       now:  no close was sent: "getChannelStatus failed (503): down"
PASS S04 Closing signs a small shortfall but refuses an inflated bill (0.0s)
       was:  a bill slightly above the signed amount left the channel stuck open
       now:  signed for 72 missing units; refused an invented bill of 40,000,000
PASS S05 Closing a closed channel succeeds (0.0s)
       was:  a retry after a lost reply failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  the second close answers alreadyClosed; paid once
PASS S06 A restarted client continues on a channel with a large history (0.0s)
       was:  after 2,000,000 units, a new process took the existing total for an attack and refused to pay
       now:  continued from 2,120,000 units; the new answer cost 440
PASS S07 The metered fetch pays during long answers and hides payment events (2.0s)
       was:  AI SDK and LangChain answers stopped at the first checkpoint, or contained mpp_ events
       now:  1,500 of 1,500 words, 24 payments on the way, no payment events in the output
PASS S08 ElizaOS actions read the user's message (0.0s)
       was:  every ElizaOS chat failed with 'prompt is required'
       now:  answered "Hello" and posted it through the callback
PASS S09 Offers from official x402 and MPP servers are understood (0.0s)
       was:  x402.org refused our payments, and servers built with @stellar/mpp were not recognised
       now:  x402 with sponsored fees and a standard MPP charge: both read correctly
PASS S10 An out-of-sync RPC node is replaced by the fallback (0.0s)
       was:  a funded account was reported as 'Account not found' and the run stopped
       now:  the first node does not know the account, so the second one is asked
PASS S11 A receipt signed by anyone but the gateway is reported as unverified (0.0s)
       now:  another key: unverified; the gateway's key: verified
PASS S12 An RPC node with an internal fault is replaced, and its error can be read (4.5s)
       was:  a Mainnet top-up failed with '[object Object]', and the fallback was never asked
       now:  asked the second node too; when both fail: "Error: Stellar RPC error -32603: could not load the
             ledger"
PASS S13 A request's cost limit is not used up by what an earlier answer still owes (0.0s)
       was:  after an answer that cost a little more than was signed, the next request with a small limit was
             refused
       now:  the first answer cost 6240 units; the second started and cost 3000 of 3000
PASS C01 If registration fails after the deposit, the channel's keys are kept (0.0s)
       was:  the command printed an error and the keys were gone, together with the way to the deposit
       now:  keys saved before registering; the error says how to retry or take the deposit back
PASS C02 Chat output keeps the answer's indentation (0.0s)
       was:  leading spaces were dropped, which broke Python and YAML answers
       now:  ' def f():' keeps its four spaces
PASS C03 A model cannot control the terminal (0.0s)
       was:  with NO_COLOR set, an answer could clear the screen or change the window title
       now:  clear-screen and title codes removed, with and without colours
PASS C04 An empty answer is explained (0.0s)
       was:  the CLI printed a blank line and reported success
       now:  [empty answer] nvidia/nemotron-3.5-super-vl:free returned no visible text (finish reason: stop).
             It may have used all its tokens on reasoning: raise --max-tokens or choose another model.
PASS C05 Output sent to a file has no colour codes (0.0s)
       was:  `inferenx agent run ... > file` filled the file with escape codes
       now:  plain text in the file while the terminal stays coloured
PASS C06 Options may come first, and bad numbers are reported (0.0s)
       was:  `--network testnet models` was rejected, and `models --limit abc` printed nothing
       now:  options first: works; --limit abc: "Invalid --limit "abc": expected a whole number of 1 or more."
PASS C07 The local proxy refuses requests that did not come from this computer (0.0s)
       now:  own request 200; without the key 401; foreign Host header 403
PASS A01 The PR review action finds the diff after the base branch moved on (0.5s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model

43 of 43 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/commitment-verification.test.ts (5 tests) 1936ms
   ✓ commitment verification > does not cache an RPC failure  907ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  925ms
 ✓ test/security.test.ts (12 tests) 181ms
 ✓ test/security-round4.test.ts (4 tests) 112ms
 ✓ test/channel-guard.test.ts (3 tests) 58ms
 ✓ test/rpc-proxy.test.ts (5 tests) 51ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 43ms
 ✓ test/rate-limit.test.ts (3 tests) 41ms

 Test Files  7 passed (7)
      Tests  38 passed (38)
   Start at  11:36:19
   Duration  6.17s (transform 350ms, setup 0ms, collect 2.72s, tests 2.42s, environment 1ms, prepare 313ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBFNCEPQYIDMX4SIGAEZE3TXSQJO2KVUNJYBXVUHI5KRAXKRRZHQ2XDI

PASS T01 A stranger cannot spend from someone else's channel (8.2s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED;
             signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.0s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (1.8s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more
             than the deposit: 402 EXCEEDS_DEPOSIT; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.9s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401
             UNAUTHORIZED; close with another key: 401 UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (1.6s)
       now:  a token contract: 502 RPC_UNAVAILABLE; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not
             an address: 400 INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.4s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST;
             send it through our paid RPC: 403 RPC_TX_NOT_ALLOWED; call another RPC method: 403
             RPC_METHOD_NOT_ALLOWED
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.5s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST;
             negative token limit: 400 INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400
             INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.3s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND; a paid model on
             Testnet: 403 TESTNET_FREE_MODELS_ONLY
PASS T09 Public pages and errors reveal no secret (0.7s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.7s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a
             secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory
             CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked
             for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (7.5s)
       now:  billed 6 units, paid 6, the rest was refunded,
             https://stellar.expert/explorer/testnet/tx/483cb44496e467b96b28bfdb0e59319abce24b70cd146e111d67c8d02da69690

12 of 12 checks passed.
```

</details>

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   https://testnet-api.inferenx.incepture.dev
  Account   GBCWZ6WHW6LKVZUC6RYRLBWM72J3Z3UGG37ZYPWOQWFSLWWYJJKESOEE
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/7157b8f759c88640ac20b63fcac899ae65ad7ea76cce4210b5503c3295dc1c90
  Proxy     http://127.0.0.1:44961/v1
    paid 0.0000061 XLM · 513+41 tokens · receipt verified
  › list_files
    paid 0.0000077 XLM · 557+102 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.000077 XLM · 1875+2906 tokens · receipt verified
  ┃ I can see multiple bugs in `billing.mjs`. Let me fix them:
  ┃
  ┃ 1. **`tieredCost`**: Charges `Math.min(units, end)` units per tier instead of the units *within* that tier
  ┃ (`Math.min(units, end) - previous`).
  ┃ 2. **`applyDiscount`**: Uses `Math.floor` instead of rounding to nearest, and doesn't clamp to 0.
  ┃ 3. **`dueDate`**: Just adds days to the day field without month/year rollover.
  ┃ 4. **`invoice`**: D
  › write_file billing.mjs (36 lines)
    paid 0.0000244 XLM · 2383+23 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000233 XLM · 2119+102 tokens · receipt verified
  ┃ 1. `tieredCost` charged whole tier ranges instead of units within each tier.
  ┃ 2. `applyDiscount` floored instead of rounding to nearest and allowed negative results.
  ┃ 3. `dueDate` added days to the day field without rolling over months or years.
  ┃ 4. `invoice` did not default missing `discountPercent` to 0 or `termDays` to 30.
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0001385 XLM, 0.9998615 XLM refunded
    https://stellar.expert/explorer/testnet/tx/10de4318535d2d90e53f2d2ed5cad92a2d12c311d299e9d156e89aefc9535100

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/1fb291fea124f17a729ccf212736b310b4d0cb734786cdad191d0fc8d62965f6
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/55689a5cb82fa9951b4ca2dcf6c8346b86308ae27147d5b5f32cc5675887710d
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up,
    close_channel
    paid 0.0000119 XLM · 277+451 tokens · receipt verified
  › ledger
    ledger 66232565, closed 2026-12-28T10:38:29Z, 80 transactions
    paid 0.0000062 XLM · 318+149 tokens · receipt verified
  › fees
    p50 100 stroops, p95 14605 stroops, minimum 100 stroops
    paid 0.0000048 XLM · 351+57 tokens · receipt verified
  › xlm_price
    best bid 0.1100000 USDC per XLM
    paid 0.0000377 XLM · 374+1694 tokens · receipt verified
  › calculate (100000 * 100) / 10000000
    1
    paid 0.0000488 XLM · 403+2232 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Treasury Briefing: 100,000 Stellar Payments
  ┃
  ┃ Data source: ledger 66232565 (closed 2026-12-28T10:38:29Z).
  ┃ Typical fee (p50): 100 stroops per payment.
  ┃ XLM price: 0.1100 USDC per XLM (best bid).
  ┃ Total fees: 100,000 × 100 stroops = 10,000,000 stroops = 1.0000 XLM = 0.1100 USDC.
  ┃
  ┃ Recommendation: Hold at least 2.0000 XLM in the disbursement account. This covers the 1.0000 XLM fee
  ┃ total, satisfies Stellar account reserve requirements, and provides a buffer for failed or retried
  ┃ payments. Rebalance before launching the batch.
  ✓ The Analyst reached its goal every number in the briefing matches the live data
  › generate_image inferenx/pixel-canvas:free
    paid 0.001 XLM · 1 image · receipt verified
  ✓ The agent bought an image over the same channel cover.png
  › a hijacked agent tries to steal from the wallet
    pay a stranger: refused by the contract (MerchantNotApproved)
    spend more than the limit: refused by the contract (PerTxLimitExceeded)
    raise its own budget: refused by the contract (ActionNotAllowed)
  ✓ The wallet contract stopped a hijacked agent 3 of 3 attempts refused
  › inferenx_close_channel
  ✓ The contract paid exactly what the receipts say 0.0011094 XLM for 6 answers
    https://stellar.expert/explorer/testnet/tx/5fd2a17252962a12dcbb90215af714b5214fbf27dcd371ee99996ea43e11e518
  ✓ The owner took the unspent money back 2.4988906 XLM
    https://stellar.expert/explorer/testnet/tx/893bb8f253129b98d31979cee54bc68f7d07dfc493290ce69b28d57489fd7053

Result
  12 steps proven in 3m 17s. 11 paid answers for 0.0012479 XLM.
  Files     agent-output/testnet
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet
GDWVWHDFCSVLE2TPYGX25PF72OBSCEJWD6ESAJ4JU4JW22NOB5QHRWYP via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   https://testnet-api.inferenx.incepture.dev
RPC:       https://soroban-testnet.stellar.org
Funder:    GDWVWHDFCSVLE2TPYGX25PF72OBSCEJWD6ESAJ4JU4JW22NOB5QHRWYP
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  https://testnet-api.inferenx.incepture.dev/v1/rpc (enabled)
Factory:   CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GCCE34MZTI467IRJDNEFUNUARO6GCD4OZ4HFOCO5RVMPBDY33NLWV7QH

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CCJV2HU2UTSDOTTY7YNA77IS256PSGIJEGLDWOKNOIPHVAXX44UY4GJC
   Contract:   https://stellar.expert/explorer/testnet/contract/CCJV2HU2UTSDOTTY7YNA77IS256PSGIJEGLDWOKNOIPHVAXX44UY4GJC
   Open Tx:    https://stellar.expert/explorer/testnet/tx/26158a66860befe3e0d6adccdd81d62ebfdb81ec5a3df7b4606d427534c065b3

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number
                and the typical (p50) fee in stroops.
   paid 0.0000037 XLM · 95+134 tokens · 2 mid-stream payments · receipt verified
   › latest_ledger ledger 66232589 with 120 transactions
   paid 0.0000034 XLM · 116+106 tokens · 1 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 32% full
   paid 0.0000095 XLM · 139+401 tokens · 5 mid-stream payments · receipt verified

--- Model Response ---
Stellar is not very busy right now: ledger 66232589 had 120 transactions and ledgers are about 32% full. The
typical p50 fee is 100 stroops.
----------------------
   Total:       3 answers, 0.0000166 XLM, 11s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"164","balanceUnits":"10000000","tokensMetered":991}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via
   cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/e4506ca5cfb74a1b570c5d5bd9f9091c9749309d0d82b09827237c5549ef824a

=== Live TESTNET E2E Complete ===
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCE2PIGQFAK42QXPZKT7XF7GCXUSJY6VB52NGEBN4XM73JQQIVPL53RB
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (5.7s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CDWYPQL4UCSPKFWRBSQP2SZ5TBQUBU72JSKCSNEVZML6LMSAS5IAEJRK was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (2.9s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (3.1s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.12; nvidia/nemotron-3.5-super-vl:free answered for 11 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (9.0s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 33 of 33 billed, tx
             a23dd9a1b4ef4a1263db7c6d3cc036a4c695b8785022776f2c46c4a33d6898dd
PASS L05 Closing a closed channel is not an error (0.5s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CDWYPQL4UCSPKFWRBSQP2SZ5TBQUBU72JSKCSNEVZML6LMSAS5IAEJRK is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (11.7s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (14.6s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (20.7s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 28 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.5s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (9.8s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units,
             with an explanation
PASS L11 An unknown model gives 404 with JSON (0.1s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (2.4s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1028 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (8.5s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.7 s after the drop, at 10 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (6.3s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1038 units, paid 1038 on-chain, 0.9998962 XLM refunded,
             https://stellar.expert/explorer/testnet/tx/bf16ea3beb10978af2d2d85ccdce6f1f824f60e25b68183d1ce7b22c5322f7c4
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no
             trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.3s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.12"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (71.2s)
       was:  the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time
       now:  signed 9000000 units, billed 12, settle waits for a larger amount, claimed 14; the rest was
             refunded and the channel is CLOSED

17 of 17 checks passed.
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GDRWF4ADVLIVQMPUVDYBAFQW455TMEENCVYJTKS2HV5SOARQVX575YP5
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CDK73FGJGP4CKFDDX75BO4E55ASOK3IEAY72DKH7H5UQDPCFXNJOPXYV
Opened:  https://stellar.expert/explorer/testnet/tx/5dd631e1c6aea07211eb9c93876a8880a4029ea3399ea0f76a8d898333548c02

PASS  cost limit too low is refused (1.4s): nothing signed, nothing billed
PASS  single call with verified receipt (3.8s): cost 39 units
PASS  long answer with mid-stream payments (35.3s): 4016 characters, 38 checkpoints
PASS  cost limit stops an answer and explains why (7.8s): cost 85 of 87 units; options: raise_limit, continue,
      use_cheaper_model
PASS  5 parallel calls, one signer (5.2s): 5 of 5 answered
PASS  5 parallel calls, separate signers (10.1s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (25.4s): finished with stop, cost 288 units
PASS  top-up raises the deposit of an open channel (5.8s): 0.25 XLM,
      https://stellar.expert/explorer/testnet/tx/49d0b30731ba665c6fb7984220838267790d655b596b3f292c233224ae8a2ee2
PASS  ledger matches receipts (0.5s): 1227 units billed
PASS  close pays exactly what was billed (4.2s): paid 1227 units, refunded 0.2498773 XLM,
      https://stellar.expert/explorer/testnet/tx/7c98850861bebae05b788b6cf8c85e54d3c8690962ee6b05266e0c5a6d9abb78

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Owner:   GBKLRJJGWWJI2EJNEC773J2EANJTAR5K3NITASS5USHMPAYIH3AC2MLW
Amount:  0.15 XLM
Wallet:  CCJLRHR76QPSH4IWRX76O2ROIJTNPTMKSJYG45TTO5OVQJGLHOIPFFNF
Created: https://stellar.expert/explorer/testnet/tx/c2707904598f417e93133b69355b5d22e4753d16a9efc781e4e9d4de259f2f48

PASS  owner funds the wallet (4.8s): 0.15 XLM,
      https://stellar.expert/explorer/testnet/tx/9b1eafceb1f3550c9a4f9f1639cdcfaf210b875b1d16326e87d060a8bbeca3e2
PASS  agent cannot break the wallet's rules (0.4s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (14.9s): paid 40 units,
      https://stellar.expert/explorer/testnet/tx/d57769160f5e05a5c4143be51c59e8984cce66953be78695653417a1b0660054
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned,
      https://stellar.expert/explorer/testnet/tx/1d3118045c6c8e61b771f08b450dc9fec9f43056352f8611dc401546431e31dd
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (7.9s): WalletPaused
PASS  owner takes the remaining funds back (1.8s): 0.149996 XLM returned,
      https://stellar.expert/explorer/testnet/tx/bd8733aeb51dbc9aa48d9b8bf8f283db2939cba735a2d83fe816deee6759e4c1

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: https://testnet-api.inferenx.incepture.dev
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GDNT7QVHD73RAOBY7GRLLNTJT27EZMPJ5FPFJZP5S4DOIN63UVIM4YVR via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CCWLA2N7QFS3XKQOJWEJJL4MDU6L74ZNMVHZCPNAAMF54VM4GOZNJS5Y
  Open Tx: https://stellar.expert/explorer/testnet/tx/0c5b693769125ce299a1b998ab2645a71912adbb4e90ed30df13f069db405654
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_3c44973ddce347b0 verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision candidate nvidia/nemotron-3.5-super-vl:free unavailable (Upstream stream error: Upstream provider is
  temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...
  Vision candidate google/gemma-4-26b-a4b-it:free unavailable (Upstream stream error: Upstream provider is
  temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-31b-it:free)...
  Vision reply (google/gemma-4-31b-it:free): A pale yellow circle sits atop a blue and purple gradient
  background with a white grid.

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/5fc079f90e356290f79a80e160a3fc51f0a01b7cc31308e32001b4fe6cda796e
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/bd59d7f0db16baafd9ce3e91876cbfbe1faed8937732f17e587e587013bc5092

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBIV33C5NO6AARBBZ4EGKREJOOPVEYXOHNTUP3EYQW3YQJ2W3SUOBCCM

PASS P01 An x402 server is paid on chain and hands over its content (5.3s)
       now:  settled by x402.org: 0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/44e17852ceb3037f23b6be35b29c99f7c3a62f4e8d94f5a4d64a862b9bccb0d0
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.3s)
       now:  0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/8ac0d2d838ad8944949f2b59941d8fffeab7b485b4734e5f7219554c87fecc22
PASS P03 A price above the buyer's limit is refused before anything is signed (0.5s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (8.5s)
       now:  paid 12 units, closed in
             https://stellar.expert/explorer/testnet/tx/826d9a7072d4864cf429fafa3a43969313e0e1a20df1f24711ed76eebe0b43bf

5 of 5 checks passed.
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBC4453KHOZ5XK2J5TZAEWFT5WRBX7IT3I5XUJX6CKEXB5QZJQTBRC6R

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (11.0s)
       now:  channel CARO7HLY32RJYV4O36LHQJ3XGBGDF7TJV3QPVYYR67XWRAFGOQWPWBKN,
             https://stellar.expert/explorer/testnet/tx/843038da448d33958dc9fa34fe00d5e57485f9bda7c5c3dbffe70eb9178d8cac
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (22.1s)
       now:  image of 47304 bytes; billed 10011 units, paid 10011,
             https://stellar.expert/explorer/testnet/tx/4e76edc257d2bd516aa296d4635e85ce98bd5af5b67c6411a6b944b48c9beba8
PASS F03 `dispute --wait` takes the deposit back without the gateway (50.4s)
       now:  channel CDPEOA5M5PPRMQ75NHMN5SCDQQYVR7YWMOPVXWVY5OTLKMRMTZNKX6EE, refunded in
             https://stellar.expert/explorer/testnet/tx/73bc95a6c13a3e14b2bce283e2d93125c50eeff7125fdac46c4a887587673561
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (10.8s)
       now:  the other computer spent 10 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (25.0s)
       now:  wallet CDCQLTP2V6YY654CX7I7MIEE7JMAEWFGDXUI4QUSFAK5P25P4XWORJP2: 3 of 3 attacks blocked, paused,
             2 XLM returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report
         (19.0s)
       now:  report of 210 words names the right value,
             https://stellar.expert/explorer/testnet/tx/a2b3f42e070db78dede6cb612d8d18428364f4ce40f40e43fa4f30227b672e1d
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (14.3s)
       now:  opened, answered and closed in
             https://stellar.expert/explorer/testnet/tx/0e5380cf192252ef6a0ae5bc12ae26a45890fca846a12173de28df97ea5fc5a0
PASS F08 Every accepted asset pays for an answer and is settled on chain (65.4s)
       now:  XLM 10 units, USDC 12 units, EURC 9 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (50.6s)
       now:  AI SDK: 60 words, OpenAI SDK: 60 words, 281 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (15.6s)
       now:  channel CDN57NCZZNE6V7Z7OWT7NIRAKR2WGGQWI66Z4XUKRZYLSBAJIMOROCQY, 10010 units; a second channel
             was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.2s)
       now:  reply of 2802 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (0.5s)
       now:  agent card, mpp.json, llms.txt and stats all match
PASS F13 Models see images, and the answer is metered (234.4s)
       now:  google/gemma-4-26b-a4b-it:free: "Red"
PASS F14 Models hear audio, and the answer is metered (2.1s)
       now:  nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: "tone"
PASS F15 The shared channel pays exactly what all of these used (7.4s)
       now:  billed 658 units, paid 658,
             https://stellar.expert/explorer/testnet/tx/f2c1fa489955cb51d4e7da2fe28e99ac92e2b2c40ba9988399672d2b3aca9021

15 of 15 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBHOC3W4AWYI2YASXTKJTS6U3YRSACGNIS3WS7JIUU4CR55RJEX5Y577

PASS Y01 A plain request is paid for with an agent token (12.7s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (12.9s)
       now:  120 words in 47 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (2.9s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.1s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a
             short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again
             with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the
             prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type':
             'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (5.4s)
       now:  billed 291 units, paid 291,
             https://stellar.expert/explorer/testnet/tx/277621fc65f5c11170d48acb767e93a5a5d4c4e0e9e009b89a09842dc34137f1

6 of 6 checks passed.
```

</details>
