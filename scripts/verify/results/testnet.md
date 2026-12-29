# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `cc1e840`, 2026-12-29T01:18:42.689Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 22m 46s.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 3m 19s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 5m 32s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 45s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 2m 26s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 28s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 2 of 3 | 1m 15s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 30s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 45s | Pass |
| [`action`](#action) | GitHub Action: a question, a pull request review and a cost limit | 4 of 4 | 40s | Pass |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 164 of 164 | 1m 22s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 22 of 22 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 1s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 68 of 68 | 54s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 3m 11s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 6s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 27s | Pass |

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   https://testnet-api.inferenx.incepture.dev
  Account   GBW4AX2AILOZRY6BO5RFPOR2OSUIIFGXZ3KD6V2OSJHSXZXVD6W3BGG6
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/085718a72dc26f54f9b1a169a0bf3e3efc728f92e6b66036822e5413a5e616fc
  Proxy     http://127.0.0.1:39183/v1
    paid 0.0000059 XLM · 513+35 tokens · receipt verified
  › list_files
    paid 0.0000076 XLM · 557+97 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000482 XLM · 1875+1470 tokens · receipt verified
  › write_file billing.mjs (39 lines)
    paid 0.000023 XLM · 2242+23 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000246 XLM · 1978+239 tokens · receipt verified
  ┃ - `tieredCost` charged every unit at every tier's price instead of only the units within each tier band.
  ┃ - `applyDiscount` truncated instead of rounding to the nearest cent and allowed negative totals.
  ┃ - `dueDate` added days to the day-of-month without rolling over into subsequent months or years.
  ┃ - `invoice` did not apply the default `discountPercent` of 0 or `termDays` of 30 when missing.
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0001093 XLM, 0.9998907 XLM refunded
    https://stellar.expert/explorer/testnet/tx/4e022bd1a03c68d19d73880d0708027e37256036afa11069006441eef6bdc755

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/cf8fa4e73dda3485d4555a54d9dc03d2e62756d655c32a65c3dc9761acf0a60a
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/7e10d9cebe7201e4fd9c32eef5519c8e49b0c9052a85ece68f0789fe34352ada
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up, close_channel
    paid 0.0000068 XLM · 277+199 tokens · receipt verified
  › ledger
    ledger 66242866, closed 2026-12-29T00:57:02Z, 194 transactions
    paid 0.0000302 XLM · 319+1350 tokens · receipt verified
  › fees
    p50 100 stroops, p95 18923 stroops, minimum 100 stroops
    paid 0.0000093 XLM · 352+285 tokens · receipt verified
  › xlm_price
    best bid 0.1110611 USDC per XLM
    paid 0.0000157 XLM · 375+592 tokens · receipt verified
  › calculate 100000 * 100
    10000000
    paid 0.0000503 XLM · 400+2311 tokens · receipt verified
  › calculate 100000*100/10000000
    1
    paid 0.0000318 XLM · 426+1374 tokens · receipt verified
  › calculate 100000 * 100 / 10000000 * 0.1110611
    0.1110611
    paid 0.0000537 XLM · 473+2442 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payment Briefing: 100,000 Payments
  ┃
  ┃ Data from ledger 66242866 (closed 2026-12-29T00:57:02Z). The p50 fee is 100 stroops per payment. For 100,000 payments, total fees are 10,000,000 stroops = 1.0000 XLM. At a best bid of 0.1110611 USDC per XLM, that equals 0.1111 USDC.
  ┃
  ┃ Recommendation: Hold at least 2 XLM — 1 XLM for the network reserve and 1 XLM for fees. To cover reserve changes, failed payments, destination accounts, and fee volatility (p95 was 18,923 stroops), hold 5 XLM.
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
  ✓ The contract paid exactly what the receipts say 0.0011978 XLM for 8 answers
    https://stellar.expert/explorer/testnet/tx/b4c1188f3dbde8b64670070c624c387aa38c209e919a07623b38556e72c1ac24
  ✓ The owner took the unspent money back 2.4988022 XLM
    https://stellar.expert/explorer/testnet/tx/38c168a5d5e899d210eb6f712f97221157bf6f4aa07460867c446468389a2b0e

Result
  12 steps proven in 3m 18s. 13 paid answers for 0.0013071 XLM.
  Files     agent-output/testnet
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBFRKR573UTCPUXMOP5WY2X4ZG3TUQHRJF7AZ6OYVVOJPXPVG2VRU6U2

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (7.9s)
       now:  channel CD55NHLMVUNBT5JFF35GO2N6JYZU2IHIXAMA7DSCDOWSUDDEWLWQPJ7J, https://stellar.expert/explorer/testnet/tx/33e593dfd4334475a5ec8f9748561cf8171d1dad8552e40faa852d8eb8df3e27
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (17.7s)
       now:  image of 47304 bytes; billed 10011 units, paid 10011, https://stellar.expert/explorer/testnet/tx/7c176b173117a28a102613333f672a452551fa37087cebe275e50cf7879de6eb
PASS F03 `dispute --wait` takes the deposit back without the gateway (46.0s)
       now:  channel CBKBMMG7WCADDJQCKPVHHXFCVV4W5S2SEXT45OSXEOYITSWTNTWWBYNV, refunded in https://stellar.expert/explorer/testnet/tx/aca791efefaa17d9dc56361a306a4a26af766709b902b3f6eb9ca9c5a1ab2a41
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (10.7s)
       now:  the other computer spent 12 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (25.1s)
       now:  wallet CCU6V5HMZT5AMNLNSBX5XDEM7DLHKLAF3E37IOE7SG2YNHKQJFGCSUMM: 3 of 3 attacks blocked, paused, 2 XLM returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report (18.3s)
       now:  report of 206 words names the right value, https://stellar.expert/explorer/testnet/tx/5e22824fcc25ff64adb4fc94fc05b8a7f29c2a8af6a481ffb063e41d3050e088
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (14.4s)
       now:  opened, answered and closed in https://stellar.expert/explorer/testnet/tx/e14728e82e704e135e0f134e8146579546a505a0b88ca5c81a12137d08638d71
PASS F08 Every accepted asset pays for an answer and is settled on chain (75.8s)
       now:  XLM 8 units, USDC 16 units, EURC 10 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (20.9s)
       now:  AI SDK: 59 words, OpenAI SDK: 63 words, 278 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (14.5s)
       now:  channel CB342KDEMDEQMLALAFGBQLC4SSUUYLJDSQPC6I42BSDLICOZCMRC7Y7G, 10011 units; a second channel was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.2s)
       now:  reply of 2503 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (0.8s)
       now:  agent card, mpp.json, llms.txt and stats all match; the contracts are paid for another 179 days
