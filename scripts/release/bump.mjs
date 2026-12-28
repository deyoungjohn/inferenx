/** Sets one version everywhere it is written: pnpm run release:bump 0.1.15 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Usage: pnpm run release:bump <version>, such as 0.1.15");
  process.exit(2);
}
const json = /("version": ")[^"]+(")/g;
const ref = /(inferenx-run@v)\d+\.\d+\.\d+()/g;
const FILES = [
  ...["shared", "sdk-client", "mcp-server", "cli"].map((name) => [`packages/${name}/package.json`, json]),
  ["gemini-extension.json", json],
  ["server.json", json],
  ["python/pyproject.toml", /(^version = ")[^"]+(")/m],
  [".github/actions/inferenx-run/action.yml", /(cli-version:[\s\S]*?default: ")[^"]+(")/],
  [".github/examples/inferenx-pr-review.yml", ref],
  ["docs/guides/github-action.mdx", ref],
  ["packages/web/src/lib/setup.ts", ref],
];
for (const [file, pattern] of FILES) {
  const text = readFileSync(root + file, "utf8");
  const next = text.replace(pattern, `$1${version}$2`);
  if (text.search(pattern) < 0) throw new Error(`${file} holds no version`);
  writeFileSync(root + file, next);
  console.log(`${version}  ${file}`);
}
