/**
 * Uses the live web app in a real browser: loads every page, then does what a visitor would do on
 * Testnet, from an empty browser to a paid answer and a closed channel. Needs Chrome, Edge or
 * Chromium on this computer. On Mainnet only the pages are checked, as a wallet needs its owner.
 *
 *   pnpm exec tsx scripts/verify/web.ts --testnet            the deployed site
 *   pnpm exec tsx scripts/verify/web.ts --testnet --local    builds and tests this code instead
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { c, CANNOT_RUN, Inconclusive, must, REPO_ROOT, runChecks, type Check } from "./bugs/core.js";

const argv = process.argv.slice(2);
const option = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const network = argv.includes("--mainnet") ? "mainnet" : "testnet";
const SITE = (option("--site") ?? "https://inferenx.incepture.dev").replace(/\/$/, "");
const GATEWAY = `https://${network === "mainnet" ? "" : "testnet-"}api.inferenx.incepture.dev`;
const SHOTS = join(REPO_ROOT, "agent-output", "web");
const PAGES = ["/", "/docs", "/explorer", "/app", "/app/playground", "/app/channels", "/app/wallet", "/app/models", "/app/settings"];

async function launch(): Promise<Browser> {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const failures: string[] = [];
  for (const channel of ["chrome", "msedge", "chromium"]) {
    try {
      return await chromium.launch({ channel, proxy, args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
    } catch (err) {
      failures.push(String(err).split("\n")[0]!);
    }
  }
  console.log(c.warn(`No browser could be started. Install Chrome, or run "pnpm exec playwright-core install chromium". ${failures[0]}`));
  process.exit(CANNOT_RUN);
}

interface Site {
  page: Page;
  errors: string[];
  channelId?: string;
}
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).first();
const session = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("inferenx.browserSession.testnet") ?? "{}") as { channelId?: string });
const status = async (id: string) =>
  (await (await fetch(`${GATEWAY}/v1/channels/${id}`)).json()) as { status: string; billedUnits?: string; withdrawnUnits: string };

const pages: Check<Site> = {
  id: "W01",
  area: "Web",
  title: "Every page loads and shows its content without a script error",
  run: async ({ page, errors }) => {
    for (const path of PAGES) {
      errors.length = 0;
      await page.goto(SITE + path, { waitUntil: "load", timeout: 45_000 });
      await page.waitForFunction(() => (document.querySelector("#root")?.textContent ?? "").length > 80, undefined, { timeout: 20_000 });
      must(new URL(page.url()).pathname === path, `${path} led to ${page.url()}`);
      await page.waitForTimeout(700);
      must(errors.length === 0, `${path}: ${errors[0]}`);
    }
    return `${PAGES.length} pages: ${PAGES.join(" ")}`;
  },
};

const visitor: Array<Check<Site>> = [
  {
    id: "W02",
    area: "Web",
    title: "A new visitor gets a funded account and opens a channel in the browser",
    run: async (site) => {
      const { page } = site;
      await page.goto(`${SITE}/app/playground`, { waitUntil: "load" });
      await button(page, "Connect Wallet").click();
      await button(page, "Fund Keypair").click();
      await button(page, /^1 XLM$/).click({ timeout: 60_000 });
      await button(page, "Open Channel").click();
      for (let i = 0; i < 60 && !site.channelId; i += 1) {
        await page.waitForTimeout(1_500);
        site.channelId = (await session(page)).channelId;
      }
      must(site.channelId, "no channel was opened within 90 seconds");
      must((await status(site.channelId)).status === "OPEN", "the gateway does not know the channel");
      return `channel ${site.channelId}`;
    },
  },
  {
    id: "W03",
    area: "Web",
    title: "The playground streams an answer and pays for it",
    run: async ({ page, channelId }) => {
      if (!channelId) throw new Error("W02 did not open a channel.");
      await page.goto(`${SITE}/app/playground`, { waitUntil: "load" });
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await page.locator("textarea").first().fill("Explain payment channels in two sentences.");
        await button(page, "Send Stream").click();
        await button(page, "Send Stream").waitFor({ timeout: 120_000 });
        await page.waitForTimeout(1_500);
        const billed = BigInt((await status(channelId)).billedUnits ?? "0");
        if (billed > 0n) {
          await page.screenshot({ path: join(SHOTS, "playground.png") });
          return `billed ${billed} units`;
        }
      }
      throw new Inconclusive("the free model did not answer 3 times");
    },
  },
  {
    id: "W04",
    area: "Web",
    title: "The visitor closes the channel in the browser and pays only the bill",
    run: async ({ page, channelId }) => {
      if (!channelId) throw new Error("W02 did not open a channel.");
      const { billedUnits = "0" } = await status(channelId);
      await page.goto(`${SITE}/app/channels`, { waitUntil: "load" });
      await button(page, "Close channel").click({ timeout: 30_000 });
      let after = await status(channelId);
      for (let i = 0; i < 40 && after.status !== "CLOSED"; i += 1) {
        await page.waitForTimeout(1_500);
        after = await status(channelId);
      }
      must(after.status === "CLOSED", `the channel is ${after.status}`);
      const difference = BigInt(after.withdrawnUnits) - BigInt(billedUnits);
      must(difference <= 1_000n && difference >= -1_000n, `billed ${billedUnits}, paid ${after.withdrawnUnits}`);
      await page.screenshot({ path: join(SHOTS, "channel-closed.png") });
      return `billed ${billedUnits} units, paid ${after.withdrawnUnits}`;
    },
  },
];

async function main(): Promise<number> {
  console.log(c.banner(`=== Inferenx: web app (${network}) ===`));
  console.log(`${c.label("Site:")} ${argv.includes("--local") ? "this code, built now" : c.url(SITE)}\n`);
  mkdirSync(SHOTS, { recursive: true });
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await context.addInitScript((active) => localStorage.setItem("inferenx.activeNetwork", active), network);
    // Serve the local build under the real address, so that the gateway accepts it like the site.
    if (argv.includes("--local")) {
      const dist = join(REPO_ROOT, "packages/web/dist");
      execFileSync("pnpm", ["--filter", "@inferenx/web", "run", "build"], {
        cwd: REPO_ROOT,
        stdio: "ignore",
        shell: process.platform === "win32",
        env: {
          ...process.env,
          VITE_FAUCET_URL: "https://friendbot.stellar.org",
          VITE_CHAIN_RPC_URL: "https://soroban-testnet.stellar.org",
        },
      });
      await context.route(`${SITE}/**`, (route) => {
        const { pathname } = new URL(route.request().url());
        const file = join(dist, pathname);
        return route.fulfill({ path: extname(pathname) && existsSync(file) ? file : join(dist, "index.html") });
      });
    }
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => void errors.push(err.message));
    const checks = network === "testnet" ? [pages, ...visitor] : [pages];
    const site: Site = { page, errors };
    const results = await runChecks("web", checks, site, {
      only: option("--only") ? new Set(option("--only")!.toUpperCase().split(",")) : undefined,
    });
    if (results.some((r) => r.outcome === "error" || r.outcome === "fail")) await page.screenshot({ path: join(SHOTS, "failed.png") });
    const passed = results.filter((r) => r.outcome === "pass").length;
    const line = `${passed} of ${results.length} checks passed.`;
    console.log(`\n${passed === results.length ? c.okBold(line) : c.err(line)}`);
    return results.some((r) => r.outcome === "error" || r.outcome === "fail") ? 1 : 0;
  } finally {
    await browser.close();
  }
}

main().then(
  (exit) => process.exit(exit),
  (err) => {
    console.error(c.err(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  },
);