PASS F13 Models see images, and the answer is metered (51.8s)
       now:  google/gemma-4-31b-it:free: "Red"
PASS F14 Models hear audio, and the answer is metered (13.8s)
       now:  nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: "steady beep"
PASS F15 The shared channel pays exactly what all of these used (7.4s)
       now:  billed 477 units, paid 477, https://stellar.expert/explorer/testnet/tx/9ec90a1b22587db52a94f57cb7cedfc84e6f4ec727e11a3bd06e8dbe26c7277b

15 of 15 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet GAWYBBYG5JPJVIIWPELEWLUCYYDTUTBLKNRGUBDDT34NMHEOBWP74VCB via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   https://testnet-api.inferenx.incepture.dev
RPC:       https://soroban-testnet.stellar.org
Funder:    GAWYBBYG5JPJVIIWPELEWLUCYYDTUTBLKNRGUBDDT34NMHEOBWP74VCB
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  https://testnet-api.inferenx.incepture.dev/v1/rpc (enabled)
Factory:   CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GCCE34MZTI467IRJDNEFUNUARO6GCD4OZ4HFOCO5RVMPBDY33NLWV7QH

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CB5LMU7MS2INSV6RZLLVX64FHVTV75SD3YKAZRTQADFRJGVJTJE6NAV5
   Contract:   https://stellar.expert/explorer/testnet/contract/CB5LMU7MS2INSV6RZLLVX64FHVTV75SD3YKAZRTQADFRJGVJTJE6NAV5
   Open Tx:    https://stellar.expert/explorer/testnet/tx/ee30521505bc0bd245c048e194094a4e4bbcdcb983338e790325789070b88d51

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number and the typical (p50) fee in stroops.
   paid 0.0000048 XLM · 95+189 tokens · 3 mid-stream payments · receipt verified
   › latest_ledger ledger 66242961 with 158 transactions
   paid 0.0000046 XLM · 116+167 tokens · 2 mid-stream payments · receipt verified
   › fee_stats p50 fee 129 stroops, ledgers are 59% full
   paid 0.0000217 XLM · 139+1012 tokens · 14 mid-stream payments · receipt verified

