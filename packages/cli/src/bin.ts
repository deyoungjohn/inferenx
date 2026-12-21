#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { runCli } from "./cli.js";

const repoEnvPath = resolve(import.meta.dirname, "../../../.env");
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
