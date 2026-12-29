/** Builds the packages that the scripts import, but only if their source is newer than the last build. */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PACKAGES = ["shared", "gateway", "sdk-client", "mcp-server", "cli"].map((name) => join(ROOT, "packages", name));
const built = (dir) => join(dir, "dist", "index.js");
const newest = (path) =>
  statSync(path).isDirectory() ? Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name)))) : statSync(path).mtimeMs;

const fresh = PACKAGES.every(
  (dir) => existsSync(built(dir)) && statSync(built(dir)).mtimeMs > Math.max(...["src", "package.json", "tsconfig.json"].map((name) => newest(join(dir, name)))),
);
if (!fresh) {
  console.error("Building the packages. This happens only after the code has changed.");
  const { status } = spawnSync("pnpm", ["-r", "--silent", "--filter", "!./packages/web", "run", "build"], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  // The compiler leaves files alone that did not change, and writes files even when it finds mistakes.
  // So the time of the last good build is set here.
  const time = status === 0 ? new Date() : 0;
  for (const dir of PACKAGES) if (existsSync(built(dir))) utimesSync(built(dir), time, time);
  if (status !== 0) process.exit(status ?? 1);
}