--- Model Response ---
No, Stellar is not busy right now; ledger 66242961 is 59% full with 158 transactions, and the typical p50 fee is 129 stroops.
----------------------
   Total:       3 answers, 0.0000311 XLM, 29s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"305","balanceUnits":"10000000","tokensMetered":1718}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/a1a2a7c2f087f4dc85b397c9082ac78e105a857d92b488757cbfe106abd13944

=== Live TESTNET E2E Complete ===
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GC5D4VCBIPBFGRGGR6KU6SJPHLCKCH7ZMYZFB2K4SOUYZNOLO36YGAVV
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CAFJEUKJPRV5ZOOAHIEY724YGELYUSBGUXKWUNESAHMMKPFUS2RUHSNU
Opened:  https://stellar.expert/explorer/testnet/tx/3b55a2a724f73845f6f9d34b3c728eda3f700f067b92495216f87527501ab08e

PASS  cost limit too low is refused (1.4s): nothing signed, nothing billed
PASS  single call with verified receipt (4.7s): cost 40 units
PASS  long answer with mid-stream payments (38.6s): 3893 characters, 40 checkpoints
PASS  cost limit stops an answer and explains why (9.1s): cost 94 of 96 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (44.8s): 5 of 5 answered
PASS  5 parallel calls, separate signers (6.8s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (17.4s): finished with stop, cost 233 units
PASS  top-up raises the deposit of an open channel (7.1s): 0.25 XLM, https://stellar.expert/explorer/testnet/tx/004714c6614eb270e0bd9679e4d5842cd4005f08d82ba40d6b5aed47cafcdcb6
PASS  ledger matches receipts (0.6s): 1265 units billed
PASS  close pays exactly what was billed (4.6s): paid 1265 units, refunded 0.2498735 XLM, https://stellar.expert/explorer/testnet/tx/d0a1e0dc7c9afef0f5a7af4be7c6a0533129652882a6ac2536a122cbbbc29af0

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Owner:   GCLQO33XQQM2DO64BZNXNPKCLQM2XAETYYJLA6HJZXEEE6ENLVHTIR6K
Amount:  0.15 XLM
Wallet:  CAC6MOQ34RP3LEGA472TUS3VSWO2G3IMYHPNTABNLLO5KMDP5EJNDC3H
Created: https://stellar.expert/explorer/testnet/tx/41457c56264996263c8035d854e5e84de6b678462faeb55faed8a5f62f0b2319

PASS  owner funds the wallet (4.8s): 0.15 XLM, https://stellar.expert/explorer/testnet/tx/29848d961b2433c7e43bb1e523e1052570944ca7fa3be344b339bb31837d0c98
PASS  agent cannot break the wallet's rules (0.5s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (14.9s): paid 34 units, https://stellar.expert/explorer/testnet/tx/0993e14744bad7b35ae9d8842c3c92d034e2d051bd965175c9ba6b8157689719
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned, https://stellar.expert/explorer/testnet/tx/5a393e9724fd68e4474a128c014050a4d9faf5ba70d239a7a8d0b7abc19b0f50
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (7.9s): WalletPaused
PASS  owner takes the remaining funds back (6.4s): 0.1499966 XLM returned, https://stellar.expert/explorer/testnet/tx/92a36ee2111c8fa26a528f5f9e7069b8db3b110bb317d2f83587b6a02a2b0483

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: https://testnet-api.inferenx.incepture.dev
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GBIWOUDADF57EN4CFC4GDDI47VGHSMLMICRSPLV2XMQQCM7A742GAR4K via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CAXH2JKSS66KUCSU7TV2PC43YKYMRM27L66T3DNTLMDFL6DX6OESXI34
  Open Tx: https://stellar.expert/explorer/testnet/tx/72496023e5d3d227ef971188a2c467f55f862d2d04b6b3e1ae475419ae765c20
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_a68df93c1f0e46ec verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision candidate nvidia/nemotron-3.5-super-vl:free unavailable (Upstream stream error: Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...
  Vision candidate google/gemma-4-26b-a4b-it:free unavailable (Upstream stream error: Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-31b-it:free)...
  Vision candidate google/gemma-4-31b-it:free unavailable (Upstream stream error: Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  INCONCLUSIVE: every free vision model is busy. That says nothing about Inferenx.

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/fb8f68a05351119432bec0f598299fe4b2cd7ad991c6ca896ef61d3062146ede
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/bf4848350c5b3cd5a1f2add065bf8a2dae27aff05832e27d9529c8ce78452cfa

2 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GCTGSOZVFGLJIEJ6XDYUHRQTGJ62N4J7HX2AIARW6POGE365BPR5QCBN

PASS P01 An x402 server is paid on chain and hands over its content (3.5s)
       now:  settled by x402.org: 0.01 XLM reached the seller, https://stellar.expert/explorer/testnet/tx/b246fac3432ccbfceb7c1cdc199d99dab68bc7fdeff9bdfd9d83b1cd761b2983
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.1s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/testnet/tx/6bc3b0d8f257ac7054670189384dceaa9380fde660821993a4099ccea98e6c13
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.5s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (13.6s)
       now:  paid 10 units, closed in https://stellar.expert/explorer/testnet/tx/187bee044b5ca6124f8d5b7f866f6cf4f29222db1d1c6f239e83264d31bf6f5c

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GATNF7IYRGHVFFWER42RKMQZYO7YGHUVNANBWORMUDJXZRNOJIBYEVJA

PASS Y01 A plain request is paid for with an agent token (8.7s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (19.0s)
       now:  131 words in 55 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (3.1s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.1s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type': 'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (8.0s)
       now:  billed 297 units, paid 297, https://stellar.expert/explorer/testnet/tx/a1f3435bed329ff32c4a80967c136efad4559c5b589c84d9f95419ae3cd7c311

6 of 6 checks passed.
```

</details>

## action

<details><summary>GitHub Action: a question, a pull request review and a cost limit</summary>

```text
=== Inferenx: GitHub Action (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBL3XERY5YC6MHAMKLMEOMNIQWXIYUYKTTAXKRHEDYEPXXR45LZJOVR4

PASS R01 A question is answered, paid for and handed to the next step (13.1s)
       now:  151 characters for 32 units, with @inferenx/cli 0.1.16 from npm
PASS R02 A pull request is reviewed and the review is posted (13.0s)
       now:  "**Correctness bug — `price.js:1`** The `total` function now computes `price - tax` instead..."
PASS R03 A run cannot cost more than its limit (3.1s)
       now:  limit 5 units, cost 0, refused before anything was billed
PASS R04 Without a channel it stops with a clear error (0.0s)
       now:  the workflow fails and names the missing input

4 of 4 checks passed.
```

</details>

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/receipt.test.ts (3 tests) 32ms
 ✓ test/schemas.test.ts (4 tests) 25ms
 ✓ test/agent-token.test.ts (2 tests) 26ms
 ✓ test/commitment.test.ts (2 tests) 5ms
 ✓ test/assets.test.ts (4 tests) 3ms
 ✓ test/pricing.test.ts (5 tests) 3ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  02:12:38
   Duration  2.00s (transform 148ms, setup 0ms, collect 1.11s, tests 93ms, environment 1ms, prepare 253ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/regressions.test.ts (24 tests) 64364ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5989ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  7575ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5627ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  7210ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5804ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7064ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5954ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  8531ms
   ✓ ten separate signers on an expensive model stay within their default caps  7561ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1301ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  1717ms
 ✓ test/sdk-client.test.ts (4 tests) 159ms
 ✓ test/integrations.test.ts (2 tests) 155ms
 ✓ test/checkout-and-wallet.test.ts (16 tests) 71ms

 Test Files  4 passed (4)
      Tests  46 passed (46)
   Start at  02:12:40
   Duration  66.99s (transform 437ms, setup 0ms, collect 1.69s, tests 64.75s, environment 0ms, prepare 173ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 172ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  02:13:48
   Duration  997ms (transform 262ms, setup 0ms, collect 670ms, tests 172ms, environment 0ms, prepare 51ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/cost-limit.test.ts (12 tests) 271ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 167ms
 ✓ test/proxy.test.ts (3 tests) 136ms
 ✓ test/cli.test.ts (3 tests) 94ms
 ✓ test/output.test.ts (12 tests) 27ms
 ✓ test/agent-token-cli.test.ts (1 test) 21ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  02:13:50
   Duration  3.77s (transform 402ms, setup 0ms, collect 2.26s, tests 715ms, environment 1ms, prepare 232ms)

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
    at MockUpstreamProvider.upstream.streamChatCompletion (./packages/gateway/test/payouts.test.ts:277:13)
    at upstream.streamChatCompletion.next (<anonymous>)
    at runNonStreamingCompletion (./packages/gateway/src/sse-meter.ts:558:24)
    at ./packages/gateway/src/app.ts:1779:22
    at processTicksAndRejections (node:internal/process/task_queues:103:5)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at ./packages/gateway/src/app.ts:315:5
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at cors (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/middleware/cors/index.js:103:3)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)

 ✓ test/payouts.test.ts (21 tests) 415ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 388ms
 ✓ test/sse-meter.test.ts (4 tests) 179ms
 ✓ test/sponsor-open.test.ts (4 tests) 65ms
 ✓ test/images.test.ts (5 tests) 66ms
 ✓ test/discovery.test.ts (3 tests) 35ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 24ms
 ✓ test/config.test.ts (4 tests) 21ms
 ✓ test/store.test.ts (2 tests) 19ms
 ✓ test/models.test.ts (6 tests) 6ms

 Test Files  10 passed (10)
      Tests  60 passed (60)
   Start at  02:13:54
   Duration  5.65s (transform 368ms, setup 0ms, collect 3.16s, tests 1.22s, environment 5ms, prepare 370ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
......................
----------------------------------------------------------------------
Ran 22 tests in 1.950s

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
PASS G01 A dispute is claimed even if nobody asks for the channel's status (10.0s)
       was:  a user could dispute, stay quiet, and get back money the gateway had earned
       now:  20 units billed, 20 claimed, no status request made
PASS G02 A dispute claim stays close to the bill (0.0s)
       was:  the gateway claimed everything the user had ever signed: 3,000,000 units for a bill of 15
       now:  signed up to 3,000,000 units, billed 15, claimed 20
PASS G20 A dispute over a tiny bill does not take a large prepayment (0.6s)
       was:  3,000,000 units prepaid and 55 billed: the gateway claimed all 3,000,000
       now:  55 billed: nothing claimed, the gateway bears it; 1,400,000 billed: claimed with the only signature there is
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
       now:  left after 0.15 s: stream billed 258 units of about 1,240; plain request billed 258 units of about 1,240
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
PASS G13 An RPC outage gives a retryable 503, and the SDK retries (0.4s)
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
PASS G18 When the gateway's own RPC node fails, it asks the public one (0.9s)
       was:  a short fault of one node stopped payments and sponsored channel opens
       now:  the first node failed, the second answered
PASS G19 On a real connection, a client that is killed stops the model at once (0.4s)
       now:  billing ended 10 ms after the connection was cut, at 122 units
PASS G21 A provider that fails during an answer is reported, and only what it wrote is billed (0.0s)
       was:  the failure was hidden: the answer was empty, looked successful, and the prompt was billed
       now:  before the first word: "Upstream stream error: Upstream provider is temporarily rate-limited (HTTP 429). Please retry shortly.", nothing billed; after 20 words: reported too, 186 units billed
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
       now:  reports 0.1.16, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS M06 The local server recovers a channel whose registration failed (0.0s)
       was:  after a failed registration, chat, status and close all failed, and the only key was in memory
       now:  keys saved, the error names the command, and the next chat registered the channel
PASS M07 The local server still has its channel after a restart (0.0s)
       was:  the key was only in memory, so chat and close failed after every restart of the desktop app
       now:  chat and close work after a restart without naming the channel, and closing removes the key
PASS G22 Models that OpenRouter has retired are not offered (0.0s)
       was:  a built-in list kept two retired models on offer, and every request to them failed without a reason
       now:  only what OpenRouter lists is offered, and the rest is answered with MODEL_NOT_FOUND
PASS G23 Audio is refused by models that charge more for it than for text (0.0s)
       was:  audio was billed at the text price, up to 1,000 times below what the gateway pays
       now:  audio is refused before anything is billed; text, and audio at the text price, go through
PASS G24 A request cannot start a paid web search (0.0s)
       was:  OpenRouter's own tools were passed on, so anyone could search the web at the gateway's expense
       now:  server tools are refused, the caller's own functions go through
PASS S01 Five calls at once on one channel all finish (23.9s)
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
PASS S07 The metered fetch pays during long answers and hides payment events (1.9s)
       was:  AI SDK and LangChain answers stopped at the first checkpoint, or contained mpp_ events
       now:  1,500 of 1,500 words, 24 payments on the way, no payment events in the output
PASS S08 ElizaOS actions read the user's message (0.0s)
       was:  every ElizaOS chat failed with 'prompt is required'
       now:  answered "Hello" and posted it through the callback
PASS S09 Offers from official x402 and MPP servers are understood (0.0s)
       was:  x402.org refused our payments, and servers built with @stellar/mpp were not recognised
       now:  x402 with sponsored fees and a standard MPP charge: both read correctly
PASS S10 An out-of-sync RPC node is replaced by the fallback (1.5s)
       was:  a funded account was reported as 'Account not found' and the run stopped
       now:  the first node does not know the account, so the second one is asked
PASS S11 A receipt signed by anyone but the gateway is reported as unverified (0.0s)
       now:  another key: unverified; the gateway's key: verified
PASS S12 An RPC node with an internal fault is replaced, and its error can be read (4.5s)
       was:  a Mainnet top-up failed with '[object Object]', and the fallback was never asked
       now:  asked the second node too; when both fail: "Error: Stellar RPC is unavailable: Stellar RPC error -32603: could not load the ledger"
PASS S13 A request's cost limit is not used up by what an earlier answer still owes (0.0s)
       was:  after an answer that cost a little more than was signed, the next request with a small limit was refused
       now:  the first answer cost 6240 units; the second started and cost 3000 of 3000
PASS S14 Receipts cannot lift a request's spending cap (1.8s)
       was:  a gateway that sent 500 receipts for one answer got 500,000 units signed under a cap of 1,000
       now:  4 attacks with 500 receipts each: at most 100 units signed
PASS S15 Closing or settling never signs for a bill that the user's own use does not explain (0.0s)
       was:  a channel that was never used signed away 1,000,000 units at close, and again at every settle
       now:  unused channel: nothing signed; 100,000 units agreed: at most 120000 after 20 inflated closes
PASS S16 An expired payment request is refused (0.0s)
       was:  checkout signed a payment for an offer that had expired an hour earlier
       now:  refused: "This payment request expired at 2026-12-29T00:14:54.007Z. Nothing was paid. Ask the shop for a new one."
PASS S17 Paying a shop asks a second RPC node when the public one fails (1.5s)
       was:  one busy public node was enough to stop an x402 or MPP payment
       now:  asked soroban-testnet.stellar.org, then testnet-api.inferenx.incepture.dev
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
PASS C08 `wallet` commands ask the gateway's RPC when the public node fails (1.5s)
       was:  on Mainnet, `wallet pause` ended with 'Account not found' for an account that exists
       now:  asked soroban-testnet.stellar.org, then 127.0.0.1:8787
PASS C09 A misspelled option is refused instead of ignored (0.0s)
       was:  `chat --max-cost 5` ran without any limit, because the option is `--max-cost-units`
       now:  "Unknown option --max-cost. Did you mean --max-cost-units? Nothing was done."
PASS C10 A model cannot overwrite text that is already on the line (0.0s)
       was:  a carriage return in an answer reached the terminal
       now:  removed, and Windows line breaks still work
PASS C11 On Testnet, the models that Testnet accepts come first (0.0s)
       was:  `models --limit 1` showed openai/gpt-4o-mini, which Testnet refuses
       now:  a free model first on Testnet; Mainnet unchanged
PASS G25 A payment far above the bill is refused, so a dispute cannot take it (0.2s)
       was:  3,000,000 units were prepaid for a bill of 10,000, and a dispute took all of them
       now:  refused by the API and by hosted MCP; 12 expensive requests at once still work
PASS G26 When the free answers of the day are used up, callers hear when to come back (0.0s)
       was:  HTTP 502 without Retry-After, and hosted MCP showed OpenRouter's raw error as retryable
       now:  HTTP 503 with Retry-After, the same clear message on hosted MCP, nothing billed
PASS G27 One user cannot use up the free answers of everyone (0.0s)
       was:  a single channel could take all 1,000 free answers of the day
       now:  with a limit of 3, the fourth answer is HTTP 429 with Retry-After, also on hosted MCP
PASS S18 Trying to close again and again never signs more than one extra quarter (0.0s)
       was:  each `inferenx close` forgot the last one and signed a quarter more: 1,525,877 units where 400,000 were agreed
       now:  400,000 units agreed, at most 500000 signed after 6 runs of `inferenx close`
PASS S19 An expiry written as a number is understood, and one that is no time is refused (0.0s)
       was:  checkout paid an expired offer when the shop wrote the time in seconds, and any offer with an unreadable time
       now:  refused: seconds, an hour ago; milliseconds, an hour ago; not a time; a text with a year; a small number
PASS C12 `checkout --method` works like `-X` (0.0s)
       was:  the help lists --method, and the CLI answered 'Unknown option --method'
       now:  both forms send the method
PASS C13 A spending limit that cannot be read stops the command (0.0s)
       was:  `-max-cost-units 5` became part of the prompt and nothing was limited; `abc` gave 'Cannot convert abc to a BigInt'
       now:  "Options start with two dashes. Write --max-cost-units, or put text like this in quotes with the rest of the prompt. Nothing was done."
PASS A01 The PR review action finds the diff after the base branch moved on (0.5s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model
PASS A02 The PR review action never runs code from the pull request (0.5s)
       was:  it started npx inside the pull request, whose own .npmrc or node_modules could replace our CLI and read the token
       now:  npx ran in an empty folder

68 of 68 checks passed.
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GBBIF7I5QOS2K7ZFSJFA3MWRDZ7FA4W7IO7E55AODEHWNNGIO2EQMA5O
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (5.7s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CD7RQCMPHY3FZNDU5TS3BOGA4XTZPXLZRNYEY5XAVTWKGAK4NKVPFEBT was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.7s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (3.5s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.16; nvidia/nemotron-3.5-super-vl:free answered for 12 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (7.1s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 39 of 39 billed, tx b4cab7d286a59ea61cfcc0e2d8300769f730140504133a9e1001e1574b363163
PASS L05 Closing a closed channel is not an error (0.6s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CD7RQCMPHY3FZNDU5TS3BOGA4XTZPXLZRNYEY5XAVTWKGAK4NKVPFEBT is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (13.8s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (22.1s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (26.7s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 28 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.5s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (6.1s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units, with an explanation
PASS L11 An unknown model gives 404 with JSON (0.1s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (3.2s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1038 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (8.6s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.5 s after the drop, at 26 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (9.0s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1064 units, paid 1064 on-chain, 0.9998936 XLM refunded, https://stellar.expert/explorer/testnet/tx/81219351193969dde1083eba8f6d66b1ea9b838bbd3baff531425fe35d3b726a
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.0s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.16"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (72.7s)
       was:  the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time
       now:  prepaying 9000000 units was refused; signed 211, billed 9, settle waits for a larger amount, claimed 14; the rest was refunded and the channel is CLOSED

17 of 17 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/commitment-verification.test.ts (6 tests) 1916ms
   ✓ commitment verification > does not cache an RPC failure  906ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  918ms
 ✓ test/security.test.ts (12 tests) 171ms
 ✓ test/security-round4.test.ts (4 tests) 109ms
 ✓ test/channel-guard.test.ts (3 tests) 50ms
 ✓ test/rpc-proxy.test.ts (5 tests) 50ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 40ms
 ✓ test/rate-limit.test.ts (3 tests) 43ms

 Test Files  7 passed (7)
      Tests  39 passed (39)
   Start at  02:18:09
   Duration  5.78s (transform 348ms, setup 0ms, collect 2.51s, tests 2.38s, environment 1ms, prepare 282ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: https://testnet-api.inferenx.incepture.dev
Funder:  GAUDGBRJ6RP2243JJBDSJQYWLDQPWEP4NWUOKLY6KJ6AU4FKVGSG37TF

PASS T01 A stranger cannot spend from someone else's channel (6.6s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED; signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.0s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (1.3s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more than the deposit: 400 COMMITMENT_TOO_FAR_AHEAD; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.9s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401 UNAUTHORIZED; close with another key: 401 UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (0.7s)
       now:  a token contract: 400 UNTRUSTED_CHANNEL_CONTRACT; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not an address: 400 INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.4s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST; send it through our paid RPC: 403 RPC_TX_NOT_ALLOWED; call another RPC method: 403 RPC_METHOD_NOT_ALLOWED
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.5s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST; negative token limit: 400 INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400 INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.3s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND; a paid model on Testnet: 403 TESTNET_FREE_MODELS_ONLY
PASS T09 Public pages and errors reveal no secret (0.7s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.7s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (4.2s)
       now:  billed 6 units, paid 6, the rest was refunded, https://stellar.expert/explorer/testnet/tx/4a578fa5000c4d0a9ba8e3c99369271bd342baa56cce0a47d79a2e157f09c869

12 of 12 checks passed.
```

</details>
