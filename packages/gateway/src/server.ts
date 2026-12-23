import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");

const customEnvFile = process.env.INFERENX_ENV_FILE?.trim();
const envCandidates = customEnvFile
  ? [isAbsolute(customEnvFile) ? customEnvFile : resolve(repoRoot, customEnvFile)]
  : [resolve(repoRoot, ".env"), resolve(__dirname, "../.env")];

for (const envPath of envCandidates) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

import { serve } from "@hono/node-server";
import { createGatewayApp } from "./app.js";
import { loadGatewayConfig } from "./config.js";
import { RpcChainChannelService } from "./chain-channel.js";
import { FileBackedChannelStore, RedisChannelStore } from "./store.js";
import { startChannelSweeper } from "./sweeper.js";

const config = loadGatewayConfig();
const localDbPath =
  process.env.LOCAL_DB_PATH?.trim() ||
  resolve(
    __dirname,
    config.network === "testnet" ? "../.data/channels-testnet.json" : "../.data/channels.json",
  );
const store = config.redisUrl
  ? new RedisChannelStore(config.redisUrl, config.network)
  : new FileBackedChannelStore(localDbPath);
const chain = new RpcChainChannelService(config);

const app = createGatewayApp({ config, store, chain });
// R4-6: Bind exclusively to loopback by default so external traffic must pass through Caddy TLS
const hostname = process.env.HOST?.trim() || "127.0.0.1";

const sweeperIntervalMs = Number(process.env.SWEEPER_INTERVAL_MS ?? String(30 * 60 * 1000));
startChannelSweeper({
  config,
  store,
  chain,
  intervalMs: Number.isFinite(sweeperIntervalMs) ? sweeperIntervalMs : 30 * 60 * 1000,
});

serve({ fetch: app.fetch, hostname, port: config.port }, (info) => {
  console.log(
    `[inferenx-gateway] Listening on http://${hostname}:${info.port} (network=${config.network}, factory=${config.channelFactoryContract || "unset"}, recipient=${config.gatewayRecipientPublicKey || "UNSET"})`,
  );
});
