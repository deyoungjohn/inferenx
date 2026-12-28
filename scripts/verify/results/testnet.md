# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `15258cb`, 2026-12-27T21:50:52.291Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 15m 01s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 156 of 156 | 1m 27s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 20 of 20 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2s | Pass |
| [`bugs`](#bugs) | Every bug we fixed, repeated with injected faults | 41 of 41 | 44s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 38 of 38 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 30s | Pass |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 2m 44s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 30s | Pass |
| [`bugs-live`](#bugs-live) | Every bug that needs a real gateway and real contracts | 17 of 17 | 3m 00s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 2m 00s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 24s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 20s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 30s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 41s | Pass |

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/receipt.test.ts (3 tests) 32ms
 ✓ test/schemas.test.ts (4 tests) 29ms
 ✓ test/agent-token.test.ts (2 tests) 30ms
 ✓ test/commitment.test.ts (2 tests) 7ms
 ✓ test/pricing.test.ts (5 tests) 3ms
 ✓ test/assets.test.ts (4 tests) 4ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  22:35:51
   Duration  2.23s (transform 185ms, setup 0ms, collect 1.20s, tests 104ms, environment 1ms, prepare 309ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/regressions.test.ts (23 tests) 66647ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5917ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  8454ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5989ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  9350ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5894ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7193ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5971ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  8559ms
   ✓ ten separate signers on an expensive model stay within their default caps  5784ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1198ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2307ms
 ✓ test/sdk-client.test.ts (4 tests) 172ms
 ✓ test/integrations.test.ts (2 tests) 150ms
 ✓ test/checkout-and-wallet.test.ts (16 tests) 75ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  22:35:54
   Duration  69.47s (transform 465ms, setup 0ms, collect 1.81s, tests 67.04s, environment 0ms, prepare 195ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 184ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  22:37:04
   Duration  1.13s (transform 334ms, setup 0ms, collect 765ms, tests 184ms, environment 0ms, prepare 65ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/cost-limit.test.ts (12 tests) 305ms
 ✓ test/proxy.test.ts (3 tests) 145ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 141ms
 ✓ test/cli.test.ts (3 tests) 104ms
 ✓ test/output.test.ts (10 tests) 31ms
 ✓ test/agent-token-cli.test.ts (1 test) 26ms

 Test Files  6 passed (6)
      Tests  35 passed (35)
   Start at  22:37:06
   Duration  4.25s (transform 471ms, setup 0ms, collect 2.59s, tests 752ms, environment 1ms, prepare 269ms)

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

 ✓ test/payouts.test.ts (20 tests) 429ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 403ms
 ✓ test/sse-meter.test.ts (3 tests) 200ms
 ✓ test/sponsor-open.test.ts (4 tests) 76ms
 ✓ test/images.test.ts (5 tests) 70ms
 ✓ test/discovery.test.ts (3 tests) 40ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 32ms
 ✓ test/store.test.ts (2 tests) 24ms
 ✓ test/config.test.ts (4 tests) 22ms
 ✓ test/models.test.ts (3 tests) 4ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  22:37:11
   Duration  6.46s (transform 404ms, setup 0ms, collect 3.68s, tests 1.30s, environment 1ms, prepare 469ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
....................
----------------------------------------------------------------------
Ran 20 tests in 1.839s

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
PASS test med2 set agent and 2step owner transfer
PASS test high4 per token budget isolation
PASS test mpp factory open tracks channel and allows topup and dispute exit
PASS test x402 transfer enforces merchant and daily budget

agent-wallet-factory
PASS test factory creates isolated agent wallets and updates wasm

11 of 11 checks passed.
```

</details>

## bugs

<details><summary>Every bug we fixed, repeated with injected faults</summary>

```text
=== Inferenx bug verification ===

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
PASS G13 An RPC outage gives a retryable 503, and the SDK retries (1.1s)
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
       now:  reports 0.1.11, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS S01 Five calls at once on one channel all finish (25.9s)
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
       now:  [empty answer] nvidia/nemotron-3.5-super-vl:free returned no visible text (finish reason: stop). It may have used all its tokens on reasoning: raise --max-tokens or choose another model.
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

41 of 41 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/commitment-verification.test.ts (5 tests) 1931ms
   ✓ commitment verification > does not cache an RPC failure  907ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  923ms
 ✓ test/security.test.ts (12 tests) 189ms
 ✓ test/security-round4.test.ts (4 tests) 114ms
 ✓ test/channel-guard.test.ts (3 tests) 56ms
 ✓ test/rpc-proxy.test.ts (5 tests) 55ms
 ✓ test/rate-limit.test.ts (3 tests) 54ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 45ms

 Test Files  7 passed (7)
      Tests  38 passed (38)
   Start at  22:38:06
   Duration  6.27s (transform 390ms, setup 0ms, collect 2.74s, tests 2.44s, environment 1ms, prepare 347ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCIABFY5NQQKKEPU6YZD5SIGRUH2B5XSVMAWAVO56XJACANNRG5XNC54

PASS T01 A stranger cannot spend from someone else's channel (8.0s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED; signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.3s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (2.0s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more than the deposit: 402 EXCEEDS_DEPOSIT; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.9s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401 UNAUTHORIZED; close with another key: 401 UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (1.6s)
       now:  a token contract: 502 RPC_UNAVAILABLE; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not an address: 400 INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.4s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST; send it through our paid RPC: 403 RPC_TX_NOT_ALLOWED; call another RPC method: 403 RPC_METHOD_NOT_ALLOWED
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.5s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST; negative token limit: 400 INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400 INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.3s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND; a paid model on Testnet: 403 TESTNET_FREE_MODELS_ONLY
PASS T09 Public pages and errors reveal no secret (0.7s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.8s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (after 3 request)
PASS T12 After all attacks, the owner pays only for real answers (7.7s)
       now:  billed 6 units, paid 6, the rest was refunded, https://stellar.expert/explorer/testnet/tx/4f922a4cddafe1a28ace813dcc15be16f78102ce24aa48dd787843cada7f52c7

12 of 12 checks passed.
```

</details>

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   https://testnet-api.inferenx.incepture.dev
  Account   GCGRJB3E4V7RDGKW2ZSWPQ6NTINX24JUE3VN7DVMZT5NMP5PQMVGD3V6
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/b3e25b028b5241fda28716a76e59f42b04c244d1eebc4ef050a6170deab153f3
  Proxy     http://127.0.0.1:38543/v1
    paid 0.0000061 XLM · 513+45 tokens · receipt verified
  › list_files
    paid 0.0000076 XLM · 557+97 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000545 XLM · 1875+1782 tokens · receipt verified
  ┃ I can see several bugs in `billing.mjs`:
  ┃
  ┃ 1. **`tieredCost`**: doesn't subtract `previous`, so lower-tier units get re-charged at higher-tier rates (and can go negative).
  ┃ 2. **`applyDiscount`**: uses `Math.floor` instead of rounding to nearest cent, and doesn't guard against negatives.
  ┃ 3. **`dueDate`**: just adds days to the day-of-month without rolling over months/years.
  ┃ 4. **`invoice`**: doesn't
  › write_file billing.mjs (35 lines)
    paid 0.0000243 XLM · 2369+28 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000227 XLM · 2105+77 tokens · receipt verified
  ┃ - tieredCost charged full tier ranges instead of only the units within each tier
  ┃ - applyDiscount truncated instead of rounding to the nearest cent
  ┃ - applyDiscount allowed negative totals
  ┃ - dueDate ignored month and year rollover
  ┃ - invoice did not apply default discountPercent and termDays
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0001152 XLM, 0.9998848 XLM refunded
    https://stellar.expert/explorer/testnet/tx/2f1e3d022d98103cfb2c6ce19499d1e72621acb6bb161907dd404a7770b5dfdd

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/6a111a404159f190e95ed534fbf7d80c0ed839bbba3102ccb215df21a909bf64
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/64c7c80f8ca5dd62747d57a3dea65cd1d14df6274c6d68f7a15fe440f06947fe
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up, close_channel
    paid 0.0000068 XLM · 277+196 tokens · receipt verified
  › ledger
    ledger 66223221, closed 2026-12-27T21:39:45Z, 119 transactions
    paid 0.0000116 XLM · 319+417 tokens · receipt verified
  › fees
    p50 100 stroops, p95 172918 stroops, minimum 100 stroops
    paid 0.0000084 XLM · 353+237 tokens · receipt verified
  › xlm_price
    best bid 0.1140150 USDC per XLM
    paid 0.0000218 XLM · 376+900 tokens · receipt verified
    The reply was not valid JSON. Asking again.
    paid 0.0000181 XLM · 396+705 tokens · receipt verified
    The reply was not valid JSON. Asking again.
    paid 0.0000153 XLM · 416+553 tokens · receipt verified
    The reply was not valid JSON. Asking again.
    paid 0.0000135 XLM · 436+451 tokens · receipt verified
  › calculate 100000 * 100 / 10000000
    1
    paid 0.0000495 XLM · 464+2240 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payment Briefing: 100,000 Payouts
  ┃
  ┃ Data source: Stellar ledger 66223221 (closed 2026-12-27T21:39:45Z).
  ┃
  ┃ The typical (p50) fee is 100 stroops per payment. For 100,000 payments, total fees are 10,000,000 stroops, or 1.0000 XLM.
  ┃
  ┃ XLM price: 0.1140150 USDC per XLM. Total fees in USDC: 0.1140 USDC.
  ┃
  ┃ Recommendation: Hold at least 1 XLM to cover transaction fees, plus additional XLM for account reserves and a buffer for fee variability (p95 fees can reach 172,918 stroops). A prudent starting balance is 2 XLM or more, topped up as payments are sent.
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
  ✓ The contract paid exactly what the receipts say 0.001145 XLM for 9 answers
    https://stellar.expert/explorer/testnet/tx/950022072e3c57cc1f6e29081d0a23021a4c4c28ad9933d882fe6d916cc339dc
  ✓ The owner took the unspent money back 2.498855 XLM
    https://stellar.expert/explorer/testnet/tx/7d2a2e9d58d0c7c44d37843894676575dd4bc987479bac2a1c7be7dddfd61149

Result
  12 steps proven in 2m 43s. 14 paid answers for 0.0012602 XLM.
  Files     agent-output/testnet
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet GDS4DRXKHSGDGMNLVSE467MJE7IVGI2AYIKTCKH34BXGMBLFKXUDNORD via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   https://testnet-api.inferenx.incepture.dev
RPC:       https://soroban-testnet.stellar.org
Funder:    GDS4DRXKHSGDGMNLVSE467MJE7IVGI2AYIKTCKH34BXGMBLFKXUDNORD
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  https://testnet-api.inferenx.incepture.dev/v1/rpc (enabled)
Factory:   CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GCCE34MZTI467IRJDNEFUNUARO6GCD4OZ4HFOCO5RVMPBDY33NLWV7QH

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CAA5TVZSKDVPJI37VQUJV7KTRH7WQA7ZVWH34VUZR2L6375BNZ6FC75D
   Contract:   https://stellar.expert/explorer/testnet/contract/CAA5TVZSKDVPJI37VQUJV7KTRH7WQA7ZVWH34VUZR2L6375BNZ6FC75D
   Open Tx:    https://stellar.expert/explorer/testnet/tx/cea25774739fb57a489be7107fc346124c6200677363dbf8872e01b6fbfd3b92

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number and the typical (p50) fee in stroops.
   paid 0.0000028 XLM · 95+90 tokens · 1 mid-stream payments · receipt verified
   › latest_ledger ledger 66223243 with 126 transactions
   paid 0.0000053 XLM · 116+204 tokens · 3 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 29% full
   paid 0.0000069 XLM · 139+275 tokens · 3 mid-stream payments · receipt verified

--- Model Response ---
Stellar is not busy right now — ledgers are only 29% full. The latest ledger is 66223243, and the typical p50 fee is 100 stroops.
----------------------
   Total:       3 answers, 0.000015 XLM, 11s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"149","balanceUnits":"10000000","tokensMetered":919}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/d606db8b95efe63a6be9310f0dc622df3f00413878b466cea88a3ff98ad814e8

=== Live TESTNET E2E Complete ===
```

</details>

## bugs-live

<details><summary>Every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx bug verification (testnet) ===

Live checks on testnet
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GD5QZWAMZXWVDTRLHJ6HC5QYFW3DWKFGDVAARMPAJHUFFM6IAIRVUQTC
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (5.7s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CALLZWRDHQFYCW3FQYUAOHNGDMCIL6UJSSYPWL2RH4H4QBWBNW2BW2YB was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.2s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (2.8s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.11; nvidia/nemotron-3.5-super-vl:free answered for 11 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (8.7s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 31 of 31 billed, tx faae2737a61b27e12fb0ad6e171fcf3e44c17b0761ab1992250f85bc79902143
PASS L05 Closing a closed channel is not an error (0.5s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CALLZWRDHQFYCW3FQYUAOHNGDMCIL6UJSSYPWL2RH4H4QBWBNW2BW2YB is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (11.6s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (16.9s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (25.7s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 28 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.5s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (7.0s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units, with an explanation
PASS L11 An unknown model gives 404 with JSON (0.1s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (2.5s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1025 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (8.3s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.5 s after the drop, at 17 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (7.3s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1042 units, paid 1042 on-chain, 0.9998958 XLM refunded, https://stellar.expert/explorer/testnet/tx/b665ba51684b98c6324373cab585df053b09555066e5fdc00838d352ae60cb97
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.8s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.11"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (70.9s)
       was:  the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time
       now:  signed 9000000 units, billed 9, settle waits for a larger amount, claimed 14; the rest was refunded and the channel is CLOSED

17 of 17 checks passed.
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GB2IVBU6ZRYKTDEYFTA4ZJSEOOHIKDAOVZ24P4WKYQN6ZHV6X55VL5G5
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CBY2UXCZQTYKJFGIN5VB7JJVLKMQLOU2OWPM2XXTOJ7MW7PJPMJQGCBL
Opened:  https://stellar.expert/explorer/testnet/tx/debc2eb11a62770ff33d00ae40b4dd74189cf40aa4222e3cf52186844f208426

PASS  cost limit too low is refused (1.0s): nothing signed, nothing billed
PASS  single call with verified receipt (6.8s): cost 42 units
PASS  long answer with mid-stream payments (24.2s): 4251 characters, 42 checkpoints
PASS  cost limit stops an answer and explains why (10.4s): cost 98 of 100 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (22.5s): 5 of 5 answered
PASS  5 parallel calls, separate signers (18.8s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (18.4s): finished with stop, cost 234 units
PASS  top-up raises the deposit of an open channel (3.8s): 0.25 XLM, https://stellar.expert/explorer/testnet/tx/b43bd5e7a4e30161835287784e2acb80757aee3274344d253cb31c0f1abcbd3e
PASS  ledger matches receipts (0.5s): 1238 units billed
PASS  close pays exactly what was billed (4.1s): paid 1238 units, refunded 0.2498762 XLM, https://stellar.expert/explorer/testnet/tx/13c91d183cb3b828b804d7c6ea5a925437f9a6cf9662413b78695165e3406818

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Owner:   GCP4G2LBKEOJSJOIOLQ57I4PNN6QGW52F4N53352ZCKT4LHHIOPYC27Q
Amount:  0.15 XLM
Wallet:  CDXPHPMFAHHMRPBNWY63FTZQL5GUB4V773TFKUXV3SJ6BR7LTPMKWCLB
Created: https://stellar.expert/explorer/testnet/tx/3c88cd8843da11079c1d535eb6c7abf6a9ad73af614196ddabdebfff8d9b5e4b

PASS  owner funds the wallet (4.8s): 0.15 XLM, https://stellar.expert/explorer/testnet/tx/efd1ec3e9f15b9cbabc07d92df728c4e7f9c31b37e38aecd33b6d8e83a4eaa2c
PASS  agent cannot break the wallet's rules (0.5s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (14.1s): paid 38 units, https://stellar.expert/explorer/testnet/tx/67ed87ea57ff17e87731f78056a00e81d4b424c156e113fbec3c6147a6a7fa66
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned, https://stellar.expert/explorer/testnet/tx/18d699c9d176d69d58bc351ab8d8706ab0840f10dceec0a0b742f748361fd2f0
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (8.0s): WalletPaused
PASS  owner takes the remaining funds back (1.8s): 0.1499962 XLM returned, https://stellar.expert/explorer/testnet/tx/414e941242408b8e8f6eee7df3a3a79ff19a37c3197b8f00e40e8cfd03c0d47d

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: https://testnet-api.inferenx.incepture.dev
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GAEQKQCPYVQYFIANGG72BQXYKDMUFPDVS46I33ZEM45BORCTPYQCAEMH via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CBIAYLE2DLCJ2LKUVNXD734BCGZWVWZ5S5TBCTOHBCR5L67NKSO7LAYH
  Open Tx: https://stellar.expert/explorer/testnet/tx/4d5033b115fa3ade5a71baca129198ca7e2bbc8df66a124c0671972f7b138028
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_eaaa353e17834d12 verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision candidate nvidia/nemotron-3.5-super-vl:free unavailable (Upstream stream error: Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...
  Vision reply (google/gemma-4-26b-a4b-it:free): A pale yellow circle sits atop a purple and blue gradient background divided by a white grid of squares.

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/a56a1da3d9cd63223985ee0b42f2b5ceff4f387e2d80c1406f284b2f26796452
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  [wait 9/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/0f68ee9cda06b45308e4ceb687939205afc07426c5404ee144aec3768b37f4ea

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBMIXHOAVGYQ6E4A6CDQGZQXLUOY3WEY35C6GOM32FF4WJ4YMHG7MPW4

PASS P01 An x402 server is paid on chain and hands over its content (4.6s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/testnet/tx/8a0b1c954a280f64862df7479ada91b12927a53cb9f1e7ccd7127e2192ae8dee
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.7s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/testnet/tx/9f445307c8fe6c5f4906687fd1185a02ecc7e95c87ef435107879f47dd6edcbc
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (13.4s)
       now:  paid 9 units, closed in https://stellar.expert/explorer/testnet/tx/83a50ec17f664b3f2b2370b2d3fd2d65392aeccb34314a57cb6969b28f13ff21

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCAR4G3TUI6X2ARVOSMGSWJFGTHT4ERCULYXRN2TQ6JP5CYYDWUH45UI

PASS Y01 A plain request is paid for with an agent token (8.6s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (14.5s)
       now:  120 words in 43 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (3.3s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.4s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type': 'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (7.8s)
       now:  billed 289 units, paid 289, https://stellar.expert/explorer/testnet/tx/ebcabfd7506849be2f4254ede622079660ca31a8d386ecce7e1aab3fc7bfdfd5

6 of 6 checks passed.
```

</details>
