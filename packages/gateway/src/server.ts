import { existsSync } from "node:fs";
import { resolve } from "node:path";

for (const envPath of [
  resolve(import.meta.dirname, "../../../.env"),
  resolve(import.meta.dirname, "../.env"),
]) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

import { serve } from "@hono/node-server";
import { createGatewayApp } from "./app.js";
import { loadGatewayConfig } from "./config.js";
import { RpcChainChannelService } from "./chain-channel.js";
import { FileBackedChannelStore, RedisChannelStore } from "./store.js";

const config = loadGatewayConfig();
const localDbPath =
  process.env.LOCAL_DB_PATH?.trim() ||
  resolve(import.meta.dirname, "../.data/channels.json");
const store = config.redisUrl
  ? new RedisChannelStore(config.redisUrl)
  : new FileBackedChannelStore(localDbPath);
const chain = new RpcChainChannelService(config);

const app = createGatewayApp({ config, store, chain });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `[inferenx-gateway] Listening on http://localhost:${info.port} (network=${config.network}, factory=${config.channelFactoryContract || "unset"}, recipient=${config.gatewayRecipientPublicKey || "UNSET"})`,
  );
});
