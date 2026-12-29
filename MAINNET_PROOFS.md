# Mainnet proofs

**326 of 326 checks passed on Mainnet, on our hosted gateway.** [Full output with transaction links](scripts/verify/results/mainnet.md).

Real payments on Stellar Mainnet, with real money. Every row links to its transaction, so nothing here has to be believed. All times are UTC, December 2026, as recorded by the ledger.

| What it proves | Section |
| :--- | :--- |
| An agent pays only for the tokens it used, in six assets | [1](#1-pay-per-token-in-six-assets) |
| An agent without XLM can open a channel | [2](#2-the-gateway-pays-the-network-fee) |
| The gateway cannot keep a deposit | [3](#3-refunds-without-the-gateway) |
| An agent cannot break the limits of its wallet | [4](#4-an-agent-wallet-that-enforces-its-limits) |
| The same agent pays x402 and MPP sellers | [5](#5-x402-and-mpp-sellers) |
| Images are metered too | [6](#6-images) |
| Other agent frameworks work, and a dropped connection stops the bill | [7](#7-integrations-and-a-dropped-connection) |
| The contracts are the ones in this repository | [8](#8-contracts-and-accounts) |

Newer payments appear by themselves in the [explorer](https://inferenx.incepture.dev/explorer). Full test logs with more transactions are in [`scripts/verify/results`](scripts/verify/results).

## 1. Pay per token, in six assets

Each row is one channel: a deposit, streamed answers paid by signature, and one transaction that pays the bill and returns the rest. 10,000,000 units are one whole unit of the asset.

| Asset | Deposit | Paid | Channel | Opened | Closed |
| :--- | ---: | ---: | :--- | :--- | :--- |
| USDC | 0.20 | 0.0011452 | [`CAVBTV…G6YV`](https://stellar.expert/explorer/public/contract/CAVBTVKN7SQGJESLZWR2BJX3VX532EUBENLN57FBSNI6KAGQOUATG6YV) | [6247eafb](https://stellar.expert/explorer/public/tx/6247eafbec532aa9a1c4ca780b58c790339b7073851e4dfaeb347bfb9641afc7) 27 Dec, 11:14:35 | [6771e1f6](https://stellar.expert/explorer/public/tx/6771e1f6794be34f5c9ceb2147810d697a0069944e5356239dbad934030b3e86) 27 Dec, 11:15:25 |
| XLM | 1.00 | 0.0090831 | [`CBL6XB…3X2J`](https://stellar.expert/explorer/public/contract/CBL6XBJ55UT2ZMZEJOBSWUUPJSXMDZYTXMNNYXNGYMCG4NDU6ZBZ3X2J) | [7b8aeebd](https://stellar.expert/explorer/public/tx/7b8aeebda878565ef9c4e1d8587cadccd7ae0c0ea33134a1b2833f7067d3cd91) 27 Dec, 11:41:30 | [c72e1533](https://stellar.expert/explorer/public/tx/c72e1533f31373abe6b566bd2243d36dc319aa1226890d89a5bec79bf8e75be0) 27 Dec, 11:42:10 |
| EURC | 0.20 | 0.0009602 | [`CC4GDT…P6EM`](https://stellar.expert/explorer/public/contract/CC4GDTYK4U3LQSSACSF3F27EOL2SZKKEISHJO6NEMDZLGLGYOBDLP6EM) | [4a299857](https://stellar.expert/explorer/public/tx/4a2998573325ae27a0c17ef89ddda1e8d2f038128008269b585472bcd1ee55a9) 27 Dec, 11:42:20 | [65e80edd](https://stellar.expert/explorer/public/tx/65e80edde9ed03df0f0197a1ee300a0f1fc4b03aaa7a947225eebe46eb4dab3c) 27 Dec, 11:43:00 |
| PYUSD | 0.50 | 0.0000833 | [`CCTTLW…LWNI`](https://stellar.expert/explorer/public/contract/CCTTLWIRJQBZ2IIWAXWCVRACTHPYIBUCOABYI3ZXWZ5JQ4I63QYWLWNI) | [f52538a8](https://stellar.expert/explorer/public/tx/f52538a8390b970bc8892ea31208cca1fe606301ec96262101d6b54de093de95) 23 Dec, 18:48:25 | [9e902c80](https://stellar.expert/explorer/public/tx/9e902c8025b953a057f1f0fe331de54d96626deea3d12d0e2206bf65d0084eb9) 23 Dec, 18:48:35 |
| USDT0 | 0.50 | 0.0000437 | [`CCFTTI…7GUS`](https://stellar.expert/explorer/public/contract/CCFTTIWT25MTR3QOJ6CALKGWTBXXJEHL7LYQVMMF5ZZGW7YV7V5O7GUS) | [3fb9bca3](https://stellar.expert/explorer/public/tx/3fb9bca3249e4d3fd570c237d196108ba53a8ea2774d7b367f4992ccf981ccce) 23 Dec, 18:51:00 | [874d9ff0](https://stellar.expert/explorer/public/tx/874d9ff0361d46924bb943a4ec9f3749e5dce6ad2de0595364ac5633633874a4) 23 Dec, 18:51:10 |
| USDe | 0.05 | 0.0072100 | [`CAO3BD…2HJ3`](https://stellar.expert/explorer/public/contract/CAO3BDDPSZODMLYCL2MVVQ4US3OCURODVM3CBGWNRQJN3ARKBQM42HJ3) | [233faf83](https://stellar.expert/explorer/public/tx/233faf8394b70ab42d4af2a94a1dced9264701d32d0c7336d282421f56d9a424) 25 Dec, 15:05:07 | [4dc01e45](https://stellar.expert/explorer/public/tx/4dc01e45c669d9fc5a1d289fc6e8ca976e5dfd0056912d60e1850804d8608123) 25 Dec, 15:05:22 |

The first three each paid for a long essay, several short answers and ten answers in parallel. The USDe channel paid for an image.

The PYUSD and USDT0 channels are from 23 December. Closing still paid everything that was signed then, up to 0.0000566 more than the bill. Since then it pays the exact bill.

## 2. The gateway pays the network fee

The agent signs, and the gateway wraps the transaction in a fee bump. The agent spends no XLM.

| Channel | Opened, fee paid by the gateway | Fee | Closed |
| :--- | :--- | ---: | :--- |
| [`CCDTK2…KRRE`](https://stellar.expert/explorer/public/contract/CCDTK2X574N5YAQADXLV52LJXW544GRAKBMJ7WXQPIEGJ5V2TXXWKRRE) | [60b41023](https://stellar.expert/explorer/public/tx/60b41023e55fa7a5517ceab9bf1332840dca128ba7bd46feca251d4f922a1d93) 25 Dec, 19:45:29 | 0.1114848 XLM | [5210a07a](https://stellar.expert/explorer/public/tx/5210a07adbbee3c0d12318a1c38251d230d25d7f442234c1e309c376124f2283) 25 Dec, 19:45:44 |
| [`CAV4TD…ZXUE`](https://stellar.expert/explorer/public/contract/CAV4TDQN7VWIFGBPB7C32PLMT2TNOARTU2TLLSCHCTPBX4EESBVJZXUE) | [24238753](https://stellar.expert/explorer/public/tx/2423875346c0342f1c95f0d532c321724c74b8724c24cedb1797c9f9da736e8d) 25 Dec, 19:55:40 | 0.1114849 XLM | [4a0d8094](https://stellar.expert/explorer/public/tx/4a0d8094fd05ce861c167c3721d271c4c7a0c68d85e518d22454332d03575689) 25 Dec, 19:55:50 |
| [`CD53RF…S6CW`](https://stellar.expert/explorer/public/contract/CD53RF7TRKCGUMOAX3GCWDCJG4AVM6QXW7WIZGQMAYERNNHYUPKQS6CW) | [95cf9c7d](https://stellar.expert/explorer/public/tx/95cf9c7d826ddeb11a8ccee09972f378ed40ca0523491e449b44a48d864778a7) 27 Dec, 17:55:38 | 0.1114849 XLM | [8d5100cc](https://stellar.expert/explorer/public/tx/8d5100cc3725f4947faf5851e802ad8f4941ade21fa61c29eb29d76a7551467b) 27 Dec, 17:56:33 |

## 3. Refunds without the gateway

If the gateway is gone, the owner of a channel starts an exit, waits, and takes back everything that was not signed for. Mainnet channels normally wait 17,280 ledgers, about a day. The short ones used 6 ledgers, to show the whole exit in one test.

| Asset | Deposit | Wait | Channel | Exit started | Refund |
| :--- | ---: | :--- | :--- | :--- | :--- |
| USDC | 0.05 | 17,280 ledgers | [`CDMSWQ…WMEM`](https://stellar.expert/explorer/public/contract/CDMSWQ2XFJTV7NFZY5P2OKHLZZWXCMMR725PAZR4JY3BLAA627UHWMEM) | [475a7289](https://stellar.expert/explorer/public/tx/475a72896bfb8bceb53e56fd483b798d95eb0493d43ad7c3d9447d84d53ff29e) 27 Dec, 14:17:56 | [9610fbdc](https://stellar.expert/explorer/public/tx/9610fbdc6a72d2a103c4771aa90bb2b9fb3d13db975c376b518e0b267739c8ab) 28 Dec, 14:37:22 |
| USDC | 0.02 | 6 ledgers | [`CCHV2N…PATN`](https://stellar.expert/explorer/public/contract/CCHV2NPKC6LNH4F55JN33YGE3P6FK3LHOB4BHA7NAH5T7ZKO3XLKPATN) | [c2103d48](https://stellar.expert/explorer/public/tx/c2103d484b864212b7d4e9ac06c000168b997a42a1b7d22bdc71f28aa3f0ddaf) 27 Dec, 11:40:40 | [fc322a46](https://stellar.expert/explorer/public/tx/fc322a46e64a5fb16845e0e22605e5db32856f72e059bd3dd24155f78a1d08a5) 27 Dec, 11:41:20 |
| USDC | 0.02 | 6 ledgers | [`CCOJKJ…Z7XB`](https://stellar.expert/explorer/public/contract/CCOJKJMRP5LP6YQ77VX7DTVILOPMCSZHI7O2KELSF6WLZNEZQFPIZ7XB) | [b7970201](https://stellar.expert/explorer/public/tx/b7970201d70bebffb88081f479739f9b28353c35a5d224f0a157da56f2e830df) 25 Dec, 13:47:26 | [ea8902b6](https://stellar.expert/explorer/public/tx/ea8902b622806a6cf85ad3670e629372b79056731ca9402a850e08a5aeb0db9f) 25 Dec, 13:48:01 |
| USDe | 0.02 | 6 ledgers | [`CBOSSH…A2PO`](https://stellar.expert/explorer/public/contract/CBOSSH6WA6RCYKHTFQ2POL2JUZTZ5QMGCC7AS3CL2RZU3IYZOCGJA2PO) | [babafb2f](https://stellar.expert/explorer/public/tx/babafb2f59c7148abe776ac2a34c79e6eb3f328e448d0bea48c1d931cb3a2112) 25 Dec, 15:05:37 | [8e07892b](https://stellar.expert/explorer/public/tx/8e07892bd5ac16ef7322f5b52f34784aba1f73fe154341a1d7c2baa8794e51d1) 25 Dec, 15:06:17 |

In the first one the gateway was still owed money. It noticed the exit by itself and [collected 0.0000149 USDC](https://stellar.expert/explorer/public/tx/bbd8117736e620bef634b4b449bf428ee97a007ef2aefab3a56909dda1fcf2e1) at 14:32:01. A day later the owner got the other 0.0499851 back. [The whole story](scripts/verify/results/mainnet-dispute.md).

## 4. An agent wallet that enforces its limits

A smart account holds the budget. The agent has its own key, and the contract decides what that key may do.

| Step | Transaction |
| :--- | :--- |
| The owner creates the wallet [`CC3CO4…BWHU`](https://stellar.expert/explorer/public/contract/CC3CO4KUMIWZDLN42D4IPB2MRAXNB37CBH64657ZF2WOW4DFRD7FBWHU) | [c4032086](https://stellar.expert/explorer/public/tx/c4032086cc6d37e8c4ece5b614b92d093ac58f5a855f582d40e27859a66e01d5) 27 Dec, 12:42:36 |
| The owner puts in 0.15 USDC | [2f7612a9](https://stellar.expert/explorer/public/tx/2f7612a998d98a0662b0c4654c373a8fddfb00d5dd360e1c57ccc3db66e5675d) 27 Dec, 12:42:46 |
| The agent pays 0.0000233 USDC for answers, and the rest of the channel returns to the wallet | [ef225b91](https://stellar.expert/explorer/public/tx/ef225b915ea67c4d1fb40b9161012b76d388e16f933002719db5486f71d28086) 27 Dec, 12:43:11 |
| The agent takes back 0.05 USDC without the gateway | [5e33b030](https://stellar.expert/explorer/public/tx/5e33b030d01a31ee85c1b289abeee9747f1075726fa0fda7c33767366637006e) 27 Dec, 12:46:31 |
| The owner takes out the remaining 0.1499767 USDC | [5a25bbe8](https://stellar.expert/explorer/public/tx/5a25bbe8bd009b1b32c80568619c8512743febda760a740f6cd329fc08deeaf0) 27 Dec, 12:47:01 |

In between, the contract refused the agent five times: a recipient that is not on the list (`MerchantNotApproved`), a payment that is too large (`PerTxLimitExceeded`), another kind of call (`ActionNotAllowed`), more than the daily budget (`DailyBudgetExceeded`), and any payment after the owner froze it (`WalletPaused`). Refused calls cost nothing, so they leave no transaction.

## 5. x402 and MPP sellers

| Seller | Paid | Transaction |
| :--- | ---: | :--- |
| An x402 server | 0.01 XLM | [34e20273](https://stellar.expert/explorer/public/tx/34e20273dc714b17e40b3438317623f36e39ebc7d96e83880cbadf5465f00752) 28 Dec, 16:24:43 |
| An official MPP charge server | 0.01 XLM | [7c3f94c1](https://stellar.expert/explorer/public/tx/7c3f94c1c3a81cce4ce896d2ebccd0aebea3495a5eb4e0e71fe82c87aa649b08) 28 Dec, 16:24:58 |

Both sellers ran on our computer. The payments are real.

## 6. Images

| Asset | Paid | Channel | Opened | Closed |
| :--- | ---: | :--- | :--- | :--- |
| USDC | 0.0072100 | [`CCASSH…OJAF`](https://stellar.expert/explorer/public/contract/CCASSHTP2BGVCEBMFA4EYGB77NCKWWDRQ5ANMSYID2TA2PW4OM52OJAF) | [8fce195a](https://stellar.expert/explorer/public/tx/8fce195ae55c45197ed3a95b1b503a29a261129e8bd4db667e6feb7bfb718a76) 27 Dec, 11:40:05 | [3257ff72](https://stellar.expert/explorer/public/tx/3257ff72fc2e5faf8e6ff45b1532d7e26b99aad0d433515efd883ce6a375ed62) 27 Dec, 11:40:20 |
| USDC | 0.0072100 | [`CBZD3D…2PRI`](https://stellar.expert/explorer/public/contract/CBZD3DPQM5PBCTLPQ45CKV6GZ2EDDDCWMIQUE7PYM67LGNT6D6TU2PRI) | [9c6038ed](https://stellar.expert/explorer/public/tx/9c6038edab91b55f7f65cd30ecdb709cf9dc21bcf3bfaff9539016edd472dde3) 25 Dec, 14:01:01 | [5c76bffa](https://stellar.expert/explorer/public/tx/5c76bffa55e1584e10870a5c6d2068e75b64edbe153643b86b78fa34a2ec1471) 25 Dec, 14:01:16 |
| USDC | 0.0072100 | [`CAJFJZ…SQYD`](https://stellar.expert/explorer/public/contract/CAJFJZH4JSM4PQOLGQJ5I2RPUYB6JZUPRHQZB7QNUPFV6KOACH64SQYD) | [2911154e](https://stellar.expert/explorer/public/tx/2911154e784b8b1accc3662986396908131ad8e735d8816a18af8d80a7140bb0) 25 Dec, 13:43:01 | [629d5a90](https://stellar.expert/explorer/public/tx/629d5a90d7d203e1367abdcaa04d86c4be7050ea5f54257bdae5df4c12470957) 25 Dec, 13:43:16 |

## 7. Integrations, and a dropped connection

One channel, [`CD53RF…S6CW`](https://stellar.expert/explorer/public/contract/CD53RF7TRKCGUMOAX3GCWDCJG4AVM6QXW7WIZGQMAYERNNHYUPKQS6CW), paid for answers in Daydreams, through the local proxy with a password (as a tool on another computer would use it), and in a GitHub Action on a real runner. Together they cost 0.0000190 USDC: [opened](https://stellar.expert/explorer/public/tx/95cf9c7d826ddeb11a8ccee09972f378ed40ca0523491e449b44a48d864778a7), [closed](https://stellar.expert/explorer/public/tx/8d5100cc3725f4947faf5851e802ad8f4941ade21fa61c29eb29d76a7551467b).

On channel [`CDKOS7…XX5L`](https://stellar.expert/explorer/public/contract/CDKOS75E2EYVI6JHQNQUGLL3D4LXGRMOJJA76XSYVXVFW3QP4FTOXX5L) we cut the connection 1.8 seconds into a long essay. The bill was 257 units 3 seconds later, and still 257 after 15 seconds: [opened](https://stellar.expert/explorer/public/tx/2ea760ed7442cf99d386d1c51999698f18ce4de2062a533312fa1d3249712e3f), [closed](https://stellar.expert/explorer/public/tx/4c9237e86e6446cc9414175b3a7870d346722b9b639a6877daca99812fde84ba).

## 8. Contracts and accounts

| What | Where |
| :--- | :--- |
| Channel factory | [`CB6EPA…BJUO`](https://stellar.expert/explorer/public/contract/CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO), [deployed](https://stellar.expert/explorer/public/tx/9f89c48e6c1652741b11fa8619e7ab38f1d259e79c99b05382af82196dd90c3e) 23 Dec, 11:33:11 |
| Channel code | [uploaded](https://stellar.expert/explorer/public/tx/7ca6266b2932b3985c845e7c818fb310f070da191042e9f1c326314a2738127c) 23 Dec, 11:32:51 |
| Agent wallet factory | [`CDFZVZ…4L3D`](https://stellar.expert/explorer/public/contract/CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D) |
| The gateway's account | [`GCCOAGJL3W6CECCTJ5VL3WPWQSPM7WTGRNU2YYREXEVZIRNDM3DFKDKK`](https://stellar.expert/explorer/public/account/GCCOAGJL3W6CECCTJ5VL3WPWQSPM7WTGRNU2YYREXEVZIRNDM3DFKDKK) |
| The test agent's account | [`GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6`](https://stellar.expert/explorer/public/account/GDOMOJIHNCBD753LUC42ALTSGLQHAW23Y245PGOA77BAAOHQLS4GVGN6) |

`pnpm run verify:contracts` rebuilds all four contracts from source and compares them, byte for byte, with what runs on Mainnet and Testnet.

## Look for yourself

No account or key is needed:

```bash
# Every payment that reached the gateway, straight from Stellar
curl -s "https://horizon.stellar.org/accounts/GCCOAGJL3W6CECCTJ5VL3WPWQSPM7WTGRNU2YYREXEVZIRNDM3DFKDKK/operations?limit=200&order=desc"

# Totals and the last 100 transactions, from the gateway
curl -s "https://api.inferenx.incepture.dev/v1/stats"
```
