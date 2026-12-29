/** Options that limit spending work only with these commands. Elsewhere they would be ignored. */
const LIMITS: Record<string, string[]> = {
  "max-cost-units": ["chat", "image", "proxy"],
  "max-delta-units": ["chat", "proxy"],
  "max-spend": ["agent"],
  "max-amount": ["checkout"],
  "max-shortfall-units": ["close"],
  "daily-budget": ["wallet"],
  "max-tx": ["wallet"],
};

const OPTIONS = new Set([
  ...Object.keys(LIMITS),
  ...`agent-secret agent-secret-file allow-asset allow-factory allow-image allow-remote amount api-key aspect-ratio
  asset asset-contract auto-close channel commitment-secret commitment-secret-file cors-origin deposit direct-wasm
  dry-run factory faucet force fund funder-secret funder-secret-file gateway gateway-public-key help host image-url json
  keep-open limit max-attempts max-steps max-tokens merchant merchants method model n network new-channel no-register
  no-sponsored offline out owner-secret owner-secret-file passthrough-mpp planner-model poll-ms port raw recipient resolution
  rpc-url self-gas session source sponsored submitter-secret submitter-secret-file token token-file use-wallet
  verify-limits version wait wait-ledgers wallet wallet-factory wallet-session wasm wasm-hash window-ledgers workspace
  data header request`.split(/\s+/),
]);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Catches `-max-cost-units 5` and pasted long dashes, which would otherwise become part of the prompt. */
export function assertNotAnOption(token: string): void {
  const name = /^(?:-(?!-)|[\u2010-\u2015\u2212])[-\u2010-\u2015\u2212]?([a-z][\w-]+)(?:=.*)?$/i.exec(token)?.[1];
  if (name) throw new Error(`Options start with two dashes. Write --${name}, or put text like this in quotes with the rest of the prompt. Nothing was done.`);
}

/** Reads a limit in base units. A limit that cannot be read must stop the command, not be left out. */
export function unitsOption(flags: Record<string, string | boolean>, name: string): bigint | undefined {
  const raw = flags[name];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new Error(`--${name} needs a whole number of base units, such as 5000 (10000000 units are 1 USDC or 1 XLM)${raw === true ? "" : `, not "${raw}"`}. Nothing was done.`);
  }
  return BigInt(raw);
}

/** An option that is ignored in silence is dangerous when it was meant to limit spending. */
export function assertKnownOptions(command: string, flags: Record<string, unknown>): void {
  for (const name of Object.keys(flags)) {
    const commands = LIMITS[name];
    if (commands && !commands.includes(command)) {
      const own = Object.keys(LIMITS).filter((k) => LIMITS[k]!.includes(command)).map((k) => `--${k}`);
      throw new Error(`--${name} has no effect on \`${command}\`${own.length ? `. Its limits are ${own.join(" and ")}` : ""}. Nothing was done.`);
    }
    if (commands && flags[name] === true) throw new Error(`--${name} needs a value. Nothing was done.`);
    if (OPTIONS.has(name)) continue;
    const close = [...OPTIONS]
      .map((option) => ({ option, score: option.startsWith(name) || name.startsWith(option) ? 1 : distance(name, option) }))
      .sort((a, b) => a.score - b.score)[0]!;
    throw new Error(`Unknown option --${name}.${close.score <= 3 ? ` Did you mean --${close.option}?` : ""} Nothing was done.`);
  }
}
