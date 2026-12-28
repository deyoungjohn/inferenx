# Verification results: testnet

Written by `pnpm run verify --testnet --report` at the commit that added this file, 2026-12-28T04:33:27.063Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 15m 11s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 156 of 156 | 1m 25s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 20 of 20 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 42 of 42 | 43s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 38 of 38 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 31s | Pass |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 2m 20s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 30s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 3m 17s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 59s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 34s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 20s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 39s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 40s | Pass |

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/receipt.test.ts (3 tests) 36ms
 ✓ test/agent-token.test.ts (2 tests) 25ms
 ✓ test/schemas.test.ts (4 tests) 27ms
 ✓ test/commitment.test.ts (2 tests) 6ms
 ✓ test/pricing.test.ts (5 tests) 3ms
 ✓ test/assets.test.ts (4 tests) 3ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  05:18:16
   Duration  2.30s (transform 183ms, setup 0ms, collect 1.26s, tests 100ms, environment 1ms, prepare 297ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/regressions.test.ts (23 tests) 64877ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5956ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  7685ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  6261ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  8322ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5812ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7546ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5510ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  7817ms
   ✓ ten separate signers on an expensive model stay within their default caps  6379ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1027ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2532ms
 ✓ test/sdk-client.test.ts (4 tests) 177ms
 ✓ test/integrations.test.ts (2 tests) 167ms
 ✓ test/checkout-and-wallet.test.ts (16 tests) 74ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  05:18:19
   Duration  67.82s (transform 460ms, setup 0ms, collect 1.91s, tests 65.30s, environment 1ms, prepare 193ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 187ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  05:19:27
   Duration  1.11s (transform 312ms, setup 0ms, collect 757ms, tests 187ms, environment 0ms, prepare 56ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/cost-limit.test.ts (12 tests) 294ms
 ✓ test/proxy.test.ts (3 tests) 132ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 153ms
 ✓ test/cli.test.ts (3 tests) 92ms
 ✓ test/output.test.ts (10 tests) 27ms
 ✓ test/agent-token-cli.test.ts (1 test) 21ms

 Test Files  6 passed (6)
      Tests  35 passed (35)
   Start at  05:19:29
   Duration  4.21s (transform 493ms, setup 0ms, collect 2.62s, tests 721ms, environment 1ms, prepare 253ms)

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

 ✓ test/payouts.test.ts (20 tests) 439ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 403ms
 ✓ test/sse-meter.test.ts (3 tests) 193ms
 ✓ test/images.test.ts (5 tests) 79ms
 ✓ test/sponsor-open.test.ts (4 tests) 76ms
 ✓ test/discovery.test.ts (3 tests) 41ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 31ms
 ✓ test/store.test.ts (2 tests) 28ms
 ✓ test/config.test.ts (4 tests) 23ms
 ✓ test/models.test.ts (3 tests) 5ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  05:19:34
   Duration  6.73s (transform 481ms, setup 0ms, collect 3.84s, tests 1.32s, environment 1ms, prepare 482ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
....................
----------------------------------------------------------------------
Ran 20 tests in 1.734s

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
       now:  left after 0.15 s: stream billed 242 units of about 1,240; plain request billed 250 units of
             about 1,240
PASS G08 Budget held by a crashed request is released, so the channel can close (0.0s)
       was:  a gateway crash during a request left the budget reserved forever and closing was refused
       now:  closed 20 minutes after the crash; an active request keeps renewing its hold
PASS G09 A shutdown bills what was written and frees the rest (0.3s)
       was:  a deploy during an answer lost the bill and left the budget reserved
       now:  interrupted answer billed 402 units with a receipt; new requests get 503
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
       now:  reports 0.1.11, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS S01 Five calls at once on one channel all finish (26.0s)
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
       now:  asked the second node too; when both fail: "Error: Stellar RPC error -32603: could not load the
             ledger"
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

42 of 42 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/commitment-verification.test.ts (5 tests) 1933ms
   ✓ commitment verification > does not cache an RPC failure  907ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  920ms
 ✓ test/security.test.ts (12 tests) 199ms
 ✓ test/security-round4.test.ts (4 tests) 118ms
 ✓ test/channel-guard.test.ts (3 tests) 61ms
 ✓ test/rpc-proxy.test.ts (5 tests) 57ms
 ✓ test/rate-limit.test.ts (3 tests) 54ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 47ms

 Test Files  7 passed (7)
      Tests  38 passed (38)
   Start at  05:20:29
   Duration  6.27s (transform 372ms, setup 0ms, collect 2.74s, tests 2.47s, environment 1ms, prepare 323ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCXPEHJY44IJSE7NBUBPZF5MCHXTCRPKSSZHYX5E3LL4Q75BHK22AISV

PASS T01 A stranger cannot spend from someone else's channel (8.0s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED;
             signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.1s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (2.0s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more
             than the deposit: 402 EXCEEDS_DEPOSIT; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (1.0s)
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
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.8s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a
             secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory
             CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked
             for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (6.5s)
       now:  billed 6 units, paid 6, the rest was refunded,
             https://stellar.expert/explorer/testnet/tx/a1d6278d68e57d9edb34816d5552a7779d93c016092b13aac0945254b8519def

12 of 12 checks passed.
```

</details>

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   https://testnet-api.inferenx.incepture.dev
  Account   GAQUCBBN5T5OHU44NJEHLEVTJQKUJ6FNERGXYWU42LHLTWKKFFFQAGB6
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/cb16dde5929ffba6417affb2b9219d0c557d23a9a27d2c18dd612a71141e6d39
  Proxy     http://127.0.0.1:41905/v1
    paid 0.0000061 XLM · 513+41 tokens · receipt verified
  › list_files
    paid 0.0000077 XLM · 557+103 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000386 XLM · 1875+989 tokens · receipt verified
  › write_file billing.mjs (34 lines)
    paid 0.0000228 XLM · 2225+21 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000245 XLM · 1961+240 tokens · receipt verified
  ┃ - `tieredCost` charged every unit from zero in each tier instead of only the units within that tier's
  ┃ band.
  ┃ - `applyDiscount` used floor instead of round and allowed negative totals.
  ┃ - `dueDate` added days to the day field without rolling over months or years.
  ┃ - `invoice` did not apply the default `discountPercent` of 0 or `termDays` of 30.
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0000997 XLM, 0.9999003 XLM refunded
    https://stellar.expert/explorer/testnet/tx/a2ed187e24f1b530e389a407f90df21d4213137fd752d65e5a8a6541fec20a80

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/0fe859499f582353b09edeb997d2d917af292a7f9616ab1d767f27d363abb10d
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/eef3a0fa855f6defa8ab91e4bc5c2cce1c7f1bdcd73759f3e44b6a3ee7e8ced7
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up,
    close_channel
    paid 0.0000093 XLM · 277+324 tokens · receipt verified
  › ledger
    ledger 66228050, closed 2026-12-28T04:22:12Z, 162 transactions
    paid 0.00001 XLM · 319+340 tokens · receipt verified
  › fees
    p50 100 stroops, p95 8617 stroops, minimum 100 stroops
    paid 0.0000087 XLM · 351+254 tokens · receipt verified
  › xlm_price
    best bid 0.1112209 USDC per XLM
    paid 0.0000193 XLM · 374+772 tokens · receipt verified
  › calculate (100000 * 100) / 10000000
    1
    paid 0.0000491 XLM · 403+2247 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payout Fee Briefing
  ┃
  ┃ Data sourced from Stellar ledger 66228050 (closed 2026-12-28T04:22:12Z). The typical (p50) network fee is
  ┃ 100 stroops per payment. For 100,000 payments, total fees equal 10,000,000 stroops, or exactly 1.0000 XLM.
  ┃ The best bid on the Stellar exchange is 0.1112209 USDC per XLM, so the total fee cost is 0.1112 USDC (4
  ┃ decimals).
  ┃
  ┃ Recommendation: hold at least 1.1000 XLM to cover the estimated fees plus a buffer for account reserves,
  ┃ failed transactions, and fee fluctuations (p95 is 8,617 stroops). Holding 2.0000 XLM provides ample
  ┃ headroom for retries and sequence-number bumps without liquidity interruptions.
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
  ✓ The contract paid exactly what the receipts say 0.0010964 XLM for 6 answers
    https://stellar.expert/explorer/testnet/tx/d8a734eeabb37e65b8ffbc0a539642776277eb0913fd17d0093c30b27873449e
  ✓ The owner took the unspent money back 2.4989036 XLM
    https://stellar.expert/explorer/testnet/tx/eb638db833f8e0ae1c8934bb04f58758bf6d18e60d7c95eb017d73d8673ea165

Result
  12 steps proven in 2m 19s. 11 paid answers for 0.0011961 XLM.
  Files     agent-output/testnet
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet
GDS3RZYUKF4B7WG6RJQMBWREDIRP72ZOME4KRZ4QLNQ6ABMDM7XALPOM via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   https://testnet-api.inferenx.incepture.dev
RPC:       https://soroban-testnet.stellar.org
Funder:    GDS3RZYUKF4B7WG6RJQMBWREDIRP72ZOME4KRZ4QLNQ6ABMDM7XALPOM
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  https://testnet-api.inferenx.incepture.dev/v1/rpc (enabled)
Factory:   CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GCCE34MZTI467IRJDNEFUNUARO6GCD4OZ4HFOCO5RVMPBDY33NLWV7QH

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CDMOGM635EWFV2ORZW7OTUDMBWPMTK6Q23YFI7ZLDUZPAMX6I4WRMYIA
   Contract:   https://stellar.expert/explorer/testnet/contract/CDMOGM635EWFV2ORZW7OTUDMBWPMTK6Q23YFI7ZLDUZPAMX6I4WRMYIA
   Open Tx:    https://stellar.expert/explorer/testnet/tx/72d7702917e0250ed1ab4aee30b3c4471b5fd27c8981054139c6cad95a8089aa

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number
                and the typical (p50) fee in stroops.
   paid 0.0000029 XLM · 95+92 tokens · 1 mid-stream payments · receipt verified
   › latest_ledger ledger 66228067 with 239 transactions
   paid 0.0000037 XLM · 116+125 tokens · 1 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 36% full
   paid 0.0000071 XLM · 139+281 tokens · 3 mid-stream payments · receipt verified

--- Model Response ---
No, Stellar is not busy right now—ledgers are about 36% full and the typical fee is 100 stroops. The latest
ledger is 66228067.
----------------------
   Total:       3 answers, 0.0000137 XLM, 10s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"133","balanceUnits":"10000000","tokensMetered":848}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via
   cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/ff2cef9c00bafb4370528d54c85c6e0bd51a4634cfe901a19a95ef50aeb0c4a5

=== Live TESTNET E2E Complete ===
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GAK34IBKEJSLXWEYPW2GI4XZ7T2FJN6GHFUO5XM7G3N67DPRTCK7WJ46
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (5.8s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CCAWY6VN5YS2PWUEFQAH4ABQ3PX2BIQN7BJHO7OK6QW6CFHVMLBEXRUY was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.3s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (2.3s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.11; nvidia/nemotron-3.5-super-vl:free answered for 10 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (8.3s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 34 of 34 billed, tx
             67bc603c870cd06f9566f24fea7d49c83e5471d4626deb040899e82da315f88e
PASS L05 Closing a closed channel is not an error (0.5s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CCAWY6VN5YS2PWUEFQAH4ABQ3PX2BIQN7BJHO7OK6QW6CFHVMLBEXRUY is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (15.6s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (15.4s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (32.2s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 29 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.6s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (5.6s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units,
             with an explanation
PASS L11 An unknown model gives 404 with JSON (0.1s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (2.3s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1032 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (8.3s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.7 s after the drop, at 16 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (10.6s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1048 units, paid 1048 on-chain, 0.9998952 XLM refunded,
             https://stellar.expert/explorer/testnet/tx/8dadd264507bdc7240f9ee76d15e1a717bf3ca99528b13320d117bbf1b21f46a
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no
             trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.9s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.11"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (76.8s)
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
Funder:  GAEDCQHJSLNQM7UWLAEZ7FFMZPGJTQHQFUSL3GZHYZO5IA3I5CKGI3NP
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CDIUBSU4N6HFKIU4HVKGPZ6AO3VCJCKFRPUAJ7H5F7I2UXFRZFFHIPFH
Opened:  https://stellar.expert/explorer/testnet/tx/41d91d56a446576277c4c8fce6c89a01d201fd9ae8771cebfabd5308e992f796

PASS  cost limit too low is refused (1.2s): nothing signed, nothing billed
PASS  single call with verified receipt (4.7s): cost 40 units
PASS  long answer with mid-stream payments (21.8s): 4261 characters, 42 checkpoints
PASS  cost limit stops an answer and explains why (20.5s): cost 93 of 95 units; options: raise_limit,
      continue, use_cheaper_model
PASS  5 parallel calls, one signer (5.3s): 5 of 5 answered
PASS  5 parallel calls, separate signers (5.3s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (21.2s): finished with stop, cost 237 units
PASS  top-up raises the deposit of an open channel (10.4s): 0.25 XLM,
      https://stellar.expert/explorer/testnet/tx/3f5f1cdd6b20251f4bdd5d02c7ed217dff91dfbaa7d5cc377ad7b6c7f13e70a7
PASS  ledger matches receipts (0.4s): 1217 units billed
PASS  close pays exactly what was billed (19.0s): paid 1217 units, refunded 0.2498783 XLM,
      https://stellar.expert/explorer/testnet/tx/1b4a8f831f5ae6be0c7feddc5c374ca762b83844855eb6d459cfe39f97de0845

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Owner:   GDI44IEETEKBFXN5MXLNMG3AJMVTSV5MVMHFY322IRPJ3DJC6ATQO7V6
Amount:  0.15 XLM
Wallet:  CB4B2X7B5VAMNYVVON5UJACBCQ2BCQMWRMQCGYALUIBKMYO6IVPL3AFH
Created: https://stellar.expert/explorer/testnet/tx/e80d75011df33a1b9e234d1751977e4d896a9da68565046e94f88143051067f0

PASS  owner funds the wallet (4.8s): 0.15 XLM,
      https://stellar.expert/explorer/testnet/tx/7a99b3739a4a3cf0e601d6e6b83e0ed7b9399e108cf9218160ea936149848104
PASS  agent cannot break the wallet's rules (0.5s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (19.5s): paid 35 units,
      https://stellar.expert/explorer/testnet/tx/a81a45aa35d4855e684db462d8200343fbdc144fada73d43b6a8f369076f0d29
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned,
      https://stellar.expert/explorer/testnet/tx/129440b3676bc264ba45f76566f4f27fd5247597aa03e93b604873a4b2d66716
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (8.0s): WalletPaused
PASS  owner takes the remaining funds back (6.4s): 0.1499965 XLM returned,
      https://stellar.expert/explorer/testnet/tx/ea692ca442e91480b364aa5a1fc716ed30432344703afead3fc5dba599f86157

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: https://testnet-api.inferenx.incepture.dev
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GDRWH6OZ2YSASDGHQTM5E2ZWRIWKMTE6W4TMPB2AYPD7I26YFY2VYLEF via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CBPWFPUWWXSID4LCQZ24GZ62M55E2QMOXRKQL2ZL7S6F5XGODPMJXVQG
  Open Tx: https://stellar.expert/explorer/testnet/tx/a548a8b56e1a82047a17f09eea0cda28cecc7f0f8f56f392ec15ab2b8d1ad89e
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_ec2fbff41f944a1e verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision candidate nvidia/nemotron-3.5-super-vl:free unavailable (Upstream stream error: Upstream provider is
  temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...
  Vision reply (google/gemma-4-26b-a4b-it:free): A pale green circle sits against a blue, purple, and pink
  gradient background featuring a white grid pattern.

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/7a5bc174f82b88b7bdf846c767e8ebd934a7609a0e1b0824bf43a05e55d9d5c3
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/9f55e6c5fb52ac18db2bb77681ac16fb0a783be56d4d0a47d5650f69df6beb83

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GDEAY27FLVJ7RSXXIUTWOIDYDS3UG52Z7XN7BUSIAAAWIXPERFFJMCVH

PASS P01 An x402 server is paid on chain and hands over its content (10.1s)
       now:  settled by x402.org: 0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/1ff0ff3acee72323549412bea39a3b84b54c57f94e713bc9d5946ad2bbe8c75c
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.6s)
       now:  0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/7a2003c66e4907e8329c77f559e069bd4e62fbcd057ee57d7cba8a512184b3c6
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (17.9s)
       now:  paid 11 units, closed in
             https://stellar.expert/explorer/testnet/tx/63f589696385f12656c755af4da69f665421710cd995d05d5db27826368c1f25

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCV2V3IOUFQMV2QOE2SNLSVNRHRN2VSJTGRQKG5C6U4PTB3CAMCSOVST

PASS Y01 A plain request is paid for with an agent token (8.6s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (16.0s)
       now:  121 words in 46 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (3.0s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.1s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a
             short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again
             with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the
             prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type':
             'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (6.0s)
       now:  billed 300 units, paid 300,
             https://stellar.expert/explorer/testnet/tx/11ca51e03fcf709ea33efe2e20168f72f13dd28f4c6df11c03dfa537fe7e9da4

6 of 6 checks passed.
```

</details>
