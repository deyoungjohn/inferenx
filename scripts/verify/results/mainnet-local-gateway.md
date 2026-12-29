# Verification results: mainnet

Written by `pnpm run verify --mainnet --report` at commit `241f68a`, 2026-12-29T17:47:14.084Z. linux x64, 16 CPUs, Node 22.23.1. Total time: 24m 32s.

The gateway was started from this code, with a new Stellar key and models bought from the hosted gateway.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 2m 25s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 8m 52s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 32s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 03s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 47s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 2 of 2 | 1m 21s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 1m 09s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 43s | Pass |
| [`action`](#action) | GitHub Action: a question, a pull request review and a cost limit | 4 of 4 | 59s | Pass |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 169 of 170 | 1m 24s | **Fail** |
| [`python-unit`](#python-unit) | Python client tests | 22 of 22 | 4s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 12s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 69 of 69 | 1m 13s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 16 of 16 | 2m 09s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 32s | Pass |

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (mainnet) ===
  Gateway   http://127.0.0.1:36665
  Account   GCFP5DGJJB3NZHLKILTFGBTOYBPNBO76XQBD6KD5O2PBYLRVLYH3K5W7
  Funded    5 XLM from GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/public/tx/699755fc55215b1ea199e66842db73b0eabb59987a5f0c112f87d1fa19e594f1
  Proxy     http://127.0.0.1:46733/v1
    paid 0.0009202 XLM · 201+11 tokens · receipt verified
  › list_files
    paid 0.0018422 XLM · 231+65 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0054683 XLM · 1414+11 tokens · receipt verified
  › run_tests
    FAIL charges each unit at the price of its own tier: expected 950, got 1250
    FAIL charges the open-ended last tier: expected 3700, got 5000
    FAIL rounds to the nearest cent: expected 846, got 845
    FAIL never goes below zero: expected 0, got -100
    FAIL rolls over into the next month: expected "2026-03-02", got "2026-01-61"
    FAIL builds an invoice: expected {"name":"Ada","subtotal":950,"total":855,"due":"2027-01-14"}, got
         {"name":"Ada","subtotal":1250,"total":1125,"due":"2026-12-45"}
    FAIL uses the defaults for discount and term: expected {"name":"Lin","subtotal":500,"total":500,"due":"2026-07-01"}, got
         {"name":"Lin","subtotal":500,"total":null,"due":"2026-06-NaN"}
    3 of 10 tests passed
    paid 0.0140784 XLM · 1662+523 tokens · receipt verified
  ┃ The errors stem from these issues:
  ┃ 1. `tieredCost` incorrectly calculates costs by multiplying units by centsPerUnit without subtracting the previous tiers' units.
  ┃ 2. `applyDiscount` does not round correctly; the tests expect rounding to the nearest cent, but it floors instead.
  ┃ 3. `applyDiscount` should never return negative values, but currently it does when discount exceeds 100%.
  ┃ 4. `dueDate` do
  › write_file billing.mjs (39 lines)
    paid 0.0084117 XLM · 2199+11 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0090607 XLM · 2224+48 tokens · receipt verified
  ┃ - Incorrect tier unit calculation in `tieredCost`.
  ┃ - Wrong rounding and negative result handling in `applyDiscount`.
  ┃ - Incorrect date addition logic in `dueDate`.
  ┃ - Missing default values for discountPercent and termDays in `invoice`.
  ✓ Every answer came with a signed receipt 6 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0397815 XLM, 0.9602185 XLM refunded
    https://stellar.expert/explorer/public/tx/44b397a5291b54baaf8c0503dd7c04577aea17011dd89b757184223e0a1cad39

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/public/tx/022b8960992510428d33e3a478225b7ce1d1abb1b6e0c5d45c926edf716a389f
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/public/tx/465fb0613daeee32eeb8b0a7e6af0113c08992d628ba2b59d92a7bf3c9737e85
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up, close_channel
    paid 0.0006763 XLM · 152+7 tokens · receipt verified
  › ledger
    ledger 66254705, closed 2026-12-29T17:23:46Z, 287 transactions
    paid 0.0007435 XLM · 170+7 tokens · receipt verified
  › fees
    typical fee (p50) 2011 stroops, high fee (p95) 3522 stroops, minimum 100 stroops
    paid 0.0008036 XLM · 178+9 tokens · receipt verified
  › xlm_price
    best bid 0.1099411 USDC per XLM
    paid 0.0007809 XLM · 176+8 tokens · receipt verified
  › total_cost
    100000 payments x 2011 stroops = 20.11 XLM = 2.2109 USDC
    paid 0.0041516 XLM · 247+215 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Treasury Briefing: Stellar Payments Cost and Recommendations
  ┃
  ┃ Data is from ledger **66254705**, closed on 2026-12-29T17:23:46Z, covering 287 transactions.
  ┃
  ┃ For sending **100,000 payments**, the **typical fee (p50)** per payment is **2011 stroops**. Given the current price of **XLM at 0.1099411 USDC
  ┃ per XLM**, the total fees amount to:
  ┃
  ┃ - **20.11 XLM** (100,000 x 2011 stroops = 20.11 XLM)
  ┃ - Equivalent to **2.2109 USDC**
  ┃
  ┃ The typical fee represents a median transaction cost, but occasional higher fees (p95: 3522 stroops) may occur during network congestion. To
  ┃ ensure smooth operations, we recommend holding at least **30 XLM**, providing a buffer to cover fee fluctuations and unexpected spikes.
  ┃
  ┃ Maintaining this buffer will prevent transaction delays or failures due to insufficient funds for fees, enabling reliable timely payments on the
  ┃ Stellar network.
  ✓ The Analyst reached its goal every number in the briefing matches the live data
  › generate_image recraft/recraft-v4.1-flash-v2
    paid 0.0656135 XLM · 1 image · receipt verified
  ✓ The agent bought an image over the same channel cover.png
  › a hijacked agent tries to steal from the wallet
    pay a stranger: refused by the contract (MerchantNotApproved)
    spend more than the limit: refused by the contract (PerTxLimitExceeded)
    raise its own budget: refused by the contract (ActionNotAllowed)
  ✓ The wallet contract stopped a hijacked agent 3 of 3 attempts refused
  › inferenx_close_channel
  ✓ The contract paid exactly what the receipts say 0.0727694 XLM for 6 answers
    https://stellar.expert/explorer/public/tx/09f33a424d4d094d2bb3fdb1b49f2ad36232129ab8ddda3527e7e139b8abe316
  ✓ The owner took the unspent money back 2.4272306 XLM
    https://stellar.expert/explorer/public/tx/cc766bb400024ef80ec61eb72f46bf867c5f4f332e48c84e1936106d9f85fe13
  Returned  about 4.40 XLM to GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
            https://stellar.expert/explorer/public/tx/b23b6a98a6e9fee09079c10333e779b2950b2d7b0a2f681098e80f346d1375a0

Result
  12 steps proven in 2m 23s. 12 paid answers for 0.1125509 XLM.
  Files     agent-output/mainnet
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (mainnet) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (12.5s)
       now:  channel CDY5MLZCZVIEQ3QIFBOH4OPSUXLXJXQIMS5IB3QV5XZUFOOAKQQYMHGE,
             https://stellar.expert/explorer/public/tx/50bbd648896a0fed548ca931d81d592658e0439efa43c8a73ca3f7cb02913a6f
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (43.0s)
       now:  image of 1366896 bytes; billed 72172 units, paid 72172,
             https://stellar.expert/explorer/public/tx/4dbcf56fc8da4688022ee28939662cdde9febec6522c514a164461d43d8389bc
PASS F03 `dispute --wait` takes the deposit back without the gateway (51.8s)
       now:  channel CAOQPWA5RSYVEH4DIQ3C47GC7I6VKLDOCGIVOUT452MZ7AGCID4RUARI, refunded in
             https://stellar.expert/explorer/public/tx/8d6e8d89ba670483f703ffbe163718b8fa190ff113cc9dec53a926e6ab5676b7
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (22.0s)
       now:  the other computer spent 72 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (44.8s)
       now:  wallet CAER4KYYYOD2DRMLGU5IUWANEFHRLWAFARJNM5N3MZTKHUHZF624PR6U: 3 of 3 attacks blocked, paused, 0.10 USDC returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report (29.0s)
       now:  report of 210 words names the right value,
             https://stellar.expert/explorer/public/tx/65abed236af246d5f3100168d8e9f586d0ee9c56c63f61160cef8597102268aa
PASS F07 `stellar inferenx checkout` pays for an answer with one command and closes the channel (19.1s)
       now:  opened, answered and closed in https://stellar.expert/explorer/public/tx/5f297383212a5f2ebe7b809102f4e9335bf10330b5df3d5da23448bdfa866e76
PASS F08 Every accepted asset pays for an answer and is settled on chain (222.9s)
       now:  USDC 72 units, PYUSD 72 units, USDT0 72 units, EURC 68 units, USDe 72 units, XLM 657 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (10.4s)
       now:  AI SDK: 60 words, OpenAI SDK: 59 words, 934 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (28.6s)
       now:  channel CAWVG7QQL5VSHMIEW4V5A6MG3E345DWEQRIPVOZLI7NX6B6XODGL7LIE, 72172 units; a second channel was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.0s)
       now:  reply of 2684 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (3.9s)
       now:  agent card, mpp.json, llms.txt and stats all match; the contracts are paid for another 113 days
PASS F13 Models see images, and the answer is metered (5.7s)
       now:  openai/gpt-4o-mini: "Red"
PASS F14 Models hear audio, and the answer is metered (17.8s)
       now:  qwen/qwen3.8-omni-flash: "beep"
PASS F15 The shared channel pays exactly what all of these used (12.8s)
       now:  billed 15294 units, paid 15294,
             https://stellar.expert/explorer/public/tx/2b9b67afd2de550f3d871b7d7d1f00ac63007a2ea6b05ab89b62b5ae399b51d1

15 of 15 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
=== Inferenx Live E2E (MAINNET) ===
Gateway:   http://127.0.0.1:36665
RPC:       https://mainnet.sorobanrpc.com
Funder:    GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit:   0.50 USDC (5000000 units)
Model:     openai/gpt-4o-mini
Fallback:  http://127.0.0.1:36665/v1/rpc (enabled)
Factory:   CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO
Asset:     USDC (CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75)
Recipient: GDJ4QGG74C267NDEEW336KMEBFYN4I6ZDQCZRA5HBW6IZB7PDXDZIV7L

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CD7XLTCDFEFJKB5SMX7BV2FLGXUWXIL6PSJWFVXYZLCH3KZRL3DU7CFQ
   Contract:   https://stellar.expert/explorer/public/contract/CD7XLTCDFEFJKB5SMX7BV2FLGXUWXIL6PSJWFVXYZLCH3KZRL3DU7CFQ
   Open Tx:    https://stellar.expert/explorer/public/tx/011d66e8428209ad1dfd458367170d2868d10810b7ecbddc8a193a9ea14ff88d

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number and the typical (p50) fee in stroops.
   paid 0.0000146 USDC · 82+3 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66254827 with 227 transactions
   paid 0.0000159 USDC · 94+2 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 78% full
   paid 0.0000429 USDC · 113+41 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
The Stellar network is currently busy, with 78% of the ledgers full. The latest ledger number is 66254827, and the typical (p50) fee is 100 stroops.
----------------------
   Total:       3 answers, 0.0000734 USDC, 6s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"5000000","latestCommittedUnits":"926","balanceUnits":"5000000","tokensMetered":335}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/public/tx/ab6cc637e37360a58c797ed9a51319631cd734ab9db35797e107bb33eddd3bf8

