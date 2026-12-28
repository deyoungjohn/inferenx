# Verification results: mainnet

Written by `pnpm run verify --mainnet --report` at commit `56a4fd12`, 2026-12-28T05:32:41.507Z. linux x64, 16 CPUs, Node 22.23.1. Total time: 11m 07s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 156 of 156 | 1m 20s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 20 of 20 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 3s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 42 of 42 | 44s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 38 of 38 | 5s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 42s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 33s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 16 of 16 | 1m 46s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 56s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 55s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 2 of 2 | 1m 14s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 1m 14s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 32s | Pass |

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/pricing.test.ts (5 tests) 10ms
 ✓ test/assets.test.ts (4 tests) 11ms
 ✓ test/receipt.test.ts (3 tests) 85ms
 ✓ test/agent-token.test.ts (2 tests) 62ms
 ✓ test/schemas.test.ts (4 tests) 68ms
 ✓ test/commitment.test.ts (2 tests) 14ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  06:21:35
   Duration  1.82s (transform 517ms, setup 0ms, collect 4.93s, tests 250ms, environment 3ms, prepare 1.13s)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/checkout-and-wallet.test.ts (16 tests) 151ms
 ✓ test/integrations.test.ts (2 tests) 297ms
 ✓ test/sdk-client.test.ts (4 tests) 355ms
 ✓ test/regressions.test.ts (23 tests) 65381ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  6060ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  7616ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5971ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  7884ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5900ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7869ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5851ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  8521ms
   ✓ ten separate signers on an expensive model stay within their default caps  6028ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1206ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2434ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  06:21:37
   Duration  67.45s (transform 980ms, setup 0ms, collect 6.05s, tests 66.18s, environment 1ms, prepare 629ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 220ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  06:22:46
   Duration  1.74s (transform 368ms, setup 0ms, collect 1.16s, tests 220ms, environment 0ms, prepare 124ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/agent-token-cli.test.ts (1 test) 49ms
 ✓ test/output.test.ts (10 tests) 59ms
 ✓ test/cli.test.ts (3 tests) 184ms
 ✓ test/proxy.test.ts (3 tests) 263ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 280ms
 ✓ test/cost-limit.test.ts (12 tests) 564ms

 Test Files  6 passed (6)
      Tests  35 passed (35)
   Start at  06:22:48
   Duration  2.20s (transform 905ms, setup 0ms, collect 7.35s, tests 1.40s, environment 2ms, prepare 785ms)

 RUN  v3.2.7 ./packages/gateway

 ✓ test/models.test.ts (3 tests) 14ms
 ✓ test/config.test.ts (4 tests) 91ms
 ✓ test/store.test.ts (2 tests) 75ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 66ms
 ✓ test/discovery.test.ts (3 tests) 98ms
stdout | test/payouts.test.ts > payouts (in-memory store) > claims disputes without a status read, with the smallest commitment that covers the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 20 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > forgoes a negligible shortfall instead of claiming far more than the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 13 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > does not let an early small commitment hide a large bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 3000000 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > sweeps with a commitment that does not exceed the bill
[inferenx-sweeper] Threshold auto-settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 150 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

 ✓ test/images.test.ts (5 tests) 175ms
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

 ✓ test/sponsor-open.test.ts (4 tests) 175ms
 ✓ test/sse-meter.test.ts (3 tests) 293ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 502ms
 ✓ test/payouts.test.ts (20 tests) 555ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  06:22:51
   Duration  2.53s (transform 1.26s, setup 0ms, collect 13.86s, tests 2.04s, environment 3ms, prepare 1.68s)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
....................
----------------------------------------------------------------------
Ran 20 tests in 1.679s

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
PASS test med2 constructor rejects zero key
PASS test med2 constructor rejects owner eq agent
PASS test bundled multi transfer cannot bypass daily budget
PASS test flattened factory open with constructor and transfer subcontexts
PASS test med2 set agent and 2step owner transfer
PASS test high1 refund waiting period ceiling and ctor matching
PASS test x402 transfer enforces merchant and daily budget
PASS test high4 per token budget isolation
PASS test agent cannot self escalate or bypass when paused or revoked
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
       was:  they were counted at 4 characters per token, so the bill passed the signed amount and the channel could not be closed
       now:  Chinese, emoji, symbols, Hindi, digits: billed within the signed amount, closed for the exact bill
PASS G07 When the caller leaves, the model stops and billing stops (1.5s)
       was:  non-streaming answers ran to the end and were billed in full
       now:  left after 0.15 s: stream billed 250 units of about 1,240; plain request billed 250 units of about 1,240
PASS G08 Budget held by a crashed request is released, so the channel can close (0.0s)
       was:  a gateway crash during a request left the budget reserved forever and closing was refused
       now:  closed 20 minutes after the crash; an active request keeps renewing its hold
PASS G09 A shutdown bills what was written and frees the rest (0.3s)
       was:  a deploy during an answer lost the bill and left the budget reserved
       now:  interrupted answer billed 410 units with a receipt; new requests get 503
PASS G10 A channel cannot close while an answer is still being billed (0.5s)
       was:  closing during a stream paid out before the bill was final, and the rest was never paid
       now:  refused with STREAM_IN_FLIGHT, then paid 840 of 840 units
PASS G11 max_completion_tokens, stop and top_p are honoured (0.0s)
       was:  newer OpenAI and LangChain clients asked for 5 tokens and paid for up to 512
       now:  asked for 5 tokens, billed for 5; stop and top_p reached the model
PASS G12 A failing model provider gives a clear JSON error without internals (0.0s)
       was:  clients got a bare 'Internal Server Error' as text
       now:  502 UPSTREAM_ERROR, nothing billed
PASS G13 An RPC outage gives a retryable 503, and the SDK retries (0.5s)
       was:  one failed RPC call became a 500 and cut the answer off
       now:  503 during the outage; the SDK's payment went through once RPC was back
PASS G14 Payments have their own rate limit (0.0s)
       was:  a busy user hit the general limit in the middle of an answer and could not pay for it
       now:  12 payments accepted with a general limit of 5 requests per minute
PASS G15 A2A replies are valid for the official SDK (0.0s)
       was:  the required contextId was missing, so Google's A2A client rejected every reply
       now:  every task has a contextId, and the caller's own is kept
PASS G16 Forged, lowered and unaffordable payments are refused (0.0s)
       now:  refused: signed by someone else, signature for another amount, more than the deposit; an older, lower signature changes nothing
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
PASS S01 Five calls at once on one channel all finish (26.2s)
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
PASS S12 An RPC node with an internal fault is replaced, and its error can be read (0.0s)
       was:  a Mainnet top-up failed with '[object Object]', and the fallback was never asked
       now:  asked the second node too; when both fail: "Error: Stellar RPC error -32603: could not load the ledger"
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
       now:  [empty answer] openai/gpt-4o-mini returned no visible text (finish reason: stop). It may have used all its tokens on reasoning: raise
             --max-tokens or choose another model.
PASS C05 Output sent to a file has no colour codes (0.0s)
       was:  `inferenx agent run ... > file` filled the file with escape codes
       now:  plain text in the file while the terminal stays coloured
PASS C06 Options may come first, and bad numbers are reported (0.0s)
       was:  `--network testnet models` was rejected, and `models --limit abc` printed nothing
       now:  options first: works; --limit abc: "Invalid --limit "abc": expected a whole number of 1 or more."
PASS C07 The local proxy refuses requests that did not come from this computer (0.0s)
       now:  own request 200; without the key 401; foreign Host header 403
PASS A01 The PR review action finds the diff after the base branch moved on (0.2s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model

42 of 42 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/rate-limit.test.ts (3 tests) 99ms
 ✓ test/rpc-proxy.test.ts (5 tests) 123ms
 ✓ test/security-round6.test.ts (6 tests) 92ms
 ✓ test/channel-guard.test.ts (3 tests) 153ms
 ✓ test/security-round4.test.ts (4 tests) 178ms
 ✓ test/security.test.ts (12 tests) 317ms
 ✓ test/commitment-verification.test.ts (5 tests) 2116ms
   ✓ commitment verification > does not cache an RPC failure  907ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  926ms

 Test Files  7 passed (7)
      Tests  38 passed (38)
   Start at  06:23:44
   Duration  3.85s (transform 837ms, setup 0ms, collect 8.59s, tests 3.08s, environment 2ms, prepare 1.12s)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (mainnet) ===
Gateway: https://api.inferenx.incepture.dev
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS T01 A stranger cannot spend from someone else's channel (14.7s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED; signature for another path: 401
             UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.3s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (2.2s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more than the deposit: 402 EXCEEDS_DEPOSIT;
             random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (1.1s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401 UNAUTHORIZED; close with another key: 401
             UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (1.8s)
       now:  a token contract: 502 RPC_UNAVAILABLE; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not an address: 400 INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.6s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST; send it through our paid RPC: 403
             RPC_TX_NOT_ALLOWED; call another RPC method: 403 RPC_METHOD_NOT_ALLOWED
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.7s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST; negative token limit: 400
             INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400 INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.3s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND
PASS T09 Public pages and errors reveal no secret (1.1s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (1.0s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 7 tools takes a secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted mainnet channel factory CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75.
             Pass --allow-factory CCW (it was asked for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (11.3s)
       now:  billed 72 units, paid 72, the rest was refunded,
             https://stellar.expert/explorer/public/tx/d2ef343df210e25921d61a97b54235aa5fa0498b6293c63dce73c7e741d0692d

12 of 12 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
=== Inferenx Live E2E (MAINNET) ===
Gateway:   https://api.inferenx.incepture.dev
RPC:       https://mainnet.sorobanrpc.com
Funder:    GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit:   0.50 USDC (5000000 units)
Model:     openai/gpt-4o-mini
Fallback:  https://api.inferenx.incepture.dev/v1/rpc (enabled)
Factory:   CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO
Asset:     USDC (CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75)
Recipient: GCCOAGJL3W6CECCTJ5VL3WPWQSPM7WTGRNU2YYREXEVZIRNDM3DFKDKK

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CDBV6QY5XVCZLYHAO2XD42J4BPFNCRRRGM2VHCLGBEI4D35EX6I2KFFC
   Contract:   https://stellar.expert/explorer/public/contract/CDBV6QY5XVCZLYHAO2XD42J4BPFNCRRRGM2VHCLGBEI4D35EX6I2KFFC
   Open Tx:    https://stellar.expert/explorer/public/tx/0500b0d3a5152522674e222d2644632c279605a17278b98a417c8d668aa5cbed

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number and the typical (p50) fee in stroops.
   paid 0.0000146 USDC · 82+3 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66228801 with 206 transactions
   paid 0.0000159 USDC · 94+2 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 41% full
   paid 0.000041 USDC · 113+38 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
Stellar is currently busy with the latest ledger number 66228801 having 206 transactions and is 41% full. The typical (p50) fee is 100 stroops.
----------------------
   Total:       3 answers, 0.0000715 USDC, 7s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"5000000","latestCommittedUnits":"926","balanceUnits":"5000000","tokensMetered":332}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/public/tx/4b4ad572fded422adbf27f215865d6a6a7d13716934a40d79103c54ac48c5fb4

=== Live MAINNET E2E Complete ===
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (mainnet) ===

Live checks on mainnet
Gateway: https://api.inferenx.incepture.dev
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Model:   openai/gpt-4o-mini
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (6.7s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CBHQVHXFLVKISJ6EOWK75KPOWXOXTSHWY5ZBCZJBAYRAQDCCJHV2KTKC was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.1s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (3.6s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.12; openai/gpt-4o-mini answered for 72 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (12.5s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 900000 units refused; paid 173 of 173 billed, tx acaf47306e3332787dd49517e0aed88abc2257397131ae4f175b48a456e5d64d
PASS L05 Closing a closed channel is not an error (1.0s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CBHQVHXFLVKISJ6EOWK75KPOWXOXTSHWY5ZBCZJBAYRAQDCCJHV2KTKC is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (13.7s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 846 of 1363 signed; emoji: billed 3225 of 4623 signed
PASS L07 Five equal questions at once all get answers (8.6s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (11.3s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with stop, 24 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.7s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (5.6s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 742: refused, nothing billed; essay stopped at 977 of 1021 units, with an explanation
PASS L11 An unknown model gives 404 with JSON (0.1s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (2.6s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 15539 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (8.9s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.9 s after the drop, at 935 of about 18540 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (10.6s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 16474 units, paid 16474 on-chain, 0.0983526 USDC refunded,
             https://stellar.expert/explorer/public/tx/0157db88e80a8534f7f10c99311fdd516597fd34ab0e393ad815d8459ce528bb
PASS L15 The gateway can receive every asset it accepts (1.2s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no trustline
       now:  trustlines for USDC, PYUSD, USDT0, EURC, USDe
PASS L16 The published packages install and run, and each has a README (10.6s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.12"; 4 of 4 packages have a README

16 of 16 checks passed.
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (MAINNET) ===
Gateway: https://api.inferenx.incepture.dev
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit: 0.2 USDC
Model:   openai/gpt-4o-mini
Channel: CAFMP5OIJ35GFQTBN4TONWHD6JEXDWNWSTTLYSMKFFMLPWLT7KQKTN7E
Opened:  https://stellar.expert/explorer/public/tx/d4ebe05214b485d86b427428eb868b57391b4d9099c6867a8577fc80f9881428

PASS  cost limit too low is refused (1.3s): nothing signed, nothing billed
PASS  single call with verified receipt (2.9s): cost 276 units
PASS  long answer with mid-stream payments (8.6s): 4798 characters, 23 checkpoints
PASS  cost limit stops an answer and explains why (2.5s): cost 1146 of 1196 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (1.6s): 5 of 5 answered
PASS  5 parallel calls, separate signers (2.2s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (6.8s): finished with stop, cost 3236 units
PASS  top-up raises the deposit of an open channel (9.5s): 0.25 USDC,
      https://stellar.expert/explorer/public/tx/e4664143a9aa8107590553dfda0797044728c700953203fc5fcf0de0ca773ab9
PASS  ledger matches receipts (0.7s): 10588 units billed
PASS  close pays exactly what was billed (9.1s): paid 10588 units, refunded 0.2489412 USDC,
      https://stellar.expert/explorer/public/tx/3a6d5700c152742ac2938379c164f2cc17615b76a165d55836ecc8f9eeaeb1f0

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (MAINNET) ===
Gateway: https://api.inferenx.incepture.dev
Owner:   GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Amount:  0.15 USDC
Wallet:  CCX2KUR6SA76OE6DRB3Y4WVKQM4EVOOSJMOGUSAAGUDG2VDYISMGM6TO
Created: https://stellar.expert/explorer/public/tx/41e6dfdeebb341776fc6ffd8355c72f9ad47e5af8edc40968c5dacb4110e3dd7

PASS  owner funds the wallet (5.0s): 0.15 USDC,
      https://stellar.expert/explorer/public/tx/35aa351edd1c6257e976d06dfbd073a8816b117a1be6e4793c5177ccf0eff6da
PASS  agent cannot break the wallet's rules (3.1s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (18.6s): paid 233 units,
      https://stellar.expert/explorer/public/tx/d3815c2d46d88c9a32b5577805b935c545ce9d549535d1b15edff9c1bfd3d3dc
PASS  agent recovers a deposit without the gateway (52.8s): 0.05 USDC returned,
      https://stellar.expert/explorer/public/tx/f825716e4dae1ac48d905f323cefa0f3bad753e9e500fc44c709445fed604391
PASS  daily budget is used up on chain (3.5s): 0.1 USDC spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (13.8s): WalletPaused
PASS  owner takes the remaining funds back (8.2s): 0.1499767 USDC returned,
      https://stellar.expert/explorer/public/tx/8156d28624817bb110cf9a1103d79518e38513f446f2e10026f7c456758cd836

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (MAINNET · USDC) ===
Gateway: https://api.inferenx.incepture.dev
RPC:     https://mainnet.sorobanrpc.com
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

[1/2] Opening 0.05 USDC channel via Gateway Fee-Bump (0 XLM gas) for multimodal MPP metering...
  Channel: CAYK3LTC7UBGGV6WUSDXCD6APW4CQVDQZ4S5QMCYYCL5UFRCYQYAI5UR
  Open Tx: https://stellar.expert/explorer/public/tx/6430bad86d3f443c881a7be71efa7c34917f878305ddf31d08d2e563028d0c46
  Gas:     Fee-Bumped by Gateway (1385078 stroops; 0 XLM spent by agent)
  Generating image with recraft/recraft-v4.1-flash-v2...
  Saved PNG: /tmp/inferenx-mainnet-image.png (487518 bytes)
  Cost:    72100 units ($0.00721)
  Receipt: img_e989d52f5330430a verified=true
  Close Tx: https://stellar.expert/explorer/public/tx/ce433b6a14f8261a54cb96f87e5fa6fff74f64ef0ffdc6819d13f4b5586cbe85

[2/2] Opening short-window (6-ledger) channel for unilateral dispute proof...
  Dispute Channel: CCXORISKHK62LTXEZLBTATRGFSTHOXBEM37M3X5O5CBWC6A4T6JAUDOG
  Open Tx:         https://stellar.expert/explorer/public/tx/d3bc9f54c0d9eb03dc32a88f8f310c5966811e82915bb8483d59adb99201d47d
  Close-Start Tx:  https://stellar.expert/explorer/public/tx/6c48d056159402114eb17426034ff4834f0e0742a1f0773ff64884db584178e4
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  Refund Tx:       https://stellar.expert/explorer/public/tx/c52e9089e825d5758d48d7e11f04abe606f5f6b304b21c88ed224efcf8c09889

2 of 2 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (mainnet) ===
Gateway: https://api.inferenx.incepture.dev
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS P01 An x402 server is paid on chain and hands over its content (34.8s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/d92c8e7d63de0c6b6a2aca765200bf6f25ca6779c0943d0dc6aeb79820799d04
PASS P02 An official MPP charge server is paid on chain and hands over its content (11.9s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/dec5c60cbc118e7fae33bec779dfd990196a56f9483cb98527578b47e6f7be21
PASS P03 A price above the buyer's limit is refused before anything is signed (1.1s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (1.1s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (19.8s)
       now:  paid 72 units, closed in https://stellar.expert/explorer/public/tx/0fbfdca78f96278a39331f53c9e29f78b6ca973d4434c9613415b0d48593349c

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (mainnet) ===
Gateway: https://api.inferenx.incepture.dev
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS Y01 A plain request is paid for with an agent token (11.3s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (4.0s)
       now:  118 words in 143 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (4.1s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.2s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a short answer, which need about 163 units.
             Nothing was billed.\nOptions:\n- Send the request again with a cost limit of 12424 units, which covers an answer of up to 2000 tokens.\n-
             Shorten the prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type': 'invalid_request_error', 'code': 'CO
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (7.6s)
       now:  billed 1043 units, paid 1043, https://stellar.expert/explorer/public/tx/0dcedae29634ee8b9dd1d9affd6c60b4cd7d0512a2646dbd9cdbbdc9ab39122e

6 of 6 checks passed.
```

</details>
