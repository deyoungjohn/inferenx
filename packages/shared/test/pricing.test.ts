import { describe, expect, it } from "vitest";
import {
  STROOPS_PER_UNIT,
  calculateTokenCostStroops,
  ceilDivBigInt,
  estimateWindowCostStroops,
  formatStroopsToDecimal,
  parseDecimalToStroops,
} from "../src/pricing.js";

describe("pricing math (BigInt 7-decimal stroops)", () => {
  it("handles zero tokens cleanly", () => {
    expect(calculateTokenCostStroops(0, 0, 15_000_000n, 60_000_000n)).toBe(0n);
    expect(estimateWindowCostStroops(0, 60_000_000n)).toBe(0n);
  });

  it("computes exact cost for 1,000,000 tokens without rounding drift", () => {
    // $1.50/1M input = 15_000_000 stroops; $6.00/1M output = 60_000_000 stroops
    const cost = calculateTokenCostStroops(1_000_000, 1_000_000, 15_000_000n, 60_000_000n);
    expect(cost).toBe(75_000_000n);
    expect(formatStroopsToDecimal(cost)).toBe("7.5");
  });

  it("applies ceiling division for sub-stroop fractional token costs", () => {
    // 1 token at $0.10/1M (1_000_000 stroops/1M) = 1 stroop exactly
    expect(calculateTokenCostStroops(1, 0, 1_000_000n, 0n)).toBe(1n);
    // 1 token at $0.05/1M (500_000 stroops/1M) = 0.5 stroops -> ceils to 1 stroop
    expect(calculateTokenCostStroops(1, 0, 500_000n, 0n)).toBe(1n);
    // 64-token streaming window at $10.00/1M (100_000_000 stroops/1M) = 6,400 stroops
    expect(estimateWindowCostStroops(64, 100_000_000n)).toBe(6_400n);
  });

  it("rejects negative or non-integer inputs", () => {
    expect(() => calculateTokenCostStroops(-1, 10, 100n, 100n)).toThrow(RangeError);
    expect(() => calculateTokenCostStroops(1.5, 10, 100n, 100n)).toThrow(RangeError);
    expect(() => ceilDivBigInt(10n, 0n)).toThrow(RangeError);
  });

  it("round-trips decimal strings and stroops without float precision loss", () => {
    expect(parseDecimalToStroops("1")).toBe(STROOPS_PER_UNIT);
    expect(parseDecimalToStroops("0.0000001")).toBe(1n);
    expect(parseDecimalToStroops("5.25")).toBe(52_500_000n);
    expect(formatStroopsToDecimal(52_500_000n)).toBe("5.25");
    expect(formatStroopsToDecimal(1n)).toBe("0.0000001");
    expect(() => parseDecimalToStroops("0.12345678")).toThrow(RangeError);
    expect(() => parseDecimalToStroops("-1.0")).toThrow(RangeError);
  });
});