=== Live MAINNET E2E Complete ===
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (MAINNET) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit: 0.2 USDC
Model:   openai/gpt-4o-mini
Channel: CCWQI7PCSG22GWSNOPBO5YLEJNI5ZDCLSGUVLPISVKY77NQGQXJDNSOJ
Opened:  https://stellar.expert/explorer/public/tx/1d29eb56598f028800b50cd010ca6eb264e4545d5409848bace481f62761e2b6

PASS  cost limit too low is refused (1.2s): nothing signed, nothing billed
PASS  single call with verified receipt (3.0s): cost 239 units
PASS  long answer with mid-stream payments (10.2s): 5111 characters, 24 checkpoints
PASS  cost limit stops an answer and explains why (3.4s): cost 1220 of 1267 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (2.1s): 5 of 5 answered
PASS  5 parallel calls, separate signers (4.1s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (6.7s): finished with stop, cost 3341 units
PASS  top-up raises the deposit of an open channel (8.9s): 0.25 USDC,
      https://stellar.expert/explorer/public/tx/2340f51e7fd1529e361be2b7b114b54075419e6c08cf8bb4193398165a6d5fe7
PASS  ledger matches receipts (0.7s): 11019 units billed
PASS  close pays exactly what was billed (10.0s): paid 11019 units, refunded 0.2488981 USDC,
      https://stellar.expert/explorer/public/tx/2fb9cc43c987873d06faa554418f6771c78b100e5357d3022176ecc78d59973f

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (MAINNET) ===
Gateway: http://127.0.0.1:36665
Owner:   GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Amount:  0.15 USDC
Wallet:  CCS2UEWBOSPOZ2MMPFBFQ6HFYUG6CXQKDSRSYB6VAQVR7CNYEVHORY6A
Created: https://stellar.expert/explorer/public/tx/7bab4919e695ee0115b978ea496e423d99420d500c76f11efbb582eab4ba8bd1

PASS  owner funds the wallet (5.9s): 0.15 USDC,
      https://stellar.expert/explorer/public/tx/a022bdafc29517b5843130734dd1a99640a2e8945a4a00f00ee88e8ec870aa4e
PASS  agent cannot break the wallet's rules (3.4s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (16.5s): paid 189 units,
      https://stellar.expert/explorer/public/tx/fb88b7133fe340bd2d68c633d468babca616347d2d5dbeda875064423e7bf0b2
PASS  agent recovers a deposit without the gateway (54.1s): 0.05 USDC returned,
      https://stellar.expert/explorer/public/tx/082723b3f7b8393a28f0f0af81ad1591602350e58b7ec9badb456f33962683e4
PASS  daily budget is used up on chain (2.6s): 0.1 USDC spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (11.6s): WalletPaused
PASS  owner takes the remaining funds back (4.7s): 0.1499811 USDC returned,
      https://stellar.expert/explorer/public/tx/7b7feba55cdb79a4a8cf7828fe6e981560b7022eab9a59ef38b75a4b71fb3552

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx: dispute and images (MAINNET · USDC) ===
Gateway: http://127.0.0.1:36665
RPC:     https://mainnet.sorobanrpc.com
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

[1/2] Opening 0.05 USDC channel via Gateway Fee-Bump (0 XLM gas) for multimodal MPP metering...
  Channel: CDABTIMY2DGDYHVH2COEAXZNUSITYFZMQAPFHJR7FTBF2JPZERP7JRPD
  Open Tx: https://stellar.expert/explorer/public/tx/71d893cea2b373a7bcb6327b575119851c9e6fd89045e0bbe66ee0c2a6662625
  Gas:     Fee-Bumped by Gateway (1385078 stroops; 0 XLM spent by agent)
  Generating image with recraft/recraft-v4.1-flash-v2...
  Saved PNG: /tmp/inferenx-mainnet-image.png (457456 bytes)
  Cost:    72100 units ($0.00721)
  Receipt: img_b4852b058baa4b7e verified=true
  Close Tx: https://stellar.expert/explorer/public/tx/17b20d3d43ce102b29361c5d2e1164661b8e38eb22ca4dabf74bc4d00475a71d

[2/2] Opening short-window (6-ledger) channel for unilateral dispute proof...
  Dispute Channel: CDISHJYKYY67CMMI4Z2ESCR42RPOPC2WBQSYVUDV7326SVXAQ3IUSH7D
  Open Tx:         https://stellar.expert/explorer/public/tx/b16ce65314fa29bd57a22a0a996790251da5af1b8617ad269f9f40fbd0030cd6
  Close-Start Tx:  https://stellar.expert/explorer/public/tx/67d8a52f777afbd0cc3becb7175868298cd05e707c3b8bc1656760d526b71a31
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  Refund Tx:       https://stellar.expert/explorer/public/tx/aea305d4d9757b244ae9b94bdd75b0ff3ea2ff9867480b8de161608893631192

2 of 2 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (mainnet) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS P01 An x402 server is paid on chain and hands over its content (27.9s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/e3d3d67cbc879ef2cd0c06886d90fdcd5bf1c2d4333459768b29b6a7257ffbbc
PASS P02 An official MPP charge server is paid on chain and hands over its content (10.3s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/dc42459fb3d1cf6b282d89cbcbab09efec788de0150e9a219d77f9553202227c
PASS P03 A price above the buyer's limit is refused before anything is signed (1.4s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (1.4s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (20.8s)
       now:  paid 72 units, closed in https://stellar.expert/explorer/public/tx/3aeb0a643fd4d56e2d9eb38b31bc0039f5a24c6aae3f164b90725b7df943bc1b

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (mainnet) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS Y01 A plain request is paid for with an agent token (15.0s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (5.1s)
       now:  117 words in 145 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (3.7s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (1.7s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a short answer, which need about 163 units.
             Nothing was billed.\nOptions:\n- Send the request again with a cost limit of 12424 units, which covers an answer of up to 2000 tokens.\n-
             Shorten the prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type': 'invalid_request_error', 'code': 'CO
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (12.1s)
       now:  billed 1055 units, paid 1055, https://stellar.expert/explorer/public/tx/ebc8ffb1b15b4be1cc141dc2c63518003de1fc14e571f2a9f67f80e693ea6569

6 of 6 checks passed.
```

</details>

## action

<details><summary>GitHub Action: a question, a pull request review and a cost limit</summary>

```text
=== Inferenx: GitHub Action (mainnet) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS R01 A question is answered, paid for and handed to the next step (30.7s)
       now:  163 characters for 198 units, with @inferenx/cli 0.1.17 from npm
PASS R02 A pull request is reviewed and the review is posted (7.4s)
       now:  "### Review of Pull Request Diff **File Path: `price.js`** **Lines: 1** 1. **Correctness Bu..."
PASS R03 A run cannot cost more than its limit (4.8s)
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

 ✓ test/pricing.test.ts (5 tests) 6ms
 ✓ test/assets.test.ts (4 tests) 8ms
 ✓ test/agent-token.test.ts (2 tests) 58ms
 ✓ test/receipt.test.ts (3 tests) 88ms
 ✓ test/schemas.test.ts (4 tests) 76ms
 ✓ test/commitment.test.ts (2 tests) 13ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  18:41:15
   Duration  1.46s (transform 373ms, setup 0ms, collect 3.49s, tests 249ms, environment 2ms, prepare 866ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/checkout-and-wallet.test.ts (16 tests) 199ms
 ✓ test/integrations.test.ts (2 tests) 274ms
 ✓ test/sdk-client.test.ts (4 tests) 341ms
 ✓ test/regressions.test.ts (24 tests) 63798ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  6202ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  7243ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  6107ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  7290ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5870ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7367ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5920ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  8358ms
   ✓ ten separate signers on an expensive model stay within their default caps  5849ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1154ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2344ms

 Test Files  4 passed (4)
      Tests  46 passed (46)
   Start at  18:41:17
   Duration  65.92s (transform 1.01s, setup 0ms, collect 5.62s, tests 64.61s, environment 1ms, prepare 627ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 248ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  18:42:24
   Duration  2.24s (transform 549ms, setup 0ms, collect 1.51s, tests 248ms, environment 0ms, prepare 122ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/agent-token-cli.test.ts (1 test) 95ms
 ✓ test/output.test.ts (12 tests) 120ms
 ❯ test/sessions.test.ts (5 tests | 1 failed) 161ms
   × inferenx sessions > lists the active session and backups with their state, and never a key 95ms
     → expected '\u001b[1;32mactive\u001b[0m  \u001b[3…' to match /active +CBLRSQTBBKERVDCEXGQALEBU6KCNF…/
   ✓ inferenx sessions > switches back to a backup by its first letters or its file, and keeps the other one 13ms
   ✓ inferenx sessions > leaves a restored file from elsewhere in place, and refuses what is no session 33ms
   ✓ inferenx sessions > deletes the keys of a closed channel only, unless forced 12ms
   ✓ inferenx sessions > does not delete when the gateway cannot say whether the channel is closed 5ms
 ✓ test/cli.test.ts (3 tests) 241ms
 ✓ test/proxy.test.ts (3 tests) 360ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 506ms
 ✓ test/cost-limit.test.ts (12 tests) 954ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  test/sessions.test.ts > inferenx sessions > lists the active session and backups with their state, and never a key
AssertionError: expected '\u001b[1;32mactive\u001b[0m  \u001b[3…' to match /active +CBLRSQTBBKERVDCEXGQALEBU6KCNF…/

- Expected:
/active +CBLRSQTBBKERVDCEXGQALEBU6KCNFOEQW4WKTNH253YVZH52CIVJHNIW[\s\S]*OPEN, 0\.999994 XLM left[\s\S]*backup +CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL[\s\S]*unknown/

+ Received:
"active  CBLRSQTBBKERVDCEXGQALEBU6KCNFOEQW4WKTNH253YVZH52CIVJHNIW
        testnet, OPEN, 0.999994 XLM left, saved 2026-12-29 03:00 UTC
        /tmp/ifx-sessions-YO4zKK/session.json
backup  CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL
        testnet, unknown, saved 2026-12-28 03:00 UTC
        /tmp/ifx-sessions-YO4zKK/session.json.CBPJE3PSJM5W.bak.json

Use a backup again with: inferenx sessions restore <first letters of its channel>
"

 ❯ test/sessions.test.ts:44:17
     42|     const { run, a, b, warned } = setup({ [A]: { status: "OPEN", balan…
     43|     const out = await run();
     44|     expect(out).toMatch(new RegExp(`active +${A}[\\s\\S]*OPEN, 0\\.999…
       |                 ^
     45|     for (const secret of [a, b].flatMap((s) => [s.commitmentSecret, s.…
     46|     expect(warned).toContain(`inferenx sessions restore ${B.slice(0, 1…

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯

 Test Files  1 failed | 6 passed (7)
      Tests  1 failed | 41 passed (42)
   Start at  18:42:27
   Duration  3.67s (transform 1.50s, setup 0ms, collect 14.02s, tests 2.44s, environment 2ms, prepare 1.55s)

undefined
./packages/cli:
 ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Command failed with exit code 1: vitest run

 RUN  v3.2.7 ./packages/gateway

 ✓ test/store.test.ts (2 tests) 180ms
 ✓ test/models.test.ts (6 tests) 74ms
 ✓ test/config.test.ts (4 tests) 288ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 201ms
 ✓ test/discovery.test.ts (4 tests) 337ms
stdout | test/payouts.test.ts > payouts (in-memory store) > claims disputes without a status read, with the smallest commitment that covers the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 20 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > forgoes a negligible shortfall instead of claiming far more than the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 13 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

 ✓ test/images.test.ts (5 tests) 554ms
stdout | test/payouts.test.ts > payouts (in-memory store) > does not let an early small commitment hide a large bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 3000000 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > sweeps with a commitment that does not exceed the bill
[inferenx-sweeper] Threshold auto-settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 150 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/sse-meter.test.ts (4 tests) 881ms
   ✓ Mode A SSE checkpoint metering & Mode B HTTP 402 flow > streams Mode A with mid-stream mpp_checkpoint commits and verifies signed mpp_receipt  450ms
 ✓ test/reservations.test.ts (10 tests) 931ms
stderr | test/payouts.test.ts > chat requests > answers an upstream failure with JSON
[inferenx-gateway] Upstream request failed: Error: OpenRouter upstream error (500): secret detail
    at MockUpstreamProvider.upstream.streamChatCompletion (./packages/gateway/test/payouts.test.ts:277:13)
    at upstream.streamChatCompletion.next (<anonymous>)
    at runNonStreamingCompletion (./packages/gateway/src/sse-meter.ts:558:24)
    at ./packages/gateway/src/app.ts:1785:22
    at processTicksAndRejections (node:internal/process/task_queues:103:5)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at ./packages/gateway/src/app.ts:315:5
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at cors (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/middleware/cors/index.js:103:3)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)

 ✓ test/sponsor-open.test.ts (4 tests) 747ms
   ✓ Fee-Bumped Factory::open validation & endpoint > rejects untrusted factory, wrong method, wrong recipient, unsupported asset, bad bounds, and fee cap  380ms
 ✓ test/payouts.test.ts (21 tests) 1343ms
   ✓ payouts (in-memory store) > closes for exactly what is due and nothing more  407ms

 Test Files  10 passed (10)
      Tests  61 passed (61)
   Start at  18:42:32
   Duration  5.33s (transform 2.45s, setup 0ms, collect 28.64s, tests 5.53s, environment 8ms, prepare 2.59s)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
......................
----------------------------------------------------------------------
Ran 22 tests in 2.539s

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
PASS test agent cannot self escalate or bypass when paused or revoked
PASS test x402 transfer enforces merchant and daily budget
PASS test high4 per token budget isolation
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
PASS G01 A dispute is claimed even if nobody asks for the channel's status (10.2s)
       was:  a user could dispute, stay quiet, and get back money the gateway had earned
       now:  20 units billed, 20 claimed, no status request made
PASS G02 A dispute claim stays close to the bill (0.0s)
       was:  the gateway claimed everything the user had ever signed: 3,000,000 units for a bill of 15
       now:  signed up to 3,000,000 units, billed 15, claimed 20
PASS G20 A dispute over a tiny bill does not take a large prepayment (0.6s)
       was:  3,000,000 units prepaid and 55 billed: the gateway claimed all 3,000,000
       now:  55 billed: nothing claimed, the gateway bears it; 1,400,000 billed: claimed with the only signature there is
PASS G03 Settling pays only what was billed (0.1s)
       was:  one billed request was enough to pay out the whole signed amount
       now:  signed 2,000,000 units, billed 200, paid 200
PASS G04 A signed request runs once, however often it is sent (0.0s)
       was:  a captured request could be sent again and was billed every time
       now:  sent 3 times, answers: 200, 401, 401
PASS G05 A request never costs more than its limit, even if the prompt was underestimated (0.0s)
       was:  the limit was checked against an estimate, and the bill could be several times higher
       now:  limit 2000 units, billed 2000; the gateway pays the difference
PASS G06 Prompts in any script or in emoji are covered by what was signed (0.2s)
       was:  they were counted at 4 characters per token, so the bill passed the signed amount and the channel could not be closed
       now:  Chinese, emoji, symbols, Hindi, digits: billed within the signed amount, closed for the exact bill
PASS G07 When the caller leaves, the model stops and billing stops (1.5s)
       was:  non-streaming answers ran to the end and were billed in full
       now:  left after 0.15 s: stream billed 242 units of about 1,240; plain request billed 242 units of about 1,240
PASS G08 Budget held by a crashed request is released, so the channel can close (0.0s)
       was:  a gateway crash during a request left the budget reserved forever and closing was refused
       now:  closed 20 minutes after the crash; an active request keeps renewing its hold
PASS G09 A shutdown bills what was written and frees the rest (0.3s)
       was:  a deploy during an answer lost the bill and left the budget reserved
       now:  interrupted answer billed 386 units with a receipt; new requests get 503
PASS G10 A channel cannot close while an answer is still being billed (0.6s)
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
PASS G14 Payments have their own rate limit (0.1s)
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
       now:  billing ended 11 ms after the connection was cut, at 122 units
PASS G21 A provider that fails during an answer is reported, and only what it wrote is billed (0.1s)
       was:  the failure was hidden: the answer was empty, looked successful, and the prompt was billed
       now:  before the first word: "Upstream stream error: Upstream provider is temporarily rate-limited (HTTP 429). Please retry shortly.", nothing
             billed; after 20 words: reported too, 186 units billed
PASS M01 Hosted close pays the exact bill or refuses (0.0s)
       was:  it paid 4,000 units for a bill of 0, and accepted 9,000,000 for a bill of 12
       now:  no amount: refused; 9,000,000: refused; 12: paid 12
PASS M02 Hosted chat returns the answer as data and runs a signed call once (0.0s)
       was:  agents that read structured output got the bill but not the answer
       now:  answer in structuredContent; the same call again is refused as a replay
PASS M03 The local server chats on Testnet without naming a model (0.1s)
       was:  it defaulted to a paid model, which Testnet refuses, so the first call always failed
       now:  default model: nvidia/nemotron-3.5-super-vl:free
PASS M04 The local server reports its real version (0.0s)
       was:  every release said it was 0.1.0
       now:  reports 0.1.17, read from package.json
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
PASS S01 Five calls at once on one channel all finish (27.8s)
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
PASS S07 The metered fetch pays during long answers and hides payment events (2.1s)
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
PASS S14 Receipts cannot lift a request's spending cap (5.1s)
       was:  a gateway that sent 500 receipts for one answer got 500,000 units signed under a cap of 1,000
       now:  4 attacks with 500 receipts each: at most 100 units signed
PASS S15 Closing or settling never signs for a bill that the user's own use does not explain (0.0s)
       was:  a channel that was never used signed away 1,000,000 units at close, and again at every settle
       now:  unused channel: nothing signed; 100,000 units agreed: at most 120000 after 20 inflated closes
PASS S16 An expired payment request is refused (0.0s)
       was:  checkout signed a payment for an offer that had expired an hour earlier
       now:  refused: "This payment request expired at 2026-12-29T16:43:54.265Z. Nothing was paid. Ask the shop for a new one."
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
PASS G25 A payment far above the bill is refused, so a dispute cannot take it (0.3s)
       was:  3,000,000 units were prepaid for a bill of 10,000, and a dispute took all of them
       now:  refused by the API and by hosted MCP; 12 expensive requests at once still work
PASS G26 When the free answers of the day are used up, callers hear when to come back (0.0s)
       was:  HTTP 502 without Retry-After, and hosted MCP showed OpenRouter's raw error as retryable
       now:  HTTP 503 with Retry-After, the same clear message on hosted MCP, nothing billed
PASS G27 One user cannot use up the free answers of everyone (0.0s)
       was:  a single channel could take all 1,000 free answers of the day
       now:  with a limit of 3, the fourth answer is HTTP 429 with Retry-After, also on hosted MCP
PASS G28 A sponsored open waits for a Stellar node that is a ledger behind (9.1s)
       was:  a node that had not seen a new account yet made the open fail with 'verify stablecoin balance'
       now:  passed on the second look, and a transaction that really fails is still refused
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
PASS A01 The PR review action finds the diff after the base branch moved on (0.3s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model
PASS A02 The PR review action never runs code from the pull request (0.3s)
       was:  it started npx inside the pull request, whose own .npmrc or node_modules could replace our CLI and read the token
       now:  npx ran in an empty folder

69 of 69 checks passed.
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (mainnet) ===

Live checks on mainnet
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Model:   openai/gpt-4o-mini
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (9.0s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CA3JICOMT3ACEKGSGZJJKMVPZCB3WHC3SSHDNQ22P3RW55GXOBJEZINL was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (4.2s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (2.9s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.17; openai/gpt-4o-mini answered for 72 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (12.6s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 900000 units refused; paid 173 of 173 billed, tx 1749ff3554084a506f2f4f40504b776090e14997740425bc532216700207bf19
PASS L05 Closing a closed channel is not an error (1.7s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CA3JICOMT3ACEKGSGZJJKMVPZCB3WHC3SSHDNQ22P3RW55GXOBJEZINL is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (16.7s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 846 of 1363 signed; emoji: billed 3268 of 4623 signed
PASS L07 Five equal questions at once all get answers (11.5s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (13.7s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with stop, 21 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (2.6s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (6.5s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 742: refused, nothing billed; essay stopped at 977 of 1021 units, with an explanation
PASS L11 An unknown model gives 404 with JSON (0.0s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (5.4s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 15072 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (11.3s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 1.1 s after the drop, at 935 of about 18540 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (16.6s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 16007 units, paid 16007 on-chain, 0.0983993 USDC refunded,
             https://stellar.expert/explorer/public/tx/471932e42f083afc8b1f3e996e2a193b749d53d9034c347602644f5721b757d7
PASS L15 The gateway can receive every asset it accepts (1.9s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no trustline
       now:  trustlines for USDC, PYUSD, USDT0, EURC, USDe
PASS L16 The published packages install and run, and each has a README (8.5s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.17"; 4 of 4 packages have a README

16 of 16 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

stderr | test/security-abuse.test.ts > Abuse protection > Rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/rate-limit.test.ts (3 tests) 217ms
 ✓ test/rpc-proxy.test.ts (5 tests) 243ms
 ✓ test/channel-guard.test.ts (3 tests) 238ms
 ✓ test/security-billing.test.ts (4 tests) 267ms
 ✓ test/security-abuse.test.ts (6 tests) 222ms
 ✓ test/security.test.ts (12 tests) 663ms
 ✓ test/commitment-verification.test.ts (6 tests) 2544ms
   ✓ commitment verification > verifies a burst of commitments with one RPC read  642ms
   ✓ commitment verification > does not cache an RPC failure  914ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  940ms

 Test Files  7 passed (7)
      Tests  39 passed (39)
   Start at  18:46:17
   Duration  5.71s (transform 1.53s, setup 0ms, collect 14.11s, tests 4.39s, environment 6ms, prepare 2.21s)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (mainnet) ===
Gateway: http://127.0.0.1:36665
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS T01 A stranger cannot spend from someone else's channel (9.7s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED; signature for another path: 401
             UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (3.0s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (1.9s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more than the deposit: 400
             COMMITMENT_TOO_FAR_AHEAD; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (1.0s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401 UNAUTHORIZED; close with another key: 401
             UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (0.4s)
       now:  a token contract: 400 UNTRUSTED_CHANNEL_CONTRACT; the channel factory: 400 UNTRUSTED_CHANNEL_CONTRACT; not an address: 400
             INVALID_REQUEST
PASS T06 Nobody can make the gateway pay network fees for other transactions (0.4s)
       now:  sponsor an ordinary payment: 400 UNSUPPORTED_OPERATION; sponsor garbage: 400 INVALID_REQUEST; send it through our paid RPC: 403
             RPC_TX_NOT_ALLOWED; call another RPC method: 403 RPC_METHOD_NOT_ALLOWED
PASS T07 Requests cannot make the gateway fetch internal addresses or run broken input (0.5s)
       now:  cloud metadata as an image: 400 INVALID_REQUEST; a local file as an image: 400 INVALID_REQUEST; negative token limit: 400
             INVALID_REQUEST; no messages: 400 INVALID_REQUEST; not JSON: 400 INVALID_REQUEST
PASS T08 Models with no fixed price, or that the network does not allow, cannot be used (0.2s)
       now:  openrouter/auto: 404 MODEL_NOT_FOUND; an unknown model: 404 MODEL_NOT_FOUND
PASS T09 Public pages and errors reveal no secret (0.7s)
       now:  7 pages searched for secret keys, API keys, database addresses and stack traces
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (1.0s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 7 tools takes a secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted mainnet channel factory CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75.
             Pass --allow-factory CCW (it was asked for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (8.5s)
       now:  billed 72 units, paid 72, the rest was refunded,
             https://stellar.expert/explorer/public/tx/f83284767cfc6fdbeaa591dab4fdff2394df52246cfbba0ad7b4720c7f5ab2ab

12 of 12 checks passed.
```

</details>
