import { describe, expect, it } from "vitest";
import {
  UNITS_PER_UNIT,
  calculateTokenCostUnits,
  ceilDivBigInt,
  estimateWindowCostUnits,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
} from "../src/pricing.js";

describe("pricing math (BigInt 7-decimal units)", () => {
  it("handles zero tokens cleanly", () => {
    expect(calculateTokenCostUnits(0, 0, 15_000_000n, 60_000_000n)).toBe(0n);
    expect(estimateWindowCostUnits(0, 60_000_000n)).toBe(0n);
  });

  it("computes exact cost for 1,000,000 tokens without rounding drift", () => {
    // $1.50/1M input = 15_000_000 units; $6.00/1M output = 60_000_000 units
    const cost = calculateTokenCostUnits(1_000_000, 1_000_000, 15_000_000n, 60_000_000n);
    expect(cost).toBe(75_000_000n);
    expect(formatBaseUnitsToDecimal(cost)).toBe("7.5");
  });

  it("applies ceiling division for sub-unit fractional token costs", () => {
    // 1 token at $0.10/1M (1_000_000 units/1M) = 1 unit exactly
    expect(calculateTokenCostUnits(1, 0, 1_000_000n, 0n)).toBe(1n);
    // 1 token at $0.05/1M (500_000 units/1M) = 0.5 units -> ceils to 1 unit
    expect(calculateTokenCostUnits(1, 0, 500_000n, 0n)).toBe(1n);
    // 64-token streaming window at $10.00/1M (100_000_000 units/1M) = 6,400 units
    expect(estimateWindowCostUnits(64, 100_000_000n)).toBe(6_400n);
  });

  it("rejects negative or non-integer inputs", () => {
    expect(() => calculateTokenCostUnits(-1, 10, 100n, 100n)).toThrow(RangeError);
    expect(() => calculateTokenCostUnits(1.5, 10, 100n, 100n)).toThrow(RangeError);
    expect(() => ceilDivBigInt(10n, 0n)).toThrow(RangeError);
  });

  it("round-trips decimal strings and units without float precision loss", () => {
    expect(parseDecimalToUnits("1")).toBe(UNITS_PER_UNIT);
    expect(parseDecimalToUnits("0.0000001")).toBe(1n);
    expect(parseDecimalToUnits("5.25")).toBe(52_500_000n);
    expect(formatBaseUnitsToDecimal(52_500_000n)).toBe("5.25");
    expect(formatBaseUnitsToDecimal(1n)).toBe("0.0000001");
    expect(() => parseDecimalToUnits("0.12345678")).toThrow(RangeError);
    expect(() => parseDecimalToUnits("-1.0")).toThrow(RangeError);
  });
});
