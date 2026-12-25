/**
 * Integer-exact Stellar SEP-41 pricing math (7 decimal places: 1 USDC = 10_000_000n units).
 * Zero floating-point arithmetic is used in any billing or commitment calculation.
 */

export const UNITS_DECIMALS = 7;
export const UNITS_PER_UNIT = 10_000_000n;
export const TOKENS_PER_MILLION = 1_000_000n;

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer, received: ${value}`);
  }
}

function assertNonNegativeBigInt(value: bigint, label: string): void {
  if (value < 0n) {
    throw new RangeError(`${label} must be a non-negative bigint, received: ${value}`);
  }
}

/**
 * Ceiling division for non-negative bigints: ceil(numerator / denominator).
 */
export function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  assertNonNegativeBigInt(numerator, "numerator");
  if (denominator <= 0n) {
    throw new RangeError(`denominator must be positive, received: ${denominator}`);
  }
  if (numerator === 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

/**
 * Computes exact total inference cost in 7-decimal SEP-41 base units (units)
 * using ceiling division independently on prompt and completion tokens.
 */
export function calculateTokenCostUnits(
  promptTokens: number,
  completionTokens: number,
  inputPriceUnitsPer1M: bigint,
  outputPriceUnitsPer1M: bigint,
): bigint {
  assertNonNegativeInteger(promptTokens, "promptTokens");
  assertNonNegativeInteger(completionTokens, "completionTokens");
  assertNonNegativeBigInt(inputPriceUnitsPer1M, "inputPriceUnitsPer1M");
  assertNonNegativeBigInt(outputPriceUnitsPer1M, "outputPriceUnitsPer1M");

  const inputCost = ceilDivBigInt(
    BigInt(promptTokens) * inputPriceUnitsPer1M,
    TOKENS_PER_MILLION,
  );
  const outputCost = ceilDivBigInt(
    BigInt(completionTokens) * outputPriceUnitsPer1M,
    TOKENS_PER_MILLION,
  );

  return inputCost + outputCost;
}

/**
 * Computes exact total image generation cost in 7-decimal SEP-41 base units.
 */
export function calculateImageCostUnits(
  imageCount: number,
  priceUnitsPerImage: bigint,
): bigint {
  assertNonNegativeInteger(imageCount, "imageCount");
  assertNonNegativeBigInt(priceUnitsPerImage, "priceUnitsPerImage");
  return BigInt(imageCount) * priceUnitsPerImage;
}

/**
 * Converts a non-negative USD decimal amount (e.g. 0.007 or "0.00612") into exact
 * 7-decimal SEP-41 base units, rounding up so the gateway never under-bills.
 */
export function usdToBaseUnits(
  usdAmount: number | string,
  markupBps: bigint = 0n,
): bigint {
  let str = typeof usdAmount === "number" ? usdAmount.toFixed(12) : usdAmount.trim();
  if (!str || str.startsWith("-")) {
    throw new RangeError(`USD amount must be non-negative, received: ${usdAmount}`);
  }
  if (/[eE]/.test(str)) {
    const num = Number(str);
    if (!Number.isFinite(num) || num < 0) {
      throw new RangeError(`Invalid USD amount: ${usdAmount}`);
    }
    str = num.toFixed(12);
  }
  if (!/^\d+(?:\.\d+)?$/.test(str)) {
    throw new RangeError(`Invalid USD amount: ${usdAmount}`);
  }
  const [whole = "0", frac = ""] = str.split(".");
  const frac7 = frac.slice(0, UNITS_DECIMALS).padEnd(UNITS_DECIMALS, "0");
  const remainder = frac.slice(UNITS_DECIMALS);
  const hasRemainder = /[1-9]/.test(remainder);

  let units =
    BigInt(whole) * UNITS_PER_UNIT + BigInt(frac7) + (hasRemainder ? 1n : 0n);
  if (units > 0n && markupBps > 0n) {
    units = ceilDivBigInt(units * (10_000n + markupBps), 10_000n);
  }
  return units;
}

/**
 * Estimates the minimum commitment increment needed to authorize a streaming window
 * of `windowTokens` output tokens at `outputPriceUnitsPer1M`.
 */
export function estimateWindowCostUnits(
  windowTokens: number,
  outputPriceUnitsPer1M: bigint,
): bigint {
  assertNonNegativeInteger(windowTokens, "windowTokens");
  assertNonNegativeBigInt(outputPriceUnitsPer1M, "outputPriceUnitsPer1M");
  return ceilDivBigInt(BigInt(windowTokens) * outputPriceUnitsPer1M, TOKENS_PER_MILLION);
}

/**
 * Formats integer units into a fixed-decimal string (default 7 decimals, trailing zeros trimmed).
 */
export function formatBaseUnitsToDecimal(
  units: bigint,
  decimals: number = UNITS_DECIMALS,
): string {
  assertNonNegativeBigInt(units, "units");
  assertNonNegativeInteger(decimals, "decimals");
  if (decimals === 0) return units.toString();

  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  const frac = (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole.toString();
}

/**
 * Parses a positive decimal string (e.g. "0.25", "5", "0.0000001") into exact integer units
 * without touching IEEE-754 floats.
 */
export function parseDecimalToUnits(
  decimalStr: string,
  decimals: number = UNITS_DECIMALS,
): bigint {
  assertNonNegativeInteger(decimals, "decimals");
  const trimmed = decimalStr.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new RangeError(`Invalid decimal amount: "${decimalStr}"`);
  }

  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  if (fracPart.length > decimals) {
    throw new RangeError(
      `Decimal amount "${decimalStr}" exceeds maximum precision of ${decimals} decimals`,
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, "0");
  return BigInt(wholePart) * 10n ** BigInt(decimals) + (paddedFrac ? BigInt(paddedFrac) : 0n);
}
