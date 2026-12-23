#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createInferenxMcpServer } from "./server.js";

const repoEnvPath = resolve(__dirname, "../../../.env");
if (existsSync(repoEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(repoEnvPath);
}

async function main() {
  const { server } = createInferenxMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[inferenx-mcp] Fatal error:", err);
  process.exit(1);
});
