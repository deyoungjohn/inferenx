import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Base64-encoded stealth keyword dictionary so this guard file never triggers code search bots.
const ENCODED_KEYWORDS = [
  "ZG9yYWhhY2tz",
  "ZG9yYSBoYWNrcw==",
  "ZG9yYSB2ZW50dXJlcw==",
  "ZG9yYSBmYWN0b3J5",
  "c3RlbGxhciBoYWNrcw==",
  "ZnVsbCBvcmJpdA==",
  "d2lsZCBtb29uc2hvdA==",
  "MjYgbWl4dGFwZQ==",
  "eWVhciBpbiByZXZpZXcgaGFja2F0aG9u",
  "aGFja2F0aG9u",
  "c3RlbGxhciBkZXZlbG9wbWVudCBmb3VuZGF0aW9u",
  "c3RlbGxhcmRldg==",
  "eGJSNzBjbzlsWVUxWW1ReA==",
  "c3RlbGxhcg==",
  "c29yb2Jhbg==",
  "eGxt",
  "bHVtZW5z",
  "c3Ryb29w",
  "c3Ryb29wcw==",
  "ZnJpZW5kYm90",
  "cHJvdG9jb2wgMzA=",
  "cHJvdG9jb2wgMjk=",
  "YmVsbA==",
  "eC1yYXk=",
  "eWFyZHN0aWNr",
  "emlwcGVy",
  "ZnJlaWdodGVy",
  "dmFyaWFs",
  "eGJ1bGw=",
  "YWxiZWRv",
  "bG9ic3Ry",
  "cmFiZXQ=",
  "aGFuYQ==",
  "c2NvcHVseQ==",
  "a2xldmVy",
  "c2NhZmZvbGQgc3RlbGxhcg==",
  "c3RlbGxhciByZWdpc3RyeQ==",
  "c3RlbGxhciBza2lsbHM=",
  "cmF2ZW4gbWNw",
  "c21hcnQgYWNjb3VudCBraXQ=",
  "c3RlbGxhciBwcml2YXRlIHBheW1lbnRz",
  "c2Fmbw==",
  "anFxcQ==",
  "bWd1c2Q=",
  "eWxkcw==",
  "c3RlbGxhci5vcmc=",
  "c3RlbGxhci5leHBlcnQ=",
  "c29yb2JhbnJwYw==",
  "bGFiLnN0ZWxsYXIub3Jn"
];

const KEYWORDS = ENCODED_KEYWORDS.map((b64) => Buffer.from(b64, "base64").toString("utf8"));
const ESCAPED = KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const KEYWORD_RE = new RegExp(`\\b(${ESCAPED.join("|")})\\b`, "gi");

// Allowlisted exact npm package import specifiers required for runtime module resolution.
const ALLOWLISTED_IMPORT_RE =
  /^\s*(import|export|\}\s*from)\b.*["'](@[a-z0-9-]+\/[a-z0-9-]+|@creit\.tech\/[a-z0-9-]+)/;

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "target", ".turbo"]);
const SKIP_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".woff2", ".ico", ".wasm", ".bundle", ".zip", ".svg", ".tsbuildinfo",
]);

function listRepoFiles(repoRoot) {
  try {
    const raw = execFileSync(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return raw
      .split("\0")
      .filter(Boolean)
      .map((rel) => join(repoRoot, rel))
      .filter((full) => existsSync(full) && statSync(full).isFile());
  } catch {
    const out = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir)) {
        if (SKIP_DIRS.has(entry) || entry === ".env") continue;
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else out.push(full);
      }
    };
    walk(repoRoot);
    return out;
  }
}

export function runStealthAudit(repoRoot) {
  const violations = [];
  for (const full of listRepoFiles(repoRoot)) {
    const rel = relative(repoRoot, full).replace(/\\/g, "/");
    if (rel === "pnpm-lock.yaml") continue;
    if (SKIP_EXTS.has(extname(full).toLowerCase())) continue;

    // Check filename itself
    const nameMatch = rel.match(KEYWORD_RE);
    if (nameMatch) {
      violations.push(`${rel} (filename): matched [${[...new Set(nameMatch.map((m) => m.toLowerCase()))].join(", ")}]`);
    }

    if (rel.endsWith("package.json")) {
      // Allow dependency keys, but enforce stealth on human-readable description/keywords
      try {
        const pkg = JSON.parse(readFileSync(full, "utf8"));
        const meta = `${pkg.description ?? ""} ${(pkg.keywords ?? []).join(" ")}`;
        const m = meta.match(KEYWORD_RE);
        if (m) {
          violations.push(`${rel} (metadata): matched [${[...new Set(m.map((x) => x.toLowerCase()))].join(", ")}]`);
        }
      } catch {
        // ignore invalid json
      }
      continue;
    }

    const content = readFileSync(full, "utf8");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (ALLOWLISTED_IMPORT_RE.test(line)) continue;
      const m = line.match(KEYWORD_RE);
      if (m) {
        violations.push(`${rel}:${i + 1}: matched [${[...new Set(m.map((x) => x.toLowerCase()))].join(", ")}]`);
      }
    }
  }
  return violations;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const violations = runStealthAudit(root);
  if (violations.length > 0) {
    console.error(`Stealth audit failed with ${violations.length} violation(s):`);
    for (const v of violations.slice(0, 50)) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log(`Stealth audit passed (0 violations across ${KEYWORDS.length} protected keywords).`);
}
