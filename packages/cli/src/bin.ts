#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
import { runCli } from "./cli.js";

const cliArgs = process.argv.slice(2);
const netIdx = cliArgs.findIndex((a) => a === "--network" || a.startsWith("--network="));
const requestedNetwork =
  netIdx === -1
    ? undefined
    : cliArgs[netIdx]!.includes("=")
      ? cliArgs[netIdx]!.split("=")[1]
      : cliArgs[netIdx + 1];

const envFilename = requestedNetwork === "testnet" ? ".env.testnet" : ".env";
const primaryEnvPath = resolve(__dirname, "../../../", envFilename);
const fallbackEnvPath = resolve(__dirname, "../../../.env");
const envPath = existsSync(primaryEnvPath) ? primaryEnvPath : fallbackEnvPath;
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

runCli(cliArgs)
  .then((code) => {
    process.exit(code);
  })
  .catch((err) => {
    console.error("Error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
