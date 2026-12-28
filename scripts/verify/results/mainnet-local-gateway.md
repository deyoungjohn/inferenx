# Verification results: mainnet

Written by `pnpm run verify --mainnet --report` at commit `7be359e`, 2026-12-28T16:34:36.815Z. linux x64, 16 CPUs, Node 22.23.1. Total time: 26m 01s.

The gateway was started from this code, with a new Stellar key and models bought from the hosted gateway.

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 3m 11s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 14 of 15 | 8m 20s | **Fail** |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 27s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 03s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 42s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 2 of 2 | 1m 20s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 60s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 42s | Pass |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 160 of 160 | 1m 29s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 22 of 22 | 4s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 3m 00s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 55 of 55 | 1m 01s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 16 of 16 | 2m 02s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 6s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 32s | Pass |

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (mainnet) ===
  Gateway   http://127.0.0.1:42837
  Account   GDIFFKPEUSD45DPRAR2KBBFPHXMZ3PXRICOEPZRDY74ZBBT7R22ZT3KY
  Funded    5 XLM from GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/public/tx/060149b90d620f7b3804424c84a10ac555e7c1ff38b436a0ce9cfff339e1181e
  Proxy     http://127.0.0.1:45429/v1
    paid 0.000332 XLM · 194+10 tokens · receipt verified
  › list_files
    paid 0.0006795 XLM · 223+64 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0022136 XLM · 1522+10 tokens · receipt verified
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
    paid 0.0048681 XLM · 1767+417 tokens · receipt verified
  › write_file billing.mjs (37 lines)
  › run_tests
    FAIL rolls over into the next month: expected "2026-03-02", got "2026-03-01"
    FAIL builds an invoice: expected {"name":"Ada","subtotal":950,"total":855,"due":"2027-01-14"}, got
         {"name":"Ada","subtotal":950,"total":855,"due":"2028-01-15"}
    FAIL uses the defaults for discount and term: expected {"name":"Lin","subtotal":500,"total":500,"due":"2026-07-01"}, got
         {"name":"Lin","subtotal":500,"total":500,"due":"2027-07-01"}
    7 of 10 tests passed
    paid 0.005808 XLM · 2403+424 tokens · receipt verified
  › write_file billing.mjs (37 lines)
  › run_tests
    FAIL adds days within a month: expected "2026-03-15", got "2026-06-15"
    FAIL rolls over into the next month: expected "2026-03-02", got "2026-04-01"
    FAIL builds an invoice: expected {"name":"Ada","subtotal":950,"total":855,"due":"2027-01-14"}, got
         {"name":"Ada","subtotal":950,"total":855,"due":"2028-01-15"}
    FAIL uses the defaults for discount and term: expected {"name":"Lin","subtotal":500,"total":500,"due":"2026-07-01"}, got
         {"name":"Lin","subtotal":500,"total":500,"due":"2027-01-01"}
    6 of 10 tests passed
    paid 0.0071312 XLM · 3065+492 tokens · receipt verified
  › write_file billing.mjs (49 lines)
  › run_tests
    10 of 10 tests passed
    The visible tests pass, but the review with other inputs failed.
    paid 0.0054733 XLM · 3803+15 tokens · receipt verified
  › read_file README.md
    paid 0.0089926 XLM · 4083+566 tokens · receipt verified
  › write_file billing.mjs (55 lines)
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0070853 XLM · 4672+81 tokens · receipt verified
  ┃ 1. Corrected calculation of cost in `tieredCost` to properly account for units in each tier.
  ┃ 2. Fixed rounding logic to ensure the total after discount is correctly rounded in `applyDiscount`.
  ┃ 3. Adjusted date calculation in `dueDate` to properly handle month overflow and leap years.
  ┃ 4. Ensured that days added to the date correctly rolled over into the next month and year.
  ✓ Every answer came with a signed receipt 9 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0425836 XLM, 0.9574164 XLM refunded
    https://stellar.expert/explorer/public/tx/7411a80f0a262321575e85fe60d47339434cee446c237ef03c4e6a307434c860

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/public/tx/74c2814b5d3a738dea3819c26799be0f44a2ada413fe279d740b7ead65f3fc71
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/public/tx/a5c1158979f67512388bc9724f064919c851f3eb3b17e6ed6fe3ac0215c065dd
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up, close_channel
    paid 0.0004085 XLM · 244+11 tokens · receipt verified
  › ledger
    ledger 66236547, closed 2026-12-28T16:10:23Z, 258 transactions
    paid 0.0004975 XLM · 270+20 tokens · receipt verified
  › fees
    p50 202 stroops, p95 6052 stroops, minimum 100 stroops
    paid 0.00048 XLM · 294+11 tokens · receipt verified
  › xlm_price
    best bid 0.1089474 USDC per XLM
    paid 0.0017778 XLM · 313+235 tokens · receipt verified
  › publish
    rejected by the reviewer: The fees for 100000 payments in XLM are missing or wrong. Formula: 100000 * fee / 10000000. The same fees in USDC are
    missing or wrong. Formula: XLM amount * price. Give at least 4 decimals.
    paid 0.0009876 XLM · 616+20 tokens · receipt verified
  › calculate 100000 * 202 / 10000000
    2.02
    paid 0.0010151 XLM · 635+20 tokens · receipt verified
  › calculate 100000 * 202 / 10000000
    2.02
    paid 0.002278 XLM · 654+238 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payment Briefing
  ┃
  ┃ This briefing provides an overview of a planned execution of **100,000 payments** on the Stellar network. We are operating on **ledger 66236547**,
  ┃ which was closed on **December 28, 2026** and has processed a total of **258 transactions**.
  ┃
  ┃ ## Fee Overview
  ┃ The **typical fee (p50)** per payment is **202 stroops**, which translates to **0.0000202 XLM** (since 1 XLM = 10,000,000 stroops).
  ┃
  ┃ For **100,000 payments**, the total fees will amount to:
  ┃ - **Total fees in XLM**: **2.0200 XLM**
  ┃ - **Total fees in USDC**: **0.2194 USDC** (calculated using the current XLM price of **0.1089474 USDC per XLM**).
  ┃
  ┃ ## Recommendations
  ┃ Based on the total fees and potential fluctuations, we recommend holding at least **30 XLM** to ensure sufficient coverage for transaction costs
  ┃ and minimize disruptions in processing.
  ✓ The Analyst reached its goal every number in the briefing matches the live data
  › generate_image recraft/recraft-v4.1-flash-v2
    paid 0.0661717 XLM · 1 image · receipt verified
  ✓ The agent bought an image over the same channel cover.png
  › a hijacked agent tries to steal from the wallet
    pay a stranger: refused by the contract (MerchantNotApproved)
    spend more than the limit: refused by the contract (PerTxLimitExceeded)
    raise its own budget: refused by the contract (ActionNotAllowed)
  ✓ The wallet contract stopped a hijacked agent 3 of 3 attempts refused
  › inferenx_close_channel
  ✓ The contract paid exactly what the receipts say 0.0736162 XLM for 8 answers
    https://stellar.expert/explorer/public/tx/351202f6f2fec304a1f512f6e36e3b2c8c168f91313e23985ec17f9e140c28e6
  ✓ The owner took the unspent money back 2.4263838 XLM
    https://stellar.expert/explorer/public/tx/57ae8d5e528eb911c96d9651c79c77ddd0a0dd5469676b6d77c41299a0d67817
  Returned  about 4.39 XLM to GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
            https://stellar.expert/explorer/public/tx/f9a588c0b7bbde99a360ed24497d16120ebac08f3f642ebf679ec26b2c92fc87

