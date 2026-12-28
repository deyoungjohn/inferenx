# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `9251372`, 2026-12-28T10:25:32.114Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 28m 29s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 158 of 158 | 1m 23s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 21 of 21 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 3m 23s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 43 of 43 | 48s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 38 of 38 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 25s | Pass |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 3m 42s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 27s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 3m 06s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 2m 29s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 30s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 15s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 25s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 8m 45s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 39s | Pass |

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/assets.test.ts (4 tests) 3ms
 ✓ test/schemas.test.ts (4 tests) 30ms
 ✓ test/pricing.test.ts (5 tests) 3ms
 ✓ test/agent-token.test.ts (2 tests) 33ms
 ✓ test/receipt.test.ts (3 tests) 34ms
 ✓ test/commitment.test.ts (2 tests) 5ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  10:56:59
   Duration  2.39s (transform 164ms, setup 0ms, collect 1.32s, tests 108ms, environment 1ms, prepare 328ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/checkout-and-wallet.test.ts (16 tests) 74ms
 ✓ test/regressions.test.ts (23 tests) 62417ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5910ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  6849ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5938ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  7129ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5932ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  8509ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5834ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  6303ms
   ✓ ten separate signers on an expensive model stay within their default caps  6446ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1032ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2504ms
 ✓ test/sdk-client.test.ts (4 tests) 190ms
 ✓ test/integrations.test.ts (2 tests) 193ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  10:57:02
   Duration  65.47s (transform 441ms, setup 0ms, collect 1.97s, tests 62.88s, environment 1ms, prepare 190ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 185ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  10:58:08
   Duration  1.20s (transform 334ms, setup 0ms, collect 819ms, tests 185ms, environment 0ms, prepare 65ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/plugin-and-agent.test.ts (6 tests) 161ms
 ✓ test/cost-limit.test.ts (12 tests) 348ms
 ✓ test/proxy.test.ts (3 tests) 145ms
 ✓ test/output.test.ts (12 tests) 38ms
 ✓ test/cli.test.ts (3 tests) 103ms
 ✓ test/agent-token-cli.test.ts (1 test) 30ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  10:58:10
   Duration  4.40s (transform 455ms, setup 0ms, collect 2.63s, tests 826ms, environment 1ms, prepare 278ms)

 RUN  v3.2.7 ./packages/gateway

 ✓ test/sse-meter.test.ts (3 tests) 196ms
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

 ✓ test/payouts.test.ts (20 tests) 423ms
 ✓ test/sponsor-open.test.ts (4 tests) 83ms
 ✓ test/images.test.ts (5 tests) 79ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 411ms
 ✓ test/discovery.test.ts (3 tests) 41ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 34ms
 ✓ test/models.test.ts (3 tests) 4ms
 ✓ test/store.test.ts (2 tests) 30ms
 ✓ test/config.test.ts (4 tests) 23ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  10:58:15
   Duration  6.38s (transform 417ms, setup 0ms, collect 3.56s, tests 1.32s, environment 1ms, prepare 437ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
.....................
----------------------------------------------------------------------
Ran 21 tests in 1.944s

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
       now:  left after 0.15 s: stream billed 250 units of about 1,240; plain request billed 250 units of
             about 1,240
PASS G08 Budget held by a crashed request is released, so the channel can close (0.0s)
       was:  a gateway crash during a request left the budget reserved forever and closing was refused
       now:  closed 20 minutes after the crash; an active request keeps renewing its hold
PASS G09 A shutdown bills what was written and frees the rest (0.3s)
       was:  a deploy during an answer lost the bill and left the budget reserved
       now:  interrupted answer billed 386 units with a receipt; new requests get 503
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
       now:  reports 0.1.12, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS S01 Five calls at once on one channel all finish (25.7s)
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
PASS A01 The PR review action finds the diff after the base branch moved on (0.6s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model

43 of 43 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/security.test.ts (12 tests) 191ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 52ms
 ✓ test/security-round4.test.ts (4 tests) 128ms
 ✓ test/rpc-proxy.test.ts (5 tests) 54ms
 ✓ test/channel-guard.test.ts (3 tests) 62ms
 ✓ test/commitment-verification.test.ts (5 tests) 1931ms
   ✓ commitment verification > does not cache an RPC failure  906ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  920ms
 ✓ test/rate-limit.test.ts (3 tests) 43ms

 Test Files  7 passed (7)
      Tests  38 passed (38)
   Start at  11:02:35
   Duration  6.62s (transform 419ms, setup 0ms, collect 3.10s, tests 2.46s, environment 1ms, prepare 314ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: http://127.0.0.1:44601
Funder:  GATGCAQVCDFDRETCKHAPHN5EFYI4YT3ZHMAJCBBZLL2S4KPQ7VZNC474

PASS T01 A stranger cannot spend from someone else's channel (6.4s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED;
             signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.5s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (0.7s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more
             than the deposit: 402 EXCEEDS_DEPOSIT; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.5s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401
             UNAUTHORIZED; close with another key: 401 UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (1.1s)
       now:  a token contract: 502 RPC_UNAVAILABLE; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not
             an address: 400 INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.2s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.5s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST;
             negative token limit: 400 INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400
             INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.3s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND; a paid model on
             Testnet: 403 TESTNET_FREE_MODELS_ONLY
PASS T09 Public pages and errors reveal no secret (0.7s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.3s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a
             secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory
             CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked
             for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (7.0s)
       now:  billed 6 units, paid 6, the rest was refunded,
             https://stellar.expert/explorer/testnet/tx/ec7ebd9aff33e2163e296094115665a15da70a501f3feb604810e0206e79d36d

12 of 12 checks passed.
```

</details>

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   http://127.0.0.1:44601
  Account   GB73CV6TBVS27WJNVZJ2Z4Y7REFAXLUCV4YFTRYDYFWARAFMPD5YLNUK
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/6e82011a999375e7aeb94cd5df07aff93d3191e7607a85167dfcf137dab4ad92
  Proxy     http://127.0.0.1:42025/v1
    paid 0.0000059 XLM · 513+35 tokens · receipt verified
  › list_files
    paid 0.0000076 XLM · 557+100 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000494 XLM · 1875+1526 tokens · receipt verified
  ┃ I've read all three files. Let me identify the bugs in `billing.mjs`:
  ┃
  ┃ 1. **`tieredCost`**: Charges `Math.min(units, end) * centsPerUnit` without subtracting `previous`, so
  ┃ units get re-charged across tiers (e.g. 250 units → 1250 instead of 950).
  ┃ 2. **`applyDiscount`**: Uses `Math.floor` instead of rounding to nearest cent (995@15% → 845 instead of
  ┃ 846), and doesn't clamp to 0.
  ┃ 3. **`dueDate`**: J
  › write_file billing.mjs (34 lines)
    paid 0.0000252 XLM · 2456+28 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.000024 XLM · 2192+100 tokens · receipt verified
  ┃ 1. tieredCost charged full tier ranges instead of units within each tier, double-counting lower units.
  ┃ 2. applyDiscount used floor instead of rounding to nearest cent and didn't clamp to zero.
  ┃ 3. dueDate added days to the day-of-month field without rolling over months or years.
  ┃ 4. invoice didn't default missing discountPercent to 0 or termDays to 30.
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0001121 XLM, 0.9998879 XLM refunded
    https://stellar.expert/explorer/testnet/tx/c3bd9a55ae0a86ed307462cacb4e6578123b72a6c9139ec55850684d94310c72

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/0959b5aa299241a011117c932b951159960c68b6eefa5e02c41f516d977adb07
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/c4c1004829c4179bfa9032822ea8a784a6728cd3865344b4e2d3fff038f9e986
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up,
    close_channel
    paid 0.0000114 XLM · 277+428 tokens · receipt verified
  › ledger
    ledger 66232158, closed 2026-12-28T10:04:34Z, 195 transactions
    paid 0.0000094 XLM · 319+308 tokens · receipt verified
  › fees
    p50 3472 stroops, p95 3522 stroops, minimum 100 stroops
    paid 0.0000075 XLM · 352+191 tokens · receipt verified
  › xlm_price
    best bid 0.1104550 USDC per XLM
    paid 0.0000505 XLM · 375+2332 tokens · receipt verified
  › calculate 100000 * 3472 / 10000000
    34.72
    paid 0.0000132 XLM · 408+454 tokens · receipt verified
  › calculate 34.72 * 0.1104550
    3.8349976
    paid 0.0000497 XLM · 439+2262 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payment Briefing: 100,000 Payouts
  ┃
  ┃ Data from ledger 66232158 (closed 2026-12-28T10:04:34Z, 195 transactions observed).
  ┃
  ┃ - Typical fee per payment (p50): 3,472 stroops
  ┃ - High-end fee (p95): 3,522 stroops
  ┃ - XLM price: 0.1104550 USDC per XLM
  ┃ - Total fees for 100,000 payments: 34.7200 XLM
  ┃ - Total fees in USDC: 3.8350 USDC
  ┃
  ┃ Fees are denominated in stroops (1 XLM = 10,000,000 stroops). Recommendation: Hold at least 40 XLM to
  ┃ cover the estimated 34.72 XLM in transaction fees with a ~15% buffer, plus enough to satisfy account
  ┃ reserve requirements for the sending account and any newly funded recipient accounts.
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
  ✓ The contract paid exactly what the receipts say 0.0011417 XLM for 7 answers
    https://stellar.expert/explorer/testnet/tx/8a22afb2d02857e9dedd6de8ef1df73de6af6b3abe5b81f665a59e09650af41b
  ✓ The owner took the unspent money back 2.4988583 XLM
    https://stellar.expert/explorer/testnet/tx/db37ae665b5df00d92af4e0ae0ebf4583cbe2668a868b84072c9c6cbf7108d5c

Result
  12 steps proven in 3m 41s. 12 paid answers for 0.0012538 XLM.
  Files     agent-output/testnet
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet
GBKHJ2BRQVRERJMJVXCRVAZ2AHUWEDKRXWEBXW7S65AWLN5RGP43L5CR via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   http://127.0.0.1:44601
RPC:       https://soroban-testnet.stellar.org
Funder:    GBKHJ2BRQVRERJMJVXCRVAZ2AHUWEDKRXWEBXW7S65AWLN5RGP43L5CR
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Factory:   CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GBMMUEBVSEZ5K42AX74GMAJPNOR73PAFL5MTBWLW3VLBVQN4CPDHIBD6

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CCRYVWA3CI45EO3QE77AD2KXA6PZO7LTOJVK6QQ4WW3HUAEFGHOGLJQA
   Contract:   https://stellar.expert/explorer/testnet/contract/CCRYVWA3CI45EO3QE77AD2KXA6PZO7LTOJVK6QQ4WW3HUAEFGHOGLJQA
   Open Tx:    https://stellar.expert/explorer/testnet/tx/9834a601453bf667bbf16458e0a781f00a75985319c6c5f02fbf62c50f7d1811

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number
                and the typical (p50) fee in stroops.
   paid 0.0000036 XLM · 95+126 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66232187 with 220 transactions
   paid 0.0000041 XLM · 116+145 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 53% full
   paid 0.0000109 XLM · 139+475 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
No, Stellar is not busy right now: ledgers are about 53% full and the typical p50 fee is just 100 stroops. The
latest ledger is 66232187.
----------------------
   Total:       3 answers, 0.0000186 XLM, 16s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"105","balanceUnits":"10000000","tokensMetered":1096}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via
   cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/c8bad6a05b8e79de1c8dcc9f7ce0c264c9c516b31e71d3743af79485a4173941

=== Live TESTNET E2E Complete ===
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: http://127.0.0.1:44601
Funder:  GBFEXJ54IXN6PIBUEIMLXC2BCJUYGSMWBCFQMIYVX7HZ43Y4O7ACPVBM
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (3.6s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CCKKXL3TDGAJSEINS3S7AINTFMELIPJA6MGPGGEWRW6QTDIZVKHRXDBD was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (6.5s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (1.4s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.12; nvidia/nemotron-3.5-super-vl:free answered for 9 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (6.6s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 34 of 34 billed, tx
             0e2e7dbafababd771187cc99b798f317af5caa470fe454d2291bc1d3b438e55a
PASS L05 Closing a closed channel is not an error (0.2s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CCKKXL3TDGAJSEINS3S7AINTFMELIPJA6MGPGGEWRW6QTDIZVKHRXDBD is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (9.8s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (16.5s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (31.5s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 15 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.3s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (5.1s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units,
             with an explanation
PASS L11 An unknown model gives 404 with JSON (0.0s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (1.3s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1030 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (23.6s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.2 s after the drop, at 12 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (6.0s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1042 units, paid 1042 on-chain, 0.9998958 XLM refunded,
             https://stellar.expert/explorer/testnet/tx/adbd0585ee79d311d06f02aaf3a441f2cc9cc145dc0bee829cfd121d3067b225
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no
             trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.4s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.12"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (62.7s)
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
Gateway: http://127.0.0.1:44601
Funder:  GA76S4YY7C7AUNAV5DA26IKTDA5T66XMELMFUJKCMLXQA2VSWHIJTLNP
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CC3RXCVNDJ2L7ZEA7IO4P6G5ZM52PSEKF3UBQTNWNDLCMDTTEPWLXCQ3
Opened:  https://stellar.expert/explorer/testnet/tx/2817dac776c95f1f19097d84e6b8c9e228c420fe7cacfb22eaf38b418d153d0f

PASS  cost limit too low is refused (0.2s): nothing signed, nothing billed
PASS  single call with verified receipt (8.5s): cost 41 units
PASS  long answer with mid-stream payments (65.0s): 4574 characters, 18 checkpoints
PASS  cost limit stops an answer and explains why (5.1s): cost 61 of 63 units; options: raise_limit, continue,
      use_cheaper_model
PASS  5 parallel calls, one signer (4.4s): 5 of 5 answered
PASS  5 parallel calls, separate signers (17.4s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (27.3s): finished with stop, cost 269 units
PASS  top-up raises the deposit of an open channel (6.5s): 0.25 XLM,
      https://stellar.expert/explorer/testnet/tx/5a0d5cce5c4b3752a9352218a708635c24ab7de787eda61e4635e13b5fdff382
PASS  ledger matches receipts (0.1s): 1092 units billed
PASS  close pays exactly what was billed (4.6s): paid 1092 units, refunded 0.2498908 XLM,
      https://stellar.expert/explorer/testnet/tx/0d0cc815000d64cc22356bbc6be0432f4cb2adf764ca273bc20957b36ec04ecc

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: http://127.0.0.1:44601
Owner:   GCLQ2YWOWP3X4XHY6O6K3GYOHAF464T5HBPIB4RJAVJ5YJSEEUV3AR6K
Amount:  0.15 XLM
Wallet:  CATQOBQKD6K5BGV7YA6CQN6Y4YZAPIZIB53DSADRWSE4WNMBTWHBZAA2
Created: https://stellar.expert/explorer/testnet/tx/fb4f04154b0f30fb8f4ba4a712b0eb4eb4f8faf78dc95b8baad48d79312dae0d

PASS  owner funds the wallet (4.8s): 0.15 XLM,
      https://stellar.expert/explorer/testnet/tx/50e90e6d227b1cc1358756dff7961c7a41e297f78a6b321ebd9bf713f47073da
PASS  agent cannot break the wallet's rules (0.4s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (14.2s): paid 39 units,
      https://stellar.expert/explorer/testnet/tx/b48e9b319e64fb67ac271e35893a38bc7476181a328271fded4c96a265d93f07
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned,
      https://stellar.expert/explorer/testnet/tx/22b64a30cd6af1656743acbd02d926a23e2d3507412b1c1c27951522fd7347ce
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (8.0s): WalletPaused
PASS  owner takes the remaining funds back (6.4s): 0.1499961 XLM returned,
      https://stellar.expert/explorer/testnet/tx/7d01c3ea40f660fb593eac18f9eab64ca7cd3919b16cba97626cb3e1cd4bd0b0

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: http://127.0.0.1:44601
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GDC4UBVNXBR6V7HKQZXNGEJOP5ECYV2VZP3OTYAIQ7YITVPEBO2HOBIR via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CABIKEBG7U2D5QD6WCHAQWHNRDD5G6HWUU4DIUXXW7H5QRHFWTNMS2CQ
  Open Tx: https://stellar.expert/explorer/testnet/tx/e2cb63d926d7278f5b6911e281046477d2877fd9766279c7cfdd7eeb7185bc5f
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_9d2f0039974c40c3 verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision reply (nvidia/nemotron-3.5-super-vl:free): (stream completed)

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/ff5004782190cc1637b22aef96c8c34158b31c64da3ee43e4eac43337cfbdb89
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  [wait 9/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/dd7825a6625158b035473d56a2c7f910d80e410bf7794a4fa04a71e78a710175

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: http://127.0.0.1:44601
Funder:  GDBZOE2Z6HKB7X6PIP4RWDUT2WTM2KE2CGRXZKNIS4EQQYQXBR6KKXBA

PASS P01 An x402 server is paid on chain and hands over its content (5.5s)
       now:  settled by x402.org: 0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/15f9e982d4e933fd24df6630ea3f4bf96e09174212758eeb7c8a2945a80823b3
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.5s)
       now:  0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/3e37a16f14c050c569ade60717fb5818370a1a19ef37f006f8daaeb48791617d
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (8.2s)
       now:  paid 8 units, closed in
             https://stellar.expert/explorer/testnet/tx/3436f372d2a889427733f9e0a1fb7ebc6aaac9ee1ae66cd939d84c02894779c6

5 of 5 checks passed.
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (testnet) ===
Gateway: http://127.0.0.1:44601
Funder:  GBBTVBUVNUGUVXBED7JX3QWPLMABYE2LQNY3ERBBFHOTLTYKI6R2DEKC

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (5.3s)
       now:  channel CBFYGC2RPJAVR5UKUTP4KO6GRVPXOE5PT5XX6H2VQXSLEEGB7ZHAEKYF,
             https://stellar.expert/explorer/testnet/tx/089e653013d4e4657c18c1c6155de9af7fb7bf7c6fa1cfbb70b433eca4d04c03
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (9.6s)
       now:  image of 47304 bytes; billed 10009 units, paid 10009,
             https://stellar.expert/explorer/testnet/tx/c29d3283987007bf6109de9dde7aee0cd087e3247833e8c7eaee1e4e9eff6c2f
PASS F03 `dispute --wait` takes the deposit back without the gateway (45.5s)
       now:  channel CD54UCPBIJ5YGPK7BN2JWNTMDGMM62ONCOXSZ5RSS4CZDRU3YPD3QHN6, refunded in
             https://stellar.expert/explorer/testnet/tx/f973868b57adc066b9d413b72f41c224c16d18c075d4459198411a8cf1eb3697
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (8.5s)
       now:  the other computer spent 12 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (27.5s)
       now:  wallet CC7FMW5AOOMQH4QMT6QN732POC3DKXAGLNGVDAFRSQUXHDOVEMUXNKKF: 3 of 3 attacks blocked, paused,
             2 XLM returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report
         (13.2s)
       now:  report of 210 words names the right value,
             https://stellar.expert/explorer/testnet/tx/4c7f86bb8fff74eea97bb4bdbc2a13fb250fcd016c7dd4ffb0b9b2182c8afa49
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (9.8s)
       now:  opened, answered and closed in
             https://stellar.expert/explorer/testnet/tx/ea483c812780e11a7f40b1cda05eb6f21b32665a601caa1e4b301c90dbf195a8
PASS F08 Every accepted asset pays for an answer and is settled on chain (55.6s)
       now:  XLM 10 units, USDC 11 units, EURC 12 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (19.7s)
       now:  AI SDK: 60 words, OpenAI SDK: 60 words, 262 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (10.4s)
       now:  channel CD3QUXMO4NE6NH5AO5EO2IXQDF5UJSJBDKF65BVW7C5AP3U5ABY2UDZE, 10009 units; a second channel
             was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.0s)
       now:  reply of 2642 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (0.4s)
       now:  agent card, mpp.json, llms.txt and stats all match
PASS F13 Models see images, and the answer is metered (308.5s)
       now:  google/gemma-4-31b-it:free: "Red"
PASS F14 Models hear audio, and the answer is metered (2.3s)
       now:  nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: "tone"
PASS F15 The shared channel pays exactly what all of these used (3.8s)
       now:  billed 1135 units, paid 1135,
             https://stellar.expert/explorer/testnet/tx/efa2c2e5ab753c11e01753b3f5a2ce40ef30bb7ba08c6c462d1ba7052f82d49d

15 of 15 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: http://127.0.0.1:44601
Funder:  GB5HSYD4VOTNCVUK6FE3BIPE2TKFDLZZATEAJLVG3DG2JMF6ZECEPEJA

PASS Y01 A plain request is paid for with an agent token (8.6s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (14.0s)
       now:  120 words in 42 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (8.2s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (0.4s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a
             short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again
             with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the
             prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type':
             'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (3.7s)
       now:  billed 291 units, paid 291,
             https://stellar.expert/explorer/testnet/tx/1693944f3f9ba1ad7f2e6036776420e3a0bf6ad9b4f07d084d6529192249b778

6 of 6 checks passed.
```

</details>
