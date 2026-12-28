import { Keypair } from "@stellar/stellar-sdk"; import { spawnSync } from "node:child_process"; import { LocalGateway } from "./local.js";
const funder = Keypair.random(); await fetch(`https://friendbot.stellar.org/?addr=${funder.publicKey()}`);
const g = new LocalGateway({ network: "testnet", funder, log: (l) => console.log("  " + l) }); 
await g.start(); console.log((await (await fetch(g.url + "/v1/models")).json() as any).data.length, "models");
const r = spawnSync("npx", ["tsx", "scripts/live-e2e.ts", "--testnet", "--gateway", g.url], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } }); console.log((r.stdout + r.stderr).slice(-1500));
console.log(spawnSync("tail", ["-5", g.logPath], { encoding: "utf8" }).stdout);
await g.stop(); console.log("stopped");