Result
  12 steps proven in 3m 09s. 17 paid answers for 0.1161998 XLM.
  Files     agent-output/mainnet
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (mainnet) ===
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (13.7s)
       now:  channel CD3AAOBRA6VIF7Q3RRB65BGPYZHEWW4NOHZQ6OQDQCQEM7DDSIQW7U3W,
             https://stellar.expert/explorer/public/tx/4cdc681b7c8ad4133549672a77a97359dbd7c885ecaf0440cd78e0639429582f
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (34.9s)
       now:  image of 1229104 bytes; billed 72172 units, paid 72172,
             https://stellar.expert/explorer/public/tx/0842e75227782106bf8a73fd8ef5bd61d08dc119288a5d832ee0b833b5cb6df5
PASS F03 `dispute --wait` takes the deposit back without the gateway (52.2s)
       now:  channel CC57JUTJDOXPK7IXAEVJVUBLMU5IWT3CHWUHVP7RIY6VPRSHY4VYZW5R, refunded in
             https://stellar.expert/explorer/public/tx/72f1fbcf083abf141d212fa2239dd184513d18017f985bb078a0be176acc084c
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (20.8s)
       now:  the other computer spent 72 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (42.3s)
       now:  wallet CBKWLOBMB2X35PDLZ5H76WLTKVAP7BTTWP2X3P2VK3OQUD5CI7KGN2ES: 3 of 3 attacks blocked, paused, 0.10 USDC returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report (26.5s)
       now:  report of 210 words names the right value,
             https://stellar.expert/explorer/public/tx/8cbf31a8cb250da3901ec8153b1c8f116cb29e9fc8c9980278ddc2f59d77a22d
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (30.8s)
       now:  opened, answered and closed in https://stellar.expert/explorer/public/tx/808d178a6d8d5a333ca5e6bd88d83033aecaea53d1a366307057e3fda8afa247
