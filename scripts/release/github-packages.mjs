/**
 * Copies our published npm packages to GitHub Packages, so that this repository lists them.
 * GitHub accepts only names under the repository's owner: @inferenx/cli becomes @deyoungjohn/inferenx-cli.
 * The code is the one from npm, unchanged. Only the name, the registry and the top of the README differ.
 *
 *   node scripts/release/github-packages.mjs             publishes; needs NODE_AUTH_TOKEN (done by publish.yml)
 *   node scripts/release/github-packages.mjs --dry-run   only prepares the copies and says where they are
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OWNER = "deyoungjohn";
const REGISTRY = "https://npm.pkg.github.com";
const dryRun = process.argv.includes("--dry-run");
const { version } = JSON.parse(readFileSync(new URL("../../server.json", import.meta.url), "utf8"));
const root = mkdtempSync(join(tmpdir(), "inferenx-github-packages-"));
const npmrc = join(root, ".npmrc");
// npm replaces the variable itself, so the token is never written to disk.
writeFileSync(npmrc, "//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n");
const npm = (args, options) => execFileSync("npm", args, { encoding: "utf8", ...options });

for (const name of ["shared", "sdk-client", "mcp-server", "cli"]) {
  const original = `@inferenx/${name}`;
  const copy = `@${OWNER}/inferenx-${name}`;
  const dir = join(root, name);
  mkdirSync(dir);
  const [{ filename }] = JSON.parse(npm(["pack", `${original}@${version}`, "--json"], { cwd: dir }));
  execFileSync("tar", ["xzf", filename], { cwd: dir });
  const pkg = join(dir, "package");

  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  delete manifest.scripts;
  delete manifest.devDependencies;
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ ...manifest, name: copy, publishConfig: { registry: REGISTRY } }, null, 2));
  const readme = join(pkg, "README.md");
  const note = `> A copy of [\`${original}\`](https://www.npmjs.com/package/${original}). Install that one: \`npm install ${original}\` needs no GitHub account.\n\n`;
  writeFileSync(readme, note + (existsSync(readme) ? readFileSync(readme, "utf8") : ""));

  if (dryRun) {
    console.log(`${copy}@${version} is ready in ${pkg}`);
    continue;
  }
  try {
    npm(["publish", "--registry", REGISTRY, "--userconfig", npmrc], { cwd: pkg, stdio: "pipe" });
    console.log(`Published ${copy}@${version}`);
  } catch (error) {
    // A version can be published once. Running this again is fine.
    if (!/E409|previously published|cannot publish over/i.test(String(error.stderr))) throw new Error(`${copy}: ${error.stderr}`);
    console.log(`${copy}@${version} was there already`);
  }
}
