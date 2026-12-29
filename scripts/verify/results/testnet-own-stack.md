# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `74420d2`, 2026-12-29T02:15:32.941Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 22m 35s.

The gateway was started from this code, with a new Stellar key and models from OpenRouter with an API key of the person who ran it, and contracts deployed for this run:

- Account that deploys: `GCBORZ2DUHEFXY7YITKWBDS7GXG74ZD2C2HFJY6VTY76FV6WBVJWGO6Q`
- Payment channel (by Stellar): [uploaded, code 3fa539813cd0…](https://stellar.expert/explorer/testnet/tx/c7ee2be80504dc60c4e6c39fa22d91d673256d73d9484965b1cc81e4c3216d9e)
- Payment channel factory (by Stellar), code: [uploaded, code 6a46b1b6de41…](https://stellar.expert/explorer/testnet/tx/07f01a97577576148fa2e0bcd261cd0bb18275b1299843ec355a105dd4efd5b8)
- Payment channel factory (by Stellar): [CDS3HUP5JTSRGC4SREYRDTKVCTNHGZYKFWGIOISRRTXUP37QC62PITKF](https://stellar.expert/explorer/testnet/tx/d0d219d140f18ba081b2dddffe5122486f1196fb3c239683abfbee78ba7bdaf7)
- Agent wallet: [uploaded, code f86ae2d87e8c…](https://stellar.expert/explorer/testnet/tx/010eb5b1f3d28dce1a397eceea4aaed75a0500a5707e2787bdadb09d14d936a3)
- Agent wallet factory, code: [uploaded, code 156ed2eff2d0…](https://stellar.expert/explorer/testnet/tx/99759887cb5f218f4362bc1e0ce1bdb27a8d3ef1a815da91c3bfd6576e30841a)
- Agent wallet factory: [CAV27BAL6FKGF7YNATFQDS6PQ6QBTB2E2BRT2UGPKTBZXLYME6KQ4IAH](https://stellar.expert/explorer/testnet/tx/08ec2b05cab3c3410145aa2e9018c44362a86788347c4496c5fbb67780317ac4)

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 2m 32s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 5m 18s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 32s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 44s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 24s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 45s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 32s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 49s | Pass |
| [`action`](#action) | GitHub Action: a question, a pull request review and a cost limit | 4 of 4 | 42s | Pass |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 164 of 164 | 1m 22s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 22 of 22 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 69 of 69 | 1m 04s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 4m 14s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 27s | Pass |

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   http://127.0.0.1:41025
  Account   GBZKEG6UCODT23OHUITS4KNKKZJH6KXKHQEHL7CEPM6PNUTKOBCVFG2A
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/0270ca0b35cf38c607d59150e3cec0b631e03d1903d36ef5e35ccca008cf96f9
  Proxy     http://127.0.0.1:41075/v1
    paid 0.0000062 XLM · 513+46 tokens · receipt verified
  › list_files
    paid 0.0000075 XLM · 557+91 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000381 XLM · 1875+964 tokens · receipt verified
  ┃ I can see several bugs. Let me fix them all:
  ┃
  ┃ 1. `tieredCost`: charges entire range instead of units within each tier
  ┃ 2. `applyDiscount`: uses `Math.floor` instead of rounding to nearest, and doesn't guard below zero
  ┃ 3. `dueDate`: just adds days to the day field without month/year rollover
  ┃ 4. `invoice`: missing defaults for `discountPercent` (0) and `termDays` (30)
  › write_file billing.mjs (37 lines)
    paid 0.0000241 XLM · 2354+23 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000227 XLM · 2090+87 tokens · receipt verified
  ┃ 1. tieredCost charged entire ranges instead of units within each tier
  ┃ 2. applyDiscount used floor instead of rounding to nearest and allowed negative totals
  ┃ 3. dueDate added days to the day field without month/year rollover
  ┃ 4. invoice did not apply default discountPercent of 0 and termDays of 30
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0000986 XLM, 0.9999014 XLM refunded
    https://stellar.expert/explorer/testnet/tx/c7cee9ed7e4e4ee1b50259c9f2c3d763af9f15c87cbf5954c6daed362e166df4

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/14ce8baf01eb978fbbba08962ef6547eb1955aa1881433ce59ec5e7a7a2bf8ae
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/16288b2dbef42927ea1053b16867e253e9b49d5c8db96b4c9bf1070a4e7216e0
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up,
    close_channel
    paid 0.0000122 XLM · 277+467 tokens · receipt verified
  › ledger
    ledger 66243548, closed 2026-12-29T01:53:52Z, 135 transactions
    paid 0.0000065 XLM · 319+163 tokens · receipt verified
  › fees
    p50 100 stroops, p95 8617 stroops, minimum 100 stroops
    paid 0.0000127 XLM · 351+452 tokens · receipt verified
  › xlm_price
    best bid 0.1115602 USDC per XLM
    paid 0.0000349 XLM · 374+1554 tokens · receipt verified
  › calculate 100000 * 100 / 10000000
    1
    paid 0.0000482 XLM · 402+2203 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Treasury Briefing: 100,000 Payments
  ┃
  ┃ Based on ledger 66243548, the typical (p50) network fee is 100 stroops per payment. For 100,000 payments,
  ┃ total fees equal 10,000,000 stroops, or 1.0000 XLM. At the best bid of 0.1115602 USDC per XLM, that equals
  ┃ approximately 0.1116 USDC.
  ┃
  ┃ We recommend holding at least 1.0000 XLM to cover transaction fees, plus a buffer for account reserves and
  ┃ failed or retried payments. A prudent starting balance is 2.0000 XLM per funding account, which covers
  ┃ fees with margin and avoids reserve-related failures.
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
  ✓ The contract paid exactly what the receipts say 0.0011145 XLM for 6 answers
    https://stellar.expert/explorer/testnet/tx/c764e5ebf383397794e013f5f83539152f697bd44a76855b6d7cc55602b0b192
  ✓ The owner took the unspent money back 2.4988855 XLM
    https://stellar.expert/explorer/testnet/tx/b42b1536c4907bf959b8f4ad5adbad97cdfc9dce97714e62fb896c4de34f9ca3

Result
  12 steps proven in 2m 31s. 11 paid answers for 0.0012131 XLM.
  Files     agent-output/testnet
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (testnet) ===
Gateway: http://127.0.0.1:41025
Funder:  GATUXY42VXZEOMT37FMME5W3VRMKDGOINKUSQAEZSPI3F2WCXRPOGRVA

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (11.9s)
       now:  channel CAKDE3TZTBL6HJTPWUKYOZ7JSXB275DKVOJIZGQK2WP2TC4AFRKSCGDD,
             https://stellar.expert/explorer/testnet/tx/158803797905dcd1c29b42deb0ed0c799a9ae99fc3a00576adce19e8a37d5957
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (10.9s)
       now:  image of 47304 bytes; billed 10008 units, paid 10008,
             https://stellar.expert/explorer/testnet/tx/bcff3e59b2fd8f30bc10cfac6b2b309189f5a26b1b0c085ede20b658c8798996
PASS F03 `dispute --wait` takes the deposit back without the gateway (45.6s)
       now:  channel CBZWPCGFMID32Z5UHA4J5CR2UGDMCYYJUTGRHDBT5X2XXBVQARAKRINN, refunded in
             https://stellar.expert/explorer/testnet/tx/12e86b183a77361c515dcbf8e17c3479650849f4698b8ba36939bfa58ec9cbb4
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (10.5s)
       now:  the other computer spent 8 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (24.7s)
       now:  wallet CDRTK3AQBOQTP5BXV33VPCMGIQ4PG3AHUT5GODI7KMB4LTDCNFJ52MPS: 3 of 3 attacks blocked, paused,
             2 XLM returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report
         (26.1s)
       now:  report of 201 words names the right value,
             https://stellar.expert/explorer/testnet/tx/032b775b25652c8cd6f6160a68ba6cf3f34f5c3297c4a5eda05e8a7c96627886
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (16.0s)
       now:  opened, answered and closed in
             https://stellar.expert/explorer/testnet/tx/c1097f11dee6fd331e296a11ea31862057417f6d06e761925fe9c769764fd2e2
PASS F08 Every accepted asset pays for an answer and is settled on chain (71.7s)
       now:  XLM 8 units, USDC 12 units, EURC 12 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (21.4s)
       now:  AI SDK: 56 words, OpenAI SDK: 60 words, 279 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (16.0s)
       now:  channel CBCL3QI2TIJLDDAWRO5APKOBVWPDRQATZ6IR4SUI5ETUS3Y57DYMD2XU, 10009 units; a second channel
             was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.0s)
       now:  reply of 2343 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (0.4s)
       now:  agent card, mpp.json, llms.txt and stats all match
PASS F13 Models see images, and the answer is metered (41.5s)
       now:  google/gemma-4-26b-a4b-it:free: "Red"
PASS F14 Models hear audio, and the answer is metered (7.1s)
       now:  nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: "a steady beep"
PASS F15 The shared channel pays exactly what all of these used (4.3s)
       now:  billed 370 units, paid 370,
             https://stellar.expert/explorer/testnet/tx/84543920dc5d2a238e54c8723187aa2a222ad888427d49b970d5f4cf9cc66ef1

15 of 15 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet
GBZWOKZKGB7JJ5BEJRY5TUHD23A3KGSN5HBS7EANA4QWAQ53GIM2JC6C via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   http://127.0.0.1:41025
RPC:       https://soroban-testnet.stellar.org
Funder:    GBZWOKZKGB7JJ5BEJRY5TUHD23A3KGSN5HBS7EANA4QWAQ53GIM2JC6C
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  http://127.0.0.1:41025/v1/rpc (enabled)
Factory:   CDS3HUP5JTSRGC4SREYRDTKVCTNHGZYKFWGIOISRRTXUP37QC62PITKF
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GDTPDBKLYFIQHPNP3JCXKJNNI5JJOB5ZUXT33AJC4KHLEJL4TTWOXQQM

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CBBDNMZDBDLXLLVMH5BBAJ22C3ILEI63ZXAOMFSJJ44QWCEBFMIXBPPL
   Contract:   https://stellar.expert/explorer/testnet/contract/CBBDNMZDBDLXLLVMH5BBAJ22C3ILEI63ZXAOMFSJJ44QWCEBFMIXBPPL
   Open Tx:    https://stellar.expert/explorer/testnet/tx/f5dd0cd290baacbacf2b2540e822c6badee0407e30d5ba2a5eb80261dd8dd04e

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number
                and the typical (p50) fee in stroops.
   paid 0.0000049 XLM · 95+193 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66243633 with 164 transactions
   paid 0.0000037 XLM · 116+122 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 45% full
   paid 0.0000105 XLM · 139+454 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
No, Stellar is not busy right now—ledger 66243633 has 164 transactions and ledgers are 45% full. The typical
(p50) fee is 100 stroops.
----------------------
   Total:       3 answers, 0.0000191 XLM, 13s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"114","balanceUnits":"10000000","tokensMetered":1119}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via
   cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/6e162c9956bd5d4f5cbc7a535e12c16d5705f4440d70ddc35d3599b3ff99a623

=== Live TESTNET E2E Complete ===
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (TESTNET) ===
Gateway: http://127.0.0.1:41025
Funder:  GD2L5B4JCK2IVUDSQVYDH7HWACF2OI6NAVXIUALTSHJMPQN33EUJEWRT
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CDOZTOBZ3KEMSD3QBFCRCPWSUEGLBZLOOOFLBNFKHXSPYLLBPTEM37YH
Opened:  https://stellar.expert/explorer/testnet/tx/c789a10a16bdf9dcc6578afd3fbe583009fdb698c74d49d793b11e9a9715b1ae

PASS  cost limit too low is refused (1.1s): nothing signed, nothing billed
PASS  single call with verified receipt (5.2s): cost 40 units
PASS  long answer with mid-stream payments (27.4s): 4175 characters, 16 checkpoints
PASS  cost limit stops an answer and explains why (11.9s): cost 96 of 98 units; options: raise_limit,
      continue, use_cheaper_model
PASS  5 parallel calls, one signer (6.9s): 5 of 5 answered
PASS  5 parallel calls, separate signers (6.7s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (21.6s): finished with stop, cost 295 units
PASS  top-up raises the deposit of an open channel (5.3s): 0.25 XLM,
      https://stellar.expert/explorer/testnet/tx/12301a38f74df0b79c69c810304cbb5688cca5822eb23778cdfff93f7d64b072
PASS  ledger matches receipts (0.4s): 1293 units billed
PASS  close pays exactly what was billed (5.0s): paid 1293 units, refunded 0.2498707 XLM,
      https://stellar.expert/explorer/testnet/tx/6bafd4a0f6f4bb7ea5b64f8ac6624c91aced6e010d90a87c2241f360d9cadf71

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: http://127.0.0.1:41025
Owner:   GBCU5FKZP3ZXXJSHWAL3D6GBHL3HJ4W3I2HB2HQHDTMBTYJYZB7XDZFX
Amount:  0.15 XLM
Wallet:  CCJ4ERGRA6VP4AXBMYX6AJ3RLKBUWSBK7WKZBZQWJUPXTR3MLLMKBSMD
Created: https://stellar.expert/explorer/testnet/tx/59ca825d77e031f8881daf3e1c04d346dcfd62265603a55b1a28bcddcebd0178

PASS  owner funds the wallet (6.3s): 0.15 XLM,
      https://stellar.expert/explorer/testnet/tx/145dafd235c720be8acab4666e038709adf0f6895d4578645dac2e6edab5ee1a
PASS  agent cannot break the wallet's rules (0.4s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (13.7s): paid 41 units,
      https://stellar.expert/explorer/testnet/tx/044b1f0af615bb2d3e5bd3339f2d7b689bc04fac600a24b8588edebd25e39662
PASS  agent recovers a deposit without the gateway (45.0s): 0.05 XLM returned,
      https://stellar.expert/explorer/testnet/tx/85c460a324ead10d10a7f3631a705a29bfa025d6cb24aa78cd1a25eabc6ed74f
PASS  daily budget is used up on chain (0.4s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (8.0s): WalletPaused
PASS  owner takes the remaining funds back (1.8s): 0.1499959 XLM returned,
      https://stellar.expert/explorer/testnet/tx/7c640fa655c85928b9b03843c6f631e03dcb12b6a9c61ae144e445b0282f2bf5

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: http://127.0.0.1:41025
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GCWTXQPLOJRJUKZAQ2EYLLLM2VFOKUWH5TXL5XD47VXBHBHR65EDTLT4 via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CDZ4W5F7JRLNKJYHSVTNLOE3YRDEI3G23TC6L5G6WYE4LFNXABCMU62Y
  Open Tx: https://stellar.expert/explorer/testnet/tx/5abe85b0983ec1c835dda19792d51f42f97a3b38ba64b5a865e52b84a841bdb4
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_ec5b1dc92b6740ee verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision candidate nvidia/nemotron-3.5-super-vl:free unavailable (Upstream stream error: Upstream provider is
  temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...
  Vision candidate google/gemma-4-26b-a4b-it:free unavailable (Upstream stream error: Upstream provider is
  temporarily unavailable (HTTP 503). Please retry shortly.); trying fallback...
  Running multimodal vision chat (google/gemma-4-31b-it:free)...
  Vision reply (google/gemma-4-31b-it:free): A pale yellow circle sits atop a purple and blue gradient
  background featuring a white grid of squares.

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/0fb14754d30d6b72e229fe78b0c26d066b6b3f781bf7e9f587326ad22402e6e4
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  [wait 9/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/3ed96b05ef61d125f5dc4bd5f250dbce9eb92fb68dec12ac686c0ca619e9bc73

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: http://127.0.0.1:41025
Funder:  GDAIKDYUUPP3NNH6ULCMFZQBAB2RVCAWGRMHZ6RCZ2DBP4V7XSP5MSWP

PASS P01 An x402 server is paid on chain and hands over its content (5.3s)
       now:  settled by x402.org: 0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/df2c6ff58d9d832ad6a82fd83e9eca4053a4b2be6c9a267fa2b3f83edad79fb0
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.2s)
       now:  0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/6d86386b0a523894264f9a2120c544f0bad995c25e4222cbd41397c43f7e6569
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (15.1s)
       now:  paid 11 units, closed in
             https://stellar.expert/explorer/testnet/tx/c13b112091b4d5436fb7d0f2855991a28cdada76c82d60f7cdb444883755cc83

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: http://127.0.0.1:41025
Funder:  GCW4B4YXCXD2BODOV55J7ZEUVEHUWAZQM2LADREYHRS3Q2XASKX4EMTZ

PASS Y01 A plain request is paid for with an agent token (13.8s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (23.3s)
       now:  120 words in 44 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (2.9s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (0.6s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a
             short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again
             with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the
             prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type':
             'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (3.9s)
       now:  billed 292 units, paid 292,
             https://stellar.expert/explorer/testnet/tx/1c1040880985c40cc487f5e18c770d86f00f1d01283678c661b9bea024678321

6 of 6 checks passed.
```

</details>

## action

<details><summary>GitHub Action: a question, a pull request review and a cost limit</summary>

```text
=== Inferenx: GitHub Action (testnet) ===
Gateway: http://127.0.0.1:41025
Funder:  GCX5X3X5QVW7BI4D7L4GWQAUIHR2JPZIXNR7XDLCVZ4QFI7A36XLMNU5

PASS R01 A question is answered, paid for and handed to the next step (12.5s)
       now:  126 characters for 41 units, with @inferenx/cli 0.1.16 from npm
PASS R02 A pull request is reviewed and the review is posted (15.1s)
       now:  "**Correctness bug** - `price.js:1`: `total` now subtracts tax instead of adding it. A func..."
PASS R03 A run cannot cost more than its limit (2.3s)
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

 ✓ test/receipt.test.ts (3 tests) 30ms
 ✓ test/agent-token.test.ts (2 tests) 22ms
 ✓ test/schemas.test.ts (4 tests) 23ms
 ✓ test/commitment.test.ts (2 tests) 5ms
 ✓ test/pricing.test.ts (5 tests) 3ms
 ✓ test/assets.test.ts (4 tests) 3ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  03:08:15
   Duration  2.03s (transform 172ms, setup 0ms, collect 1.13s, tests 85ms, environment 1ms, prepare 263ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/regressions.test.ts (24 tests) 63149ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  5654ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  8142ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5713ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  8276ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  5733ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  8666ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  5754ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  6653ms
   ✓ ten separate signers on an expensive model stay within their default caps  5707ms
   ✓ commit retries > retries transient failures, signing without any RPC call  900ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  1921ms
 ✓ test/sdk-client.test.ts (4 tests) 167ms
 ✓ test/integrations.test.ts (2 tests) 147ms
 ✓ test/checkout-and-wallet.test.ts (16 tests) 65ms

 Test Files  4 passed (4)
      Tests  46 passed (46)
   Start at  03:08:17
   Duration  65.83s (transform 416ms, setup 0ms, collect 1.74s, tests 63.53s, environment 0ms, prepare 193ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 165ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  03:09:24
   Duration  1.03s (transform 278ms, setup 0ms, collect 702ms, tests 165ms, environment 0ms, prepare 50ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/cost-limit.test.ts (12 tests) 291ms
 ✓ test/plugin-and-agent.test.ts (6 tests) 168ms
 ✓ test/proxy.test.ts (3 tests) 133ms
 ✓ test/cli.test.ts (3 tests) 97ms
 ✓ test/output.test.ts (12 tests) 28ms
 ✓ test/agent-token-cli.test.ts (1 test) 22ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  03:09:25
   Duration  3.94s (transform 466ms, setup 0ms, collect 2.39s, tests 739ms, environment 1ms, prepare 251ms)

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

 ✓ test/payouts.test.ts (21 tests) 414ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 390ms
 ✓ test/sse-meter.test.ts (4 tests) 183ms
 ✓ test/sponsor-open.test.ts (4 tests) 71ms
 ✓ test/images.test.ts (5 tests) 68ms
 ✓ test/discovery.test.ts (3 tests) 41ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 29ms
 ✓ test/config.test.ts (4 tests) 25ms
 ✓ test/store.test.ts (2 tests) 26ms
 ✓ test/models.test.ts (6 tests) 7ms

 Test Files  10 passed (10)
      Tests  60 passed (60)
   Start at  03:09:30
   Duration  5.98s (transform 400ms, setup 0ms, collect 3.34s, tests 1.25s, environment 1ms, prepare 448ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
......................
----------------------------------------------------------------------
Ran 22 tests in 2.215s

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
       now:  55 billed: nothing claimed, the gateway bears it; 1,400,000 billed: claimed with the only
             signature there is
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
PASS G18 When the gateway's own RPC node fails, it asks the public one (0.9s)
       was:  a short fault of one node stopped payments and sponsored channel opens
       now:  the first node failed, the second answered
PASS G19 On a real connection, a client that is killed stops the model at once (0.4s)
       now:  billing ended 11 ms after the connection was cut, at 122 units
PASS G21 A provider that fails during an answer is reported, and only what it wrote is billed (0.0s)
       was:  the failure was hidden: the answer was empty, looked successful, and the prompt was billed
       now:  before the first word: "Upstream stream error: Upstream provider is temporarily rate-limited
             (HTTP 429). Please retry shortly.", nothing billed; after 20 words: reported too, 186 units
             billed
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
       was:  a built-in list kept two retired models on offer, and every request to them failed without a
             reason
       now:  only what OpenRouter lists is offered, and the rest is answered with MODEL_NOT_FOUND
PASS G23 Audio is refused by models that charge more for it than for text (0.0s)
       was:  audio was billed at the text price, up to 1,000 times below what the gateway pays
       now:  audio is refused before anything is billed; text, and audio at the text price, go through
PASS G24 A request cannot start a paid web search (0.0s)
       was:  OpenRouter's own tools were passed on, so anyone could search the web at the gateway's expense
       now:  server tools are refused, the caller's own functions go through
PASS S01 Five calls at once on one channel all finish (24.9s)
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
       now:  asked the second node too; when both fail: "Error: Stellar RPC is unavailable: Stellar RPC error
             -32603: could not load the ledger"
PASS S13 A request's cost limit is not used up by what an earlier answer still owes (0.0s)
       was:  after an answer that cost a little more than was signed, the next request with a small limit was
             refused
       now:  the first answer cost 6240 units; the second started and cost 3000 of 3000
PASS S14 Receipts cannot lift a request's spending cap (2.0s)
       was:  a gateway that sent 500 receipts for one answer got 500,000 units signed under a cap of 1,000
       now:  4 attacks with 500 receipts each: at most 100 units signed
PASS S15 Closing or settling never signs for a bill that the user's own use does not explain (0.0s)
       was:  a channel that was never used signed away 1,000,000 units at close, and again at every settle
       now:  unused channel: nothing signed; 100,000 units agreed: at most 120000 after 20 inflated closes
PASS S16 An expired payment request is refused (0.0s)
       was:  checkout signed a payment for an offer that had expired an hour earlier
       now:  refused: "This payment request expired at 2026-12-29T01:10:32.112Z. Nothing was paid. Ask the
             shop for a new one."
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
PASS G28 A sponsored open waits for a Stellar node that is a ledger behind (9.0s)
       was:  a node that had not seen a new account yet made the open fail with 'verify stablecoin balance'
       now:  passed on the second look, and a transaction that really fails is still refused
PASS S18 Trying to close again and again never signs more than one extra quarter (0.0s)
       was:  each `inferenx close` forgot the last one and signed a quarter more: 1,525,877 units where
             400,000 were agreed
       now:  400,000 units agreed, at most 500000 signed after 6 runs of `inferenx close`
PASS S19 An expiry written as a number is understood, and one that is no time is refused (0.0s)
       was:  checkout paid an expired offer when the shop wrote the time in seconds, and any offer with an
             unreadable time
       now:  refused: seconds, an hour ago; milliseconds, an hour ago; not a time; a text with a year; a small
             number
PASS C12 `checkout --method` works like `-X` (0.0s)
       was:  the help lists --method, and the CLI answered 'Unknown option --method'
       now:  both forms send the method
PASS C13 A spending limit that cannot be read stops the command (0.0s)
       was:  `-max-cost-units 5` became part of the prompt and nothing was limited; `abc` gave 'Cannot convert
             abc to a BigInt'
       now:  "Options start with two dashes. Write --max-cost-units, or put text like this in quotes with the
             rest of the prompt. Nothing was done."
PASS A01 The PR review action finds the diff after the base branch moved on (0.5s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model
PASS A02 The PR review action never runs code from the pull request (0.5s)
       was:  it started npx inside the pull request, whose own .npmrc or node_modules could replace our CLI
             and read the token
       now:  npx ran in an empty folder

69 of 69 checks passed.
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: http://127.0.0.1:41025
Funder:  GDRQBJWD3WOQ3LBEASQMG3PCZQ7LR7BPFSBVPPAISMJ6MZXIPBTWHGHH
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (6.4s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CA24TBVRE6FK4TGFXRI7FJOVD2HNEKU6VYUJGTPRXCY6F6SDD2GM7J4O was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (3.2s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (2.3s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.16; nvidia/nemotron-3.5-super-vl:free answered for 9 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (8.6s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 33 of 33 billed, tx
             403c4edd3461dbc6c43105e7c69d18f453314c592a13f1f33caed841f18c7881
PASS L05 Closing a closed channel is not an error (0.8s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CA24TBVRE6FK4TGFXRI7FJOVD2HNEKU6VYUJGTPRXCY6F6SDD2GM7J4O is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (15.9s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (63.6s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (23.9s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 18 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (2.2s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (6.0s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units,
             with an explanation
PASS L11 An unknown model gives 404 with JSON (0.0s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (3.5s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1036 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (30.5s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.4 s after the drop, at 26 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (5.7s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1062 units, paid 1062 on-chain, 0.9998938 XLM refunded,
             https://stellar.expert/explorer/testnet/tx/d3893aa5bd6c68da5854e8f5b9e1ccd7bd7d1b15abcf29da3d3746100f138594
PASS L15 The gateway can receive every asset it accepts (0.1s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no
             trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (2.5s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.16"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (71.7s)
       was:  the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time
       now:  prepaying 9000000 units was refused; signed 211, billed 9, settle waits for a larger amount,
             claimed 14; the rest was refunded and the channel is CLOSED

17 of 17 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/commitment-verification.test.ts (6 tests) 1921ms
   ✓ commitment verification > does not cache an RPC failure  905ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  919ms
 ✓ test/security.test.ts (12 tests) 181ms
 ✓ test/security-round4.test.ts (4 tests) 113ms
 ✓ test/rpc-proxy.test.ts (5 tests) 56ms
 ✓ test/channel-guard.test.ts (3 tests) 59ms
 ✓ test/rate-limit.test.ts (3 tests) 44ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 58ms

 Test Files  7 passed (7)
      Tests  39 passed (39)
   Start at  03:14:59
   Duration  6.37s (transform 448ms, setup 0ms, collect 2.90s, tests 2.43s, environment 1ms, prepare 339ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: http://127.0.0.1:41025
Funder:  GCQQ6LHF2AD3ORQHTPCVE7JKEBGHWFX24DTF4XYMKKHNWJOLCPGN5S7J

PASS T01 A stranger cannot spend from someone else's channel (7.3s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED;
             signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.4s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (1.2s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more
             than the deposit: 400 COMMITMENT_TOO_FAR_AHEAD; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.8s)
       now:  register with a new key: 409 CHANNEL_ALREADY_REGISTERED; close without a signature: 401
             UNAUTHORIZED; close with another key: 401 UNAUTHORIZED; settle with another key: 401 UNAUTHORIZED
PASS T05 Contracts that are not payment channels are not accepted (0.2s)
       now:  a token contract: 400 UNTRUSTED_CHANNEL_CONTRACT; the channel factory: 400
             UNTRUSTED_CHANNEL_CONTRACT; not an address: 400 INVALID_REQUEST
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
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (1.0s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a
             secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory
             CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked
             for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (5.2s)
       now:  billed 6 units, paid 6, the rest was refunded,
             https://stellar.expert/explorer/testnet/tx/577e042fd44c5141590e2daab428d22d2af6cc8cda424ff17bda09c1211c1b1e

12 of 12 checks passed.
```

</details>