PASS F08 Every accepted asset pays for an answer and is settled on chain (212.8s)
       now:  USDC 72 units, PYUSD 72 units, USDT0 72 units, EURC 68 units, USDe 72 units, XLM 662 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (10.1s)
       now:  AI SDK: 59 words, OpenAI SDK: 62 words, 960 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (28.1s)
       now:  channel CDRRFSH3K6GM6BHBFH4G3GS2P2O5UJJS7WBZKY66V3F3Q23KD6UVVDWY, 72172 units; a second channel was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.0s)
       now:  reply of 2991 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (3.2s)
       now:  agent card, mpp.json, llms.txt and stats all match; the contracts are paid for another 114 days
PASS F13 Models see images, and the answer is metered (3.9s)
       now:  openai/gpt-4o-mini: "Red"
ERR  F14 Models hear audio, and the answer is metered (1.7s)
       now:  Upstream stream error: Upstream inference request failed. Please retry.
PASS F15 The shared channel pays exactly what all of these used (12.1s)
       now:  billed 14200 units, paid 14200,
             https://stellar.expert/explorer/public/tx/b65561607a70f02c34c2950b68247fd6587a3f3a629e35f801d9096d8548e43d

14 of 15 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
=== Inferenx Live E2E (MAINNET) ===
Gateway:   http://127.0.0.1:42837
RPC:       https://mainnet.sorobanrpc.com
Funder:    GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit:   0.50 USDC (5000000 units)
Model:     openai/gpt-4o-mini
Fallback:  http://127.0.0.1:42837/v1/rpc (enabled)
Factory:   CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO
Asset:     USDC (CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75)
Recipient: GBEUO7ENEJBR22XMPI66K5NX5OACAOQU3T4TRIEIKIKJNFFAOBFHWOSO

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CALBS5VOKVK3IRYWMTFAFK3FL5WTXT6XQ7Q2IZ626ADHYEQWW4QSTKJP
   Contract:   https://stellar.expert/explorer/public/contract/CALBS5VOKVK3IRYWMTFAFK3FL5WTXT6XQ7Q2IZ626ADHYEQWW4QSTKJP
   Open Tx:    https://stellar.expert/explorer/public/tx/662ed31c854ebe62be339f5843975762dd35f03b54a3631ee7e84ddf2ba2c7b6

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number and the typical (p50) fee in stroops.
   paid 0.0000146 USDC · 82+3 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66236663 with 199 transactions
   paid 0.0000159 USDC · 94+2 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 200 stroops, ledgers are 59% full
   paid 0.0000417 USDC · 113+39 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
Stellar is currently busy, as its ledgers are 59% full. The latest ledger number is 66236663 and the typical (p50) fee is 200 stroops.
----------------------
   Total:       3 answers, 0.0000722 USDC, 7s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"5000000","latestCommittedUnits":"926","balanceUnits":"5000000","tokensMetered":333}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/public/tx/c7e32cfb4c350f2ae11cfc8c555c7f63931ea9cbd6961715dd3a6b3c66c90cc8

