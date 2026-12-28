# A dispute on Mainnet, from start to refund

What happens when the owner takes the money back without the gateway. Mainnet makes the owner wait 17,280 ledgers, about a day, so this is not part of the timed runs. Channel [`CDMSWQ2X...WMEM`](https://stellar.expert/explorer/public/contract/CDMSWQ2XFJTV7NFZY5P2OKHLZZWXCMMR725PAZR4JY3BLAA627UHWMEM), deposit 0.05 USDC, 101 units billed, 149 units signed.

| Time (UTC) | Step | Transaction |
| :--- | :--- | :--- |
| 27 Dec 2026, 14:17:56 | The owner starts the dispute | [475a7289](https://stellar.expert/explorer/public/tx/475a72896bfb8bceb53e56fd483b798d95eb0493d43ad7c3d9447d84d53ff29e) |
| 27 Dec 2026, 14:32:01 | The gateway notices by itself and collects 149 units | [bbd81177](https://stellar.expert/explorer/public/tx/bbd8117736e620bef634b4b449bf428ee97a007ef2aefab3a56909dda1fcf2e1) |
| 28 Dec 2026, 14:37:22 | After ledger 66235200, the owner takes back 0.0499851 USDC | [9610fbdc](https://stellar.expert/explorer/public/tx/9610fbdc6a72d2a103c4771aa90bb2b9fb3d13db975c376b518e0b267739c8ab) |

The deposit was split exactly: 0.0000149 USDC to the gateway and 0.0499851 USDC back to the owner. The 48 units above the bill are the last step the client had signed for. Newer gateways keep smaller signatures and claim closer to the bill (G02).

Commands: `pnpm cli dispute --session <file> --network mainnet`, and a day later `pnpm cli refund --session <file> --network mainnet`.
