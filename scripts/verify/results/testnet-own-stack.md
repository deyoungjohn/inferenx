# Verification results: testnet

Written by `pnpm run verify --testnet --report` at commit `ccadbaf`, 2026-12-28T12:55:22.369Z. linux x64, 2 CPUs, Node 22.24.0. Total time: 22m 30s.

The gateway was started from this code, with a new Stellar key and models from our hosted gateway, which stood in for OpenRouter because no API key was at hand, and contracts deployed for this run:

- Account that deploys: `GDK4R73LIIEBTJPIWODXJFOUSSEGGQOHMHN5U5N7YWT66WBBIV34QJQX`
- Payment channel (by Stellar): [uploaded, code 3fa539813cd0…](https://stellar.expert/explorer/testnet/tx/23eb11aa17c4405f1875e5ae4a437b68d87838ef565cd141fdbbca3b5af21d81)
- Payment channel factory (by Stellar), code: [uploaded, code 6a46b1b6de41…](https://stellar.expert/explorer/testnet/tx/fe31aeb5dbc4027fc812ed513c4996c4bccbc006f4145401634ddf30cdf12612)
- Payment channel factory (by Stellar): [CAGOAROZTJODHRXM3MTFTZJVR7JCSH6YE7AXIGSRD4R3Z72E2GTHCBXC](https://stellar.expert/explorer/testnet/tx/285da5848f0f07f35c99272e8ae33b345b569395517ed93fa9c994b2eb1716a3)
- Agent wallet: [uploaded, code f86ae2d87e8c…](https://stellar.expert/explorer/testnet/tx/0d22595720cfafa7304bc67da64ad72dee52f9de261a3981c016cc07fd1e29ea)
- Agent wallet factory, code: [uploaded, code 156ed2eff2d0…](https://stellar.expert/explorer/testnet/tx/97b978f944ba41d599ce0e2620b73e0727d0ea6a5e41073566bf134f333cb077)
- Agent wallet factory: [CDC5HJ7MOQ6NR5XUJKONQC2IUAZIGXJR5FKKDEUOPYQ76DSMIQRTXHCY](https://stellar.expert/explorer/testnet/tx/84e006673a29e250e81314d42c77840df16ed3e4b0a101fedff9c1b100644e9a)

| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
| [`agents`](#agents) | Two agents do real work and pay for it | 12 of 12 | 1m 58s | Pass |
| [`features`](#features) | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 5m 03s | Pass |
| [`e2e`](#e2e) | One small agent: open, work, settle, close | 1 of 1 | 42s | Pass |
| [`channel`](#channel) | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 2m 01s | Pass |
| [`wallet`](#wallet) | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 31s | Pass |
| [`images`](#images) | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 20s | Pass |
| [`payments`](#payments) | Real payments to x402 and MPP servers | 5 of 5 | 25s | Pass |
| [`python`](#python) | Python client on a real channel | 6 of 6 | 42s | Pass |
| [`unit`](#unit) | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 158 of 158 | 1m 23s | Pass |
| [`python-unit`](#python-unit) | Python client tests | 21 of 21 | 3s | Pass |
| [`contracts`](#contracts) | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2m 37s | Pass |
| [`adversarial`](#adversarial) | Adversarial suite: every bug we fixed, repeated with injected faults | 45 of 45 | 52s | Pass |
| [`adversarial-live`](#adversarial-live) | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 3m 20s | Pass |
| [`threats-code`](#threats-code) | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 7s | Pass |
| [`threats`](#threats) | Attacks on the deployed gateway and on our client | 12 of 12 | 27s | Pass |

## agents

<details><summary>Two agents do real work and pay for it</summary>

```text
=== Inferenx: two agents at work (testnet) ===
  Gateway   http://127.0.0.1:34489
  Account   GD64ZQX56MYD6YU4FIRFHK2QKYIG5CLSADH56MV346OZB6EEXZF4PGEU
  Funded    by the Testnet faucet, at no cost

1. The Engineer: repairs a broken billing library
  Goal      make all tests pass (now: 3 of 10 tests passed)
  Uses      CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.
  $ inferenx open --deposit 1 --asset XLM
  ✓ The CLI opened a payment channel 1 XLM
    https://stellar.expert/explorer/testnet/tx/dcefd6530e99b154c06a4697b0ce98c28114bf3bafbbd954b870084b2dd20db6
  Proxy     http://127.0.0.1:35809/v1
    paid 0.000006 XLM · 513+37 tokens · receipt verified
  › list_files
    paid 0.0000075 XLM · 557+92 tokens · receipt verified
  › read_file README.md
  › read_file billing.mjs
  › read_file billing.test.mjs
    paid 0.0000646 XLM · 1875+2287 tokens · receipt verified
  ┃ I can see several bugs in `billing.mjs`. Let me fix them all:
  ┃
  ┃ 1. **`tieredCost`**: doesn't subtract `previous` when calculating units in a tier, overcharging
  ┃ 2. **`applyDiscount`**: uses `Math.floor` instead of rounding to nearest cent, and doesn't clamp to 0
  ┃ 3. **`dueDate`**: just adds days to the day field without rolling over months/years
  ┃ 4. **`invoice`**: doesn't default `discountPercent` (0)
  › write_file billing.mjs (35 lines)
    paid 0.0000242 XLM · 2354+28 tokens · receipt verified
  › run_tests
    10 of 10 tests passed
  ✓ The Engineer reached its goal all 10 tests pass, and so do 11 checks it never saw
    paid 0.0000232 XLM · 2090+111 tokens · receipt verified
  ┃ - `tieredCost` did not subtract the lower tier boundary when charging units in each tier
  ┃ - `applyDiscount` used `Math.floor` instead of rounding to the nearest cent
  ┃ - `applyDiscount` did not clamp results at 0
  ┃ - `dueDate` added days to the day field without rolling over months or years
  ┃ - `invoice` did not apply default values for `discountPercent` and `termDays` when missing
  ✓ Every answer came with a signed receipt 5 receipts, all verified
  $ inferenx close
  ✓ The contract paid exactly what the receipts say 0.0001255 XLM, 0.9998745 XLM refunded
    https://stellar.expert/explorer/testnet/tx/78ae3410ead15c0ce5cc9128a58807046cc598007bf1074db7c3bc322fc386aa

2. The Analyst: writes a treasury briefing from live Stellar data
  Goal      state what 100,000 payments cost right now, and what to hold for them
  Uses      an agent wallet contract, and the Inferenx MCP server
  ✓ The owner gave the agent a wallet with limits 2.5 XLM inside, 1 XLM a day, for Inferenx only
    https://stellar.expert/explorer/testnet/tx/08df51f62bec689a6f8b2b70e83d2d0d80f62a1def9b34fe10c5db100b70c802
  ✓ The agent opened a channel from its wallet
    https://stellar.expert/explorer/testnet/tx/1fdcd85e31893356ed5a3e8194998a26b123cfe98fceafd350ecadbcf658d3cf
  ✓ The agent connected over MCP 6 tools: list_models, open_channel, chat, channel_status, top_up,
    close_channel
    paid 0.000008 XLM · 277+259 tokens · receipt verified
  › ledger
    ledger 66233950, closed 2026-12-28T12:33:55Z, 154 transactions
    paid 0.0000134 XLM · 319+509 tokens · receipt verified
  › fees
    p50 100 stroops, p95 3522 stroops, minimum 100 stroops
    paid 0.0000047 XLM · 351+52 tokens · receipt verified
  › xlm_price
    best bid 0.1096840 USDC per XLM
    paid 0.0000134 XLM · 374+479 tokens · receipt verified
  › calculate 100000 * 100 / 10000000
    1
    paid 0.0000182 XLM · 402+705 tokens · receipt verified
  › publish
    accepted: every number matches the data
  ┃ # Stellar Payment Fee Briefing – 100,000 Payments
  ┃
  ┃ **Ledger:** 66233950 (closed 2026-12-28T12:33:55Z)
  ┃
  ┃ - **Typical fee per payment (p50):** 100 stroops
  ┃ - **XLM price (best bid):** 0.1097 USDC per XLM
  ┃
  ┃ **Total fees for 100,000 payments:**
  ┃ - In XLM: 1.0000 XLM
  ┃ - In USDC: 0.1097 USDC
  ┃
  ┃ **Recommendation:** Hold at least 1.5 XLM to cover the estimated fees plus a small buffer for ledger fee
  ┃ variability and future transactions.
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
  ✓ The contract paid exactly what the receipts say 0.0010577 XLM for 6 answers
    https://stellar.expert/explorer/testnet/tx/7fca1085fc5d995f5fa3beb33d6701895235249004d4a83ae89699765dc82c52
  ✓ The owner took the unspent money back 2.4989423 XLM
    https://stellar.expert/explorer/testnet/tx/fca68e2414c15c617e0562599c83af6ae2270a5ed0bb3344861fb52554be92e7

Result
  12 steps proven in 1m 57s. 11 paid answers for 0.0011832 XLM.
  Files     agent-output/testnet
```

</details>

## features

<details><summary>Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio</summary>

```text
=== Inferenx: features (testnet) ===
Gateway: http://127.0.0.1:34489
Funder:  GBPBNN6AEPK67AR42MAFBNXCGLBSFGBH4XUYYZRQCUTDANZZ5BG5BRM4

PASS F01 The CLI lists models, opens a channel with sponsored gas, and shows its state (7.4s)
       now:  channel CBGMA5E3GA6YBSYP4W55EJQC7QPGNZF6PLLREX4L24XE7QZIRMM7F44J,
             https://stellar.expert/explorer/testnet/tx/0ecc6c345a1dc1d8b4f93166b412dc49af10ddbd99a99b93d96c653170aca87a
PASS F02 `chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel (13.2s)
       now:  image of 47304 bytes; billed 10011 units, paid 10011,
             https://stellar.expert/explorer/testnet/tx/619fa9dfa9ef7504c065d0d04f0a1074107e0082b283336cc755d4f60f9dc9fc
PASS F03 `dispute --wait` takes the deposit back without the gateway (44.2s)
       now:  channel CC5X53ZUI5B2N4IQJ3KB6UFEOW6ASHZHQCDNSDRS63HIT2L2KO2GIIDP, refunded in
             https://stellar.expert/explorer/testnet/tx/53bdedb1d64088016b98c755a45eb415931748a9b20d50710425f202c3ce259d
PASS F04 An agent token lets another computer spend from a channel, without the owner's key (10.9s)
       now:  the other computer spent 18 units
PASS F05 `wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet (24.8s)
       now:  wallet CA7PY3OFS7AFJY567GBE2DJRXPHL6TFUJK2NZ4TAUGL7S5P5E5XPUMWJ: 3 of 3 attacks blocked, paused,
             2 XLM returned to its owner
PASS F06 `agent run` opens a new channel after the last one was closed, reads a project and writes a report
         (19.3s)
       now:  report of 222 words names the right value,
             https://stellar.expert/explorer/testnet/tx/64a27b5119ed593ec25ca482339efb086567d739e1351a0cf4d9719b112ab222
PASS F07 `stellar checkout` pays for an answer with one command and closes the channel (15.8s)
       now:  opened, answered and closed in
             https://stellar.expert/explorer/testnet/tx/69a5d738855f060e1f49537e19cd0b20d9b10b459fb788a1c2f1d60ccb36e886
PASS F08 Every accepted asset pays for an answer and is settled on chain (73.8s)
       now:  XLM 8 units, USDC 9 units, EURC 13 units
PASS F09 The official Vercel AI SDK and OpenAI SDK stream paid answers (23.7s)
       now:  AI SDK: 60 words, OpenAI SDK: 60 words, 280 units
PASS F10 The agent plugin opens, chats, draws, reports and closes on its own (13.3s)
       now:  channel CATFGQQJP6VRKNR3DN2U7AAEYU6NUNV6QNB3RTQYKBV24S6XY4SZUPWT, 10011 units; a second channel
             was refused
PASS F11 Google's official A2A client reads the agent card and gets an answer (0.0s)
       now:  reply of 2642 characters with a contextId
PASS F12 The pages that agents discover the gateway by agree with the chain (0.4s)
       now:  agent card, mpp.json, llms.txt and stats all match
PASS F13 Models see images, and the answer is metered (37.5s)
       now:  google/gemma-4-31b-it:free: "Red"
PASS F14 Models hear audio, and the answer is metered (3.1s)
       now:  nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free: "tone"
PASS F15 The shared channel pays exactly what all of these used (8.3s)
       now:  billed 504 units, paid 504,
             https://stellar.expert/explorer/testnet/tx/fe467e78b07ce18ef819ee6815df0c6bef2888faf2dc1226e28ae232027b3ece

15 of 15 checks passed.
```

</details>

## e2e

<details><summary>One small agent: open, work, settle, close</summary>

```text
No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet
GDPULYZ7KWDOQV2ST6NGFYLZ6XHPN3PT6NUWLS3245UZPUBH3NXFRAXK via Friendbot...
=== Inferenx Live E2E (TESTNET) ===
Gateway:   http://127.0.0.1:34489
RPC:       https://soroban-testnet.stellar.org
Funder:    GDPULYZ7KWDOQV2ST6NGFYLZ6XHPN3PT6NUWLS3245UZPUBH3NXFRAXK
Deposit:   1.00 XLM (10000000 units)
Model:     nvidia/nemotron-3.5-super-vl:free
Fallback:  http://127.0.0.1:34489/v1/rpc (enabled)
Factory:   CAGOAROZTJODHRXM3MTFTZJVR7JCSH6YE7AXIGSRD4R3Z72E2GTHCBXC
Asset:     XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
Recipient: GCJ62IFZNQG7ZMRDRLNNSHK6VONBPDRZTUARRFLZXCMGTT6CH4VSUWNE

1. Opening payment channel on-chain & registering with gateway...
   Channel ID: CCBTUKC6LP3D4TJ6EPIGDMUAQKB4CD7UZILOMNLZZUIDXTY6SWBTQUYL
   Contract:   https://stellar.expert/explorer/testnet/contract/CCBTUKC6LP3D4TJ6EPIGDMUAQKB4CD7UZILOMNLZZUIDXTY6SWBTQUYL
   Open Tx:    https://stellar.expert/explorer/testnet/tx/215a4438524202b2c6399a3221ecbf72cc938e5e2375cb033bc746ca224d4d3b

2. The agent works, paying for each answer as it streams...
   Task:        Is Stellar busy right now? Answer in at most two sentences and give the latest ledger number
                and the typical (p50) fee in stroops.
   paid 0.0000041 XLM · 95+152 tokens · 0 mid-stream payments · receipt verified
   › latest_ledger ledger 66234023 with 255 transactions
   paid 0.0000129 XLM · 116+583 tokens · 0 mid-stream payments · receipt verified
   › fee_stats p50 fee 100 stroops, ledgers are 67% full
   paid 0.0000093 XLM · 139+392 tokens · 0 mid-stream payments · receipt verified

--- Model Response ---
No, Stellar is not very busy right now—ledgers are about 67% full with only 255 transactions in the latest
ledger. Latest ledger: 66234023; typical (p50) fee: 100 stroops.
----------------------
   Total:       3 answers, 0.0000263 XLM, 24s

3. Checking channel status...
   Status:      {"status":"OPEN","depositedUnits":"10000000","latestCommittedUnits":"198","balanceUnits":"10000000","tokensMetered":1477}

4. Testing incremental on-chain settle()...
   Dust guard verified: unsettled <$0.01 is below the $2.00 incremental settle floor — settling via
   cooperative close() in Step 5.

5. Executing cooperative close() to settle & refund unspent balance...
   Close Tx:    https://stellar.expert/explorer/testnet/tx/98a175af47d3d68e337604f5df99e1e00606a0f6354f2653306f2f5c435d7160

=== Live TESTNET E2E Complete ===
```

</details>

## channel

<details><summary>Parallel calls, cost limits, top-up and exact close on one channel</summary>

```text
=== Inferenx Live Check (TESTNET) ===
Gateway: http://127.0.0.1:34489
Funder:  GCCTDBPQ46JXTLRAAYYWVXHFGSG6KVBERX5YDDFR2AEUUEUEJG3IHUMD
Deposit: 0.2 XLM
Model:   nvidia/nemotron-3.5-super-vl:free
Channel: CBUPZD7JUE5QEGOEAZLDT3FWNAWI2LKVQ6EVKMMKG3ZW2FIJWZTMAI27
Opened:  https://stellar.expert/explorer/testnet/tx/57fc47be33b6789640dcb3e8b5e2112f3368bf690b69043c8e761c2dca8f6c85

PASS  cost limit too low is refused (0.8s): nothing signed, nothing billed
PASS  single call with verified receipt (3.3s): cost 40 units
PASS  long answer with mid-stream payments (26.9s): 4991 characters, 20 checkpoints
PASS  cost limit stops an answer and explains why (13.3s): cost 102 of 104 units; options: raise_limit,
      continue, use_cheaper_model
PASS  5 parallel calls, one signer (7.7s): 5 of 5 answered
PASS  5 parallel calls, separate signers (13.7s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (22.8s): finished with stop, cost 297 units
PASS  top-up raises the deposit of an open channel (5.5s): 0.25 XLM,
      https://stellar.expert/explorer/testnet/tx/eb6b531c193e8838806647258b430b63727e6301e8fe99503570f8649efc7e2a
PASS  ledger matches receipts (0.4s): 1325 units billed
PASS  close pays exactly what was billed (8.2s): paid 1325 units, refunded 0.2498675 XLM,
      https://stellar.expert/explorer/testnet/tx/586d4b858a810650c1a5517f54a9ff8e2146e74097c2dc63977de78b6d59b3d2

10 of 10 checks passed.
```

</details>

## wallet

<details><summary>Agent wallet: limits, inference, refund without the gateway, withdrawal</summary>

```text
=== Inferenx Agent Wallet Check (TESTNET) ===
Gateway: http://127.0.0.1:34489
Owner:   GBVVPUGHD46TJ6GQBOJHGWP7J2ALMSVRHX3LX5ESAXM7OJQB4R3AAW5R
Amount:  0.15 XLM
Wallet:  CDKMOAZ54TDTCVUXOTT34PMCFGDQWXYVWWV2TF3EEG7LLVOKCRKIWJME
Created: https://stellar.expert/explorer/testnet/tx/cb0ca43676f0a9e3a4aa51b638cea851d10e17fafe457a06ab67612c0790c308

PASS  owner funds the wallet (6.3s): 0.15 XLM,
      https://stellar.expert/explorer/testnet/tx/c83102f853de9547760fbb855beb481abedffe755871ad20b0b5a007f8ed4ff7
PASS  agent cannot break the wallet's rules (0.5s): MerchantNotApproved, PerTxLimitExceeded, ActionNotAllowed
PASS  agent pays for inference and unused funds return to the wallet (13.9s): paid 40 units,
      https://stellar.expert/explorer/testnet/tx/4718c7dfb9a1fc6200d62165a0159245632eec539c5f6d70b708d03f3630121d
PASS  agent recovers a deposit without the gateway (45.1s): 0.05 XLM returned,
      https://stellar.expert/explorer/testnet/tx/9fb2dccacf5ef962a7c0687bc8db3c2ea279b577edf1a1adad7e69b2ec11b1d5
PASS  daily budget is used up on chain (0.5s): 0.1 XLM spent, then DailyBudgetExceeded
PASS  owner can freeze the agent (8.0s): WalletPaused
PASS  owner takes the remaining funds back (6.4s): 0.149996 XLM returned,
      https://stellar.expert/explorer/testnet/tx/b66b02e91e81b4faf87b1e6688ffe2a6f8b16592789d02b92c7a73cb4030246e

7 of 7 checks passed.
```

</details>

## images

<details><summary>Image generation, vision, and taking a deposit back without the gateway</summary>

```text
=== Inferenx Judge Verification (TESTNET · XLM) ===
Gateway: http://127.0.0.1:34489
RPC:     https://soroban-testnet.stellar.org
Funding fresh Testnet account GD2G4GJJKRET6DI2BI6XHYY3U4GI2YO3C3W65TOL4RUD5AHN4UHPPWOI via Friendbot...

[1/2] Opening 1.0 XLM channel for multimodal MPP metering...
  Channel: CC4R6742RYRGD2G7RAYDO26Y4TC4GLQVLAWYCN4YGQGHAZPE55Q4UXRA
  Open Tx: https://stellar.expert/explorer/testnet/tx/c1b81fe43a08ff9ea32b24a8cc9b754dd44a9ee34675127406d3fb930343d33b
  Generating image with inferenx/pixel-canvas:free...
  Saved PNG: /tmp/inferenx-testnet-image.png (26741 bytes)
  Cost:    10000 units ($0.001)
  Receipt: img_ae07860e309346fe verified=true
  Running multimodal vision chat (nvidia/nemotron-3.5-super-vl:free)...
  Vision reply (nvidia/nemotron-3.5-super-vl:free): (stream completed)

[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...
  Close-Start Tx: https://stellar.expert/explorer/testnet/tx/3216959173c56498a7514bf92b5c46fe1c292c3e2efb3509a6ea6eeef96dec62
  [wait 1/30] waiting for refund_waiting_period...
  [wait 2/30] waiting for refund_waiting_period...
  [wait 3/30] waiting for refund_waiting_period...
  [wait 4/30] waiting for refund_waiting_period...
  [wait 5/30] waiting for refund_waiting_period...
  [wait 6/30] waiting for refund_waiting_period...
  [wait 7/30] waiting for refund_waiting_period...
  [wait 8/30] waiting for refund_waiting_period...
  [wait 9/30] waiting for refund_waiting_period...
  Refund Tx:      https://stellar.expert/explorer/testnet/tx/00d3e4c06295de91a4e995c3a38001799d45e95afc80364f339a5d0411cd073c

3 of 3 checks passed.
```

</details>

## payments

<details><summary>Real payments to x402 and MPP servers</summary>

```text
=== Inferenx: x402 and MPP payments (testnet) ===
Gateway: http://127.0.0.1:34489
Funder:  GD4ZRABUCS6KJIIQTQJOGUDWHWTDAUKDRIEES2JWVWB5WNJT5PKUJB4C

PASS P01 An x402 server is paid on chain and hands over its content (3.6s)
       now:  settled by x402.org: 0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/80965faf540ef3b27d06a9b7d1e2406d779cecfee0b1e7a7bc30c812194eb3d2
PASS P02 An official MPP charge server is paid on chain and hands over its content (5.6s)
       now:  0.01 XLM reached the seller,
             https://stellar.expert/explorer/testnet/tx/7ca71415a6dd6b3cb11e99ed737c253ba32192e58388942e9113d4de5ed6cff1
PASS P03 A price above the buyer's limit is refused before anything is signed (0.6s)
       now:  MPP charge price (100000 units) exceeds --max-amount cap (99999 units).
PASS P04 A dry run shows the price and pays nothing (0.6s)
       now:  mpp-charge, 100000 units, nothing paid
PASS P05 One checkout opens a channel, streams an answer, verifies the receipt and closes (7.9s)
       now:  paid 8 units, closed in
             https://stellar.expert/explorer/testnet/tx/73d97a0721e255c434a317980d8fa5177dbd23528710632f7cd3d7322de0b602

5 of 5 checks passed.
```

</details>

## python

<details><summary>Python client on a real channel</summary>

```text
=== Inferenx: Python client (testnet) ===
Gateway: http://127.0.0.1:34489
Funder:  GDEKKBMOUJ2EJX46G5NVSNQFKGGCM3UDCNHOKDGZC5VDDFTFOSMUVRXV

PASS Y01 A plain request is paid for with an agent token (8.2s)
       now:  "ready", receipt verified
PASS Y02 A streamed answer is paid for while it is written (17.1s)
       now:  121 words in 47 events, payment events hidden, receipt verified
PASS Y03 Several requests at once share one channel (2.7s)
       now:  3 answers at once from one client
PASS Y04 A request above its cost limit is refused (0.6s)
       now:  refused: {'message': 'Not started: the cost limit of 1 units does not cover the prompt and a
             short answer, which need about 9 units. Nothing was billed.\nOptions:\n- Send the request again
             with a cost limit of 405 units, which covers an answer of up to 2000 tokens.\n- Shorten the
             prompt.\n- Use a cheaper model. Prices are listed at GET /v1/models.', 'type':
             'invalid_request_error', 'code': 'COST_L
PASS Y05 The channel's key never signs for another host (0.2s)
       now:  refused: InferenxOriginMismatchError
PASS Y06 The contract pays exactly what Python was billed (6.4s)
       now:  billed 285 units, paid 285,
             https://stellar.expert/explorer/testnet/tx/e3b90e856af2464d98dfa31e14bb962aedfbae128c72dabe800e3ae66d56bd73

6 of 6 checks passed.
```

</details>

## unit

<details><summary>Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code</summary>

```text
RUN  v3.2.7 ./packages/shared

 ✓ test/assets.test.ts (4 tests) 3ms
 ✓ test/schemas.test.ts (4 tests) 33ms
 ✓ test/pricing.test.ts (5 tests) 3ms
 ✓ test/agent-token.test.ts (2 tests) 32ms
 ✓ test/receipt.test.ts (3 tests) 41ms
 ✓ test/commitment.test.ts (2 tests) 5ms

 Test Files  6 passed (6)
      Tests  20 passed (20)
   Start at  13:46:33
   Duration  2.30s (transform 145ms, setup 0ms, collect 1.23s, tests 118ms, environment 1ms, prepare 337ms)

 RUN  v3.2.7 ./packages/sdk-client

 ✓ test/checkout-and-wallet.test.ts (16 tests) 76ms
 ✓ test/regressions.test.ts (23 tests) 63472ms
   ✓ parallel calls under realistic latency: stream API > one signer: every call completes  6213ms
   ✓ parallel calls under realistic latency: stream API > separate signers: every call completes  7206ms
   ✓ parallel calls under realistic latency: metered fetch > one signer: every call completes  5697ms
   ✓ parallel calls under realistic latency: metered fetch > separate signers: every call completes  7638ms
   ✓ parallel calls under realistic latency: stream API, expensive model > one signer: every call completes  6042ms
   ✓ parallel calls under realistic latency: stream API, expensive model > separate signers: every call completes  7899ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > one signer: every call completes  6095ms
   ✓ parallel calls under realistic latency: metered fetch, expensive model > separate signers: every call completes  7523ms
   ✓ ten separate signers on an expensive model stay within their default caps  5715ms
   ✓ commit retries > retries transient failures, signing without any RPC call  1178ms
   ✓ commit retries > does not retry a rejected signature, and gives up on a lasting outage  2236ms
 ✓ test/sdk-client.test.ts (4 tests) 200ms
 ✓ test/integrations.test.ts (2 tests) 158ms

 Test Files  4 passed (4)
      Tests  45 passed (45)
   Start at  13:46:36
   Duration  66.30s (transform 435ms, setup 0ms, collect 1.80s, tests 63.91s, environment 1ms, prepare 189ms)

 RUN  v3.2.7 ./packages/mcp-server

 ✓ test/mcp-server.test.ts (1 test) 184ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  13:47:43
   Duration  1.11s (transform 284ms, setup 0ms, collect 750ms, tests 184ms, environment 0ms, prepare 57ms)

 RUN  v3.2.7 ./packages/cli

 ✓ test/plugin-and-agent.test.ts (6 tests) 194ms
 ✓ test/cost-limit.test.ts (12 tests) 308ms
 ✓ test/proxy.test.ts (3 tests) 147ms
 ✓ test/output.test.ts (12 tests) 31ms
 ✓ test/cli.test.ts (3 tests) 103ms
 ✓ test/agent-token-cli.test.ts (1 test) 25ms

 Test Files  6 passed (6)
      Tests  37 passed (37)
   Start at  13:47:45
   Duration  4.22s (transform 455ms, setup 0ms, collect 2.54s, tests 808ms, environment 1ms, prepare 262ms)

 RUN  v3.2.7 ./packages/gateway

 ✓ test/sse-meter.test.ts (3 tests) 195ms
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
    at ./packages/gateway/src/app.ts:1711:22
    at processTicksAndRejections (node:internal/process/task_queues:103:5)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at ./packages/gateway/src/app.ts:299:5
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)
    at cors (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/middleware/cors/index.js:103:3)
    at dispatch (file://./node_modules/.pnpm/hono@4.13.27/node_modules/hono/dist/compose.js:35:11)

 ✓ test/payouts.test.ts (20 tests) 434ms
 ✓ test/sponsor-open.test.ts (4 tests) 80ms
 ✓ test/images.test.ts (5 tests) 67ms
stderr | test/reservations.test.ts > shutdown > does not bill a non-streaming request that never got its answer
[inferenx-gateway] Upstream request failed: DOMException [AbortError]: This operation was aborted
    at new DOMException (node:internal/per_context/domexception:76:18)
    at AbortController.abort (node:internal/abort_controller:504:18)
    at GatewayDrain.drain (./packages/gateway/src/drain.ts:35:54)
    at runNextTicks (node:internal/process/task_queues:64:5)
    at processTimers (node:internal/timers:518:9)
    at ./packages/gateway/test/reservations.test.ts:247:5
    at file://./node_modules/.pnpm/@vitest+runner@3.2.7/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20

 ✓ test/reservations.test.ts (10 tests) 395ms
 ✓ test/discovery.test.ts (3 tests) 39ms
stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Threshold auto-settle on CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA: 25000000 units (tx=tx_CAAAAA)

stdout | test/sweeper.test.ts > Automated Channel Settlement & Dispute Sweeper > sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels
[inferenx-sweeper] Dispute-triggered settle on CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB: 500000 units (tx=tx_CBBBBB)

 ✓ test/sweeper.test.ts (1 test) 27ms
 ✓ test/models.test.ts (3 tests) 5ms
 ✓ test/store.test.ts (2 tests) 26ms
 ✓ test/config.test.ts (4 tests) 21ms

 Test Files  10 passed (10)
      Tests  55 passed (55)
   Start at  13:47:50
   Duration  6.28s (transform 413ms, setup 0ms, collect 3.55s, tests 1.29s, environment 1ms, prepare 440ms)
```

</details>

## python-unit

<details><summary>Python client tests</summary>

```text
.....................
----------------------------------------------------------------------
Ran 21 tests in 1.796s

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
PASS G13 An RPC outage gives a retryable 503, and the SDK retries (0.9s)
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
       now:  reports 0.1.13, read from package.json
PASS M05 An empty INFERENX_GATEWAY_URL means the default gateway (0.0s)
       was:  MCP hosts that pass unset variables as empty text got 'Failed to parse URL'
       now:  requested https://testnet-api.inferenx.incepture.dev/v1/models
PASS S01 Five calls at once on one channel all finish (25.5s)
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
PASS A01 The PR review action finds the diff after the base branch moved on (0.6s)
       was:  it said 'no diff to review' and skipped the review without an error
       now:  the changed line reached the model

45 of 45 checks passed.
```

</details>

## adversarial-live

<details><summary>Adversarial suite: every bug that needs a real gateway and real contracts</summary>

```text
=== Inferenx adversarial verification (testnet) ===

Live checks on testnet
Gateway: http://127.0.0.1:34489
Funder:  GCHC52RDRJ5ZSHIQZXBBCHRIGRG2XNJSGIZJVUE6WVPLG7HUHJBABRGD
Model:   nvidia/nemotron-3.5-super-vl:free
PASS L01 A deposit survives a failed registration: the keys are saved and `register` finishes the job (7.6s)
       was:  the channel was funded on-chain, then the command failed and its only keys were lost
       now:  channel CB7KGUWH4Q4Y2QWTF7XIJNMKK36AGXHLDQNAO45X5CRYY5OJPB4ZCK3C was recovered and registered
PASS L02 Piped output is clean: the answer alone on stdout, and status as valid JSON (5.4s)
       was:  payment messages and colour codes were mixed into output that scripts read
       now:  stdout was exactly "ready"; status parsed as JSON
PASS L03 The local MCP server works with default settings (1.7s)
       was:  the default model was refused on Testnet, and an empty gateway setting broke every call
       now:  version 0.1.13; nvidia/nemotron-3.5-super-vl:free answered for 9 units, receipt verified
PASS L04 Hosted MCP runs a signed call once and closes for the exact bill only (7.0s)
       was:  it accepted a payout of 9,000,000 units for a bill of 12
       now:  replay refused; 9000000 units refused; paid 29 of 29 billed, tx
             9f752152c8bc3d6cdc1e5d0ca5db92e7f880a9d664c0d9925a05536678ad88ad
PASS L05 Closing a closed channel is not an error (0.4s)
       was:  a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE
       now:  Channel CB7KGUWH4Q4Y2QWTF7XIJNMKK36AGXHLDQNAO45X5CRYY5OJPB4ZCK3C is already closed.
PASS L06 Chinese and emoji prompts are covered by what was signed (10.9s)
       was:  they were billed at up to 8 times the signed amount, and the channel could not be closed
       now:  Chinese: billed 50 of 77 signed; emoji: billed 256 of 256 signed
PASS L07 Five equal questions at once all get answers (14.8s)
       was:  parallel calls broke each other's payments; 2 of 5 were answered
       now:  5 of 5 with one signer; 5 of 5 with separate signers
PASS L08 The metered fetch pays during a long answer and hides payment events (23.3s)
       was:  answers for the AI SDK and LangChain stopped at the first payment
       now:  finished with length, 15 payments on the way, no payment events in the output
PASS L09 max_completion_tokens limits the answer and the bill (1.5s)
       was:  a limit of 20 tokens was ignored and 650 were billed
       now:  billed 20 tokens for a limit of 20
PASS L10 A request's cost limit is never passed (5.2s)
       was:  a limit of 60 units ended in a bill of 370
       now:  long emoji prompt with a limit of 49: refused, nothing billed; essay stopped at 36 of 38 units,
             with an explanation
PASS L11 An unknown model gives 404 with JSON (0.0s)
       was:  a made-up free model gave a bare 'Internal Server Error'
       now:  404 MODEL_NOT_FOUND
PASS L12 The same signed request is accepted once (2.1s)
       was:  each repeat was run and billed again
       now:  repeats: 401, 401; the bill stayed at 1039 units
PASS L13 When a stream is dropped, billing stops, and the channel cannot close before that (34.5s)
       was:  the model kept writing after the caller left, and the whole answer was billed
       now:  close refused during the stream; billing ended 0.5 s after the drop, at 28 of about 600 units
PASS L14 The final close pays exactly the bill, and closing twice is safe (8.5s)
       was:  a close paid everything signed so far, not what was used
       now:  billed 1067 units, paid 1067 on-chain, 0.9998933 XLM refunded,
             https://stellar.expert/explorer/testnet/tx/c7a90020518411c2f5bb31b1cc13d0c5de7806fc2e7342991da3a9e6f0b3cbc1
PASS L15 The gateway can receive every asset it accepts (0.2s)
       was:  Testnet USDC and EURC channels could be opened but not closed, because the gateway had no
             trustline
       now:  trustlines for USDC, EURC
PASS L16 The published packages install and run, and each has a README (4.7s)
       was:  `npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description
       now:  npx printed "inferenx 0.1.13"; 4 of 4 packages have a README
PASS L17 A disputed channel pays its bill, and only its bill, without anyone asking for its status (68.4s)
       was:  the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time
       now:  signed 9000000 units, billed 14, settle waits for a larger amount, claimed 14; the rest was
             refunded and the channel is CLOSED

17 of 17 checks passed.
```

</details>

## threats-code

<details><summary>Attacks on the gateway code: forgery, replay, races, theft of fees, leaks</summary>

```text
RUN  v3.2.7 ./packages/gateway

 ✓ test/security.test.ts (12 tests) 183ms
stderr | test/security-round6.test.ts > Round 6 Security Hardening (R6-1 through R6-6) > R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors
[inferenx-gateway] Fee-bumped Factory::open failed: INTERNAL_RPC_SECRET_DETAIL_XYZ

 ✓ test/security-round6.test.ts (6 tests) 46ms
 ✓ test/security-round4.test.ts (4 tests) 123ms
 ✓ test/rpc-proxy.test.ts (5 tests) 51ms
 ✓ test/channel-guard.test.ts (3 tests) 55ms
 ✓ test/commitment-verification.test.ts (6 tests) 1927ms
   ✓ commitment verification > does not cache an RPC failure  907ms
   ✓ POST /v1/channels/:id/commit > answers a retryable 503 while the RPC is down, then accepts the same commitment  920ms
 ✓ test/rate-limit.test.ts (3 tests) 47ms

 Test Files  7 passed (7)
      Tests  39 passed (39)
   Start at  13:54:48
   Duration  6.43s (transform 430ms, setup 0ms, collect 2.94s, tests 2.43s, environment 2ms, prepare 325ms)
```

</details>

## threats

<details><summary>Attacks on the deployed gateway and on our client</summary>

```text
=== Inferenx: attacks (testnet) ===
Gateway: http://127.0.0.1:34489
Funder:  GACELGJK44ULBAFYJGV2WNT3SV2QQVZRNC4BU5GDNVDPVS4P4R5YD47Q

PASS T01 A stranger cannot spend from someone else's channel (7.7s)
       now:  no signature: 401 UNAUTHORIZED; another key: 401 UNAUTHORIZED; changed request: 401 UNAUTHORIZED;
             signature for another path: 401 UNAUTHORIZED; 10 minutes old: 401 UNAUTHORIZED
PASS T02 A captured request cannot be sent again (2.8s)
       now:  second time: 401 UNAUTHORIZED
PASS T03 Forged payments buy nothing (1.7s)
       now:  signed by another key: 401 INVALID_SIGNATURE; raised after signing: 401 INVALID_SIGNATURE; more
             than the deposit: 402 EXCEEDS_DEPOSIT; random bytes: 401 INVALID_SIGNATURE
PASS T04 A channel cannot be hijacked or closed by a stranger (0.9s)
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
PASS T10 The hosted MCP server refuses unsigned payments and never asks for a secret key (0.6s)
       now:  closing with another key: Unauthorized: Invalid channel auth signature; none of 8 tools takes a
             secret
PASS T11 A fake gateway cannot make our client deposit into its own contract (0.1s)
       now:  Security block: 402 challenge requested unallowlisted testnet channel factory
             CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC. Pass --allow-factory CDL (it was asked
             for payment 3 times)
PASS T12 After all attacks, the owner pays only for real answers (4.2s)
       now:  billed 6 units, paid 6, the rest was refunded,
             https://stellar.expert/explorer/testnet/tx/5d6b38b8df8de97fa63e943a3463334f030b8c0d5926ea2667e862ddeeee850f

12 of 12 checks passed.
```

</details>
