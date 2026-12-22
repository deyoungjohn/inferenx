import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runStealthAudit } from "../../../scripts/test-stealth.mjs";

describe("Stealth Mode Keyword Guard", () => {
  it("contains zero protected stealth dictionary keywords across repo files", () => {
    const repoRoot = resolve(import.meta.dirname, "../../..");
    const violations = runStealthAudit(repoRoot);
    expect(violations).toEqual([]);
  });
});
