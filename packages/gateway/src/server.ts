import { existsSync } from "node:fs";
import { resolve } from "node:path";

const repoEnvPath = resolve(import.meta.dirname, "../../../.env");
if (existsSync(repoEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(repoEnvPath);
}

import { serve } from "@hono/node-server";
import { createGatewayApp } from "./app.js";
import { loadGatewayConfig } from "./config.js";
import { SorobanChannelService } from "./stellar-channel.js";
import { InMemoryChannelStore, RedisChannelStore } from "./store.js";

const config = loadGatewayConfig();
const store = config.redisUrl
  ? new RedisChannelStore(config.redisUrl)
  : new InMemoryChannelStore();
const stellar = new SorobanChannelService(config);

const app = createGatewayApp({ config, store, stellar });

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `[inferenx-gateway] Listening on http://localhost:${info.port} (network=${config.network}, factory=${config.channelFactoryContract || "unset"})`,
  );
});
