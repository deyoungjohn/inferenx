#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
import { runCli } from "./cli.js";

const repoEnvPath = resolve(__dirname, "../../../.env");
if (existsSync(repoEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(repoEnvPath);
}

runCli(process.argv.slice(2))
  .then((code) => {
    process.exit(code);
  })
  .catch((err) => {
    console.error("Error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