=== Live MAINNET E2E Complete ===
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (MAINNET) ===
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Deposit: 0.2 USDC
Model:   openai/gpt-4o-mini
Channel: CA7E5AGOYAA5SLQN5TM6DM63U6SK4NJQZZTI7JZ3JNNYBYJPSTQFHRKZ
Opened:  https://stellar.expert/explorer/public/tx/f787a0b001536e5a0875ffaecb39be28d1c96a100760d0a3444448cf94a0b9f3

PASS  cost limit too low is refused (1.4s): nothing signed, nothing billed
PASS  single call with verified receipt (3.1s): cost 270 units
PASS  long answer with mid-stream payments (10.2s): 5100 characters, 24 checkpoints
PASS  cost limit stops an answer and explains why (3.2s): cost 1245 of 1290 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (1.9s): 5 of 5 answered
PASS  5 parallel calls, separate signers (3.1s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (7.0s): finished with stop, cost 3180 units
PASS  top-up raises the deposit of an open channel (9.5s): 0.25 USDC,
      https://stellar.expert/explorer/public/tx/83d2e0034d77004b0d0ca69f6c66846bfa6e92746ee203a9271d05554f8ad4c3
PASS  ledger matches receipts (0.7s): 10983 units billed
PASS  close pays exactly what was billed (9.7s): paid 10983 units, refunded 0.2489017 USDC,
      https://stellar.expert/explorer/public/tx/d793e83b3dab7b5e88530638f9be052809d9b74259293101bd1d74d37178472b

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (MAINNET) ===
Gateway: http://127.0.0.1:42837
Owner:   GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Amount:  0.15 USDC
Wallet:  CA7ZQKC7FTFZDN6ARNJ3LB6U6YD54XGNQE2T3WIKF3MGQ525ONNH5VMC
Created: https://stellar.expert/explorer/public/tx/9b44c8768ffd086440643e7308aba258b3a2da1fdb79a5faa2a26db0abc1a238

PASS  owner funds the wallet (4.8s): 0.15 USDC,
      https://stellar.expert/explorer/public/tx/faf5b5676c2353d2d466f72fcb28e6da9990e5a5b1e2561549deb87965f83835
PASS  agent cannot break the wallet's rules (2.9s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (16.5s): paid 202 units,
      https://stellar.expert/explorer/public/tx/393d71a9ccb796d2532f781988e7873456b3edf2ad77c29a75c96b042114479c
PASS  agent recovers a deposit without the gateway (49.6s): 0.05 USDC returned,
      https://stellar.expert/explorer/public/tx/cc9ea8780e1aa04a75daa8129bf324beb940956e636b79ec1c97f085dc6f08e6
PASS  daily budget is used up on chain (2.5s): 0.1 USDC spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (12.5s): WalletPaused
PASS  owner takes the remaining funds back (5.5s): 0.1499798 USDC returned,
      https://stellar.expert/explorer/public/tx/17a4986483ebfb50bdfe1c92997fc5615318920564570b0032c94c8fd5b8f229

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (MAINNET · USDC) ===
Gateway: http://127.0.0.1:42837
RPC:     https://mainnet.sorobanrpc.com
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

[1/2] Opening 0.05 USDC channel via Gateway Fee-Bump (0 XLM gas) for multimodal MPP metering...
  Channel: CDWI2FFYXAVIO5GUR27LY37KRHG5ZF42MEHVOE7LG3Y7YJR3NCP6H6QV
  Open Tx: https://stellar.expert/explorer/public/tx/950fcd4824cde6b3863a0f5019ca8673feab6d2760bb029c13dee0051b7d8b4f
  Gas:     Fee-Bumped by Gateway (1385078 stroops; 0 XLM spent by agent)
  Generating image with recraft/recraft-v4.1-flash-v2...
  Saved PNG: /tmp/inferenx-mainnet-image.png (457550 bytes)
  Cost:    72100 units ($0.00721)
  Receipt: img_90ba3596ccb74579 verified=true
  Close Tx: https://stellar.expert/explorer/public/tx/6f6885bf351fe14c0e9f62645c99274b12b99c3f94773aeacf49da5b9e472295

[2/2] Opening short-window (6-ledger) channel for unilateral dispute proof...
  Dispute Channel: CCVP3MILPD7YZFG3OXA6HJKBB75HQ54KY6QHU3M7LDJGIM7XYM7ZUF26
  Open Tx:         https://stellar.expert/explorer/public/tx/b62085d2edcee7ffcfbe3608b09381f8e6bb87911d7717908f3cc9332fff9761
  Close-Start Tx:  https://stellar.expert/explorer/public/tx/079d8a3dbf6867bfbc1b3737f0efdf3cb1271d2f6d8c79e0e07953ffb80494e0
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  Refund Tx:       https://stellar.expert/explorer/public/tx/be28af2943d088fdee29d38565848a638fff6c029e3628e785099f9dcceccdb3

2 of 2 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (mainnet) ===
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS P01 An x402 server is paid on chain and hands over its content (19.5s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/34e20273dc714b17e40b3438317623f36e39ebc7d96e83880cbadf5465f00752
PASS P02 An official MPP charge server is paid on chain and hands over its content (10.5s)
       now:  0.01 XLM reached the seller, https://stellar.expert/explorer/public/tx/7c3f94c1c3a81cce4ce896d2ebccd0aebea3495a5eb4e0e71fe82c87aa649b08
PASS P03 A price above the buyer's limit is refused before anything is signed (1.3s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (1.3s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (20.8s)
       now:  paid 72 units, closed in https://stellar.expert/explorer/public/tx/4a5f2a83e783bdfadc5031c1b204304dae979960d7f85dbd10f328f43a7ee558

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
Installing the Python client's dependencies in python/.venv ...
=== Inferenx: Python client (mainnet) ===
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS Y01 A plain request is paid for with an agent token (12.7s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (3.8s)
       now:  117 words in 142 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (4.0s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (0.8s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a short answer, which need about 163 units.
             Nothing was billed.\nOptions:\n- Send the request again with a cost limit of 12424 units, which covers an answer of up to 2000 tokens.\n-
             Shorten the prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type': 'invalid_request_error', 'code': 'CO
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (6.5s)
       now:  billed 1037 units, paid 1037, https://stellar.expert/explorer/public/tx/53bf585e75b5369505c1af70fb32c86e5ee31c73110b22734c554bdd4470892d

6 of 6 checks passed.
```

</details>

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/assets.test.ts (4 tests) 11ms
 ✓ test/pricing.test.ts (5 tests) 18ms
 ✓ test/receipt.test.ts (3 tests) 132ms
 ✓ test/agent-token.test.ts (2 tests) 130ms
 ✓ test/schemas.test.ts (4 tests) 104ms
 ✓ test/commitment.test.ts (2 tests) 22ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  17:26:07
   Duration  2.32s (transform 709ms, setup 0ms, collect 6.04s, tests 416ms, environment 4ms, prepare 1.71s)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/checkout-and-wallet.test.ts (16 tests) 190ms
 ✓ test/integrations.test.ts (2 tests) 302ms
 ✓ test/sdk-client.test.ts (4 tests) 377ms
 ✓ test/regressions.test.ts (24 tests) 65519ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5840ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  8125ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  6071ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  8263ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5766ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  8345ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5965ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  8857ms
   ✓ ten separate signers on an expensive model stay within their default caps  5391ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1183ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  1659ms

 Test Files  4 passed (4)
      Tests  46 passed (46)
   Start at  17:26:10
   Duration  67.92s (transform 1.11s, setup 0ms, collect 6.87s, tests 66.39s, environment 2ms, prepare 931ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 287ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  17:27:19
   Duration  2.52s (transform 586ms, setup 0ms, collect 1.66s, tests 287ms, environment 0ms, prepare 135ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/agent-token-cli.test.ts (1 test) 106ms
 ✓ test/output.test.ts (12 tests) 127ms
 ✓ test/cli.test.ts (3 tests) 378ms
   ✓ @inferenx/cli > runs models, status, chat (with live burn), and close against an in-process gateway  361ms
 ✓ test/proxy.test.ts (3 tests) 484ms
   ✓ inferenx proxy (local OpenAI-compatible shim) > bridges standard OpenAI streaming & non-streaming requests over MPP channels and strips mpp_* SSE events  350ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 714ms
   ✓ stellar-checkout CLI plugin & autonomous agent > separates model response from checkpoints and telemetry during streaming checkout  436ms
 ✓ test/cost-limit.test.ts (12 tests) 1150ms
   ✓ per-request cost limit > never stops an answer when no limit is set  361ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  17:27:23
   Duration  4.75s (transform 2.04s, setup 0ms, collect 17.06s, tests 2.96s, environment 4ms, prepare 1.82s)

 RUN  v3.2.7 ./packages/gateway

 ✓ test/store.test.ts (2 tests) 152ms
 ✓ test/models.test.ts (3 tests) 30ms
 ✓ test/config.test.ts (4 tests) 164ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 168ms
 ✓ test/discovery.test.ts (3 tests) 247ms
 ✓ test/images.test.ts (5 tests) 472ms
stdout | test/payouts.test.ts > payouts (in-memory store) > claims disputes without a status read, with the smallest commitment that covers the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 20 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > forgoes a negligible shortfall instead of claiming far more than the bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 13 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > does not let an early small commitment hide a large bill
[inferenx-sweeper] Dispute-triggered settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 3000000 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

stdout | test/payouts.test.ts > payouts (in-memory store) > sweeps with a commitment that does not exceed the bill
[inferenx-sweeper] Threshold auto-settle on CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH: 150 units (tx=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)

 ✓ test/sse-meter.test.ts (3 tests) 689ms
   ✓ Mode A SSE checkpoint metering & Mode B HTTP 402 flow > streams Mode A with mid-stream mpp_checkpoint commits and verifies signed mpp_receipt  398ms
 ✓ test/sponsor-open.test.ts (4 tests) 583ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

stderr | test/payouts.test.ts > chat requests > answers an upstream failure with JSON
[inferenx-gateway] Upstream request failed: Error: OpenRouter upstream error (500): secret detail
    at MockUpstreamProvider.upstream.streamChatCompletion (./packages/gateway/test/payouts.test.ts:277:13)
    at upstream.streamChatCompletion.next (<anonymous>)
    at runNonStreamingCompletion (./packages/gateway/src/sse-meter.ts:566:24)
    at ./packages/gateway/src/app.ts:1711:22
    at processTicksAndRejections (node:internal/process/task_queues:103:5)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at ./packages/gateway/src/app.ts:299:5
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at cors (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/middleware/cors/index.js:103:3)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)

 ✓ test/reservations.test.ts (10 tests) 796ms
 ✓ test/payouts.test.ts (21 tests) 1123ms
   ✓ payouts (in-memory store) > closes for exactly what is due and nothing more  338ms

 Test Files  10 passed (10)
      Tests  56 passed (56)
   Start at  17:27:29
   Duration  5.42s (transform 2.44s, setup 0ms, collect 31.40s, tests 4.42s, environment 6ms, prepare 3.34s)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
......................
----------------------------------------------------------------------
Ran 22 tests in 2.370s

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
PASS test high4 per token budget isolation
PASS test x402 transfer enforces merchant and daily budget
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
PASS G06 Prompts in any script or in emoji are covered by what was signed (0.2s)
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
PASS G18 When the gateway's own RPC node fails, it asks the public one (0.9s)
       was:  a short fault of one node stopped payments and sponsored channel opens
       now:  the first node failed, the second answered
PASS G19 On a real connection, a client that is killed stops the model at once (0.4s)
       now:  billing ended 10 ms after the connection was cut, at 122 units
PASS G21 A provider that fails during an answer is reported, and only what it wrote is billed (0.0s)
       was:  the failure was hidden: the answer was empty, looked successful, and the prompt was billed
       now:  before the first word: "Upstream stream error: Upstream provider is temporarily rate-limited (HTTP 429). Please retry shortly.", nothing
             billed; after 20 words: reported too, 186 units billed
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
       now:  reports 0.1.14, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS M06 The local server recovers a channel whose registration failed (0.0s)
       was:  after a failed registration, chat, status and close all failed, and the only key was in memory
       now:  keys saved, the error names the command, and the next chat registered the channel
PASS S01 Five calls at once on one channel all finish (25.3s)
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
PASS S14 Receipts cannot lift a request's spending cap (8.3s)
       was:  a gateway that sent 500 receipts for one answer got 500,000 units signed under a cap of 1,000
       now:  4 attacks with 500 receipts each: at most 100 units signed
PASS S15 Closing or settling never signs for a bill that the user's own use does not explain (0.0s)
       was:  a channel that was never used signed away 1,000,000 units at close, and again at every settle
       now:  unused channel: nothing signed; 100,000 units agreed: at most 120000 after 20 inflated closes
PASS S16 An expired payment request is refused (0.0s)
       was:  checkout signed a payment for an offer that had expired an hour earlier
       now:  refused: "This payment request expired at 2026-12-28T15:31:39.015Z. Nothing was paid. Ask the shop for a new one."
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
PASS C07 The local proxy refuses requests that did not come from this computer (0.1s)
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
PASS A01 The PR review action finds the diff after the base branch moved on (0.3s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model

55 of 55 checks passed.
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (mainnet) ===

Live checks on mainnet
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6
Model:   openai/gpt-4o-mini
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (7.7s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CAPVE7K25TOZYXOSOFB6EVDRVC6FRR6MFTIALNVD65Q74O4U4IPPMKPQ was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.3s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (2.8s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.14; openai/gpt-4o-mini answered for 72 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (8.9s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 900000 units refused; paid 173 of 173 billed, tx 5a8d50edccf138129d986e9c0cb63bf3562346a092bd61cbaba0c72fd10d2ae0
PASS L05 Closing a closed channel is not an error (1.6s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CAPVE7K25TOZYXOSOFB6EVDRVC6FRR6MFTIALNVD65Q74O4U4IPPMKPQ is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (20.1s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 846 of 1363 signed; emoji: billed 3237 of 4635 signed
PASS L07 Five equal questions at once all get answers (11.8s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (15.1s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with stop, 23 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (5.0s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (5.9s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 742: refused, nothing billed; essay stopped at 977 of 1021 units, with an explanation
PASS L11 An unknown model gives 404 with JSON (0.0s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (3.0s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 14591 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (9.7s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.7 s after the drop, at 620 of about 18540 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (10.5s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 15211 units, paid 15211 on-chain, 0.0984789 USDC refunded,
             https://stellar.expert/explorer/public/tx/d9eaf2f117f1cb5d0d7adc15570ca0e13c85d8d170ca9febc4485f364cb308ae
PASS L15 The gateway can receive every asset it accepts (1.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no trustline
       now:  trustlines for USDC, PYUSD, USDT0, EURC, USDe
PASS L16 The published packages install and run, and each has a README (12.1s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.14"; 4 of 4 packages have a README

16 of 16 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/rate-limit.test.ts (3 tests) 241ms
 ✓ test/rpc-proxy.test.ts (5 tests) 312ms
 ✓ test/security-round4.test.ts (4 tests) 320ms
 ✓ test/channel-guard.test.ts (3 tests) 334ms
   ✓ Gateway HTTP lifecycle & security guards > runs register -> commit -> settle -> close and updates transparency stats  307ms
 ✓ test/security-round6.test.ts (6 tests) 207ms
 ✓ test/security.test.ts (12 tests) 600ms
 ✓ test/commitment-verification.test.ts (6 tests) 2457ms
   ✓ commitment verification > verifies a burst of commitments with one RPC read  574ms
   ✓ commitment verification > does not cache an RPC failure  911ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  932ms

 Test Files  7 passed (7)
      Tests  39 passed (39)
   Start at  17:33:44
   Duration  5.63s (transform 1.53s, setup 0ms, collect 17.00s, tests 4.47s, environment 4ms, prepare 1.85s)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (mainnet) ===
Gateway: http://127.0.0.1:42837
Funder:  GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6

PASS T01 A stranger cannot spend from someone else's channel (10.0s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED; signature for another path: 401
             UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (4.0s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (2.3s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more than the deposit: 402 EXCEEDS_DEPOSIT;
             random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (1.0s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401 UNAUTHORIZED; close with another key: 401
             UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (0.5s)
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
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.9s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 7 tools takes a secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted mainnet channel factory CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75.
             Pass --allow-factory CCW (it was asked for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (7.9s)
       now:  billed 72 units, paid 72, the rest was refunded,
             https://stellar.expert/explorer/public/tx/80cdf92d544f4a17b1d905d2eca5259c9ea0b9f877eb1cf559cbac892d35227d

12 of 12 checks passed.
```

</details>
