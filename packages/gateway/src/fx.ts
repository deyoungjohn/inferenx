import type { L1Network } from "@inferenx/shared";

const MAINNET_HORIZON_URL = "https://horizon.stellar.org";
const MAINNET_EURC_ISSUER = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const MAINNET_USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const PROBE_AMOUNT = 100;

interface DexAssetSpec {
  minSanityUsd: number;
  maxSanityUsd: number;
  strictSendQuery: string;
  orderBookQuery: string;
}

const MAINNET_DEX_ASSETS: Record<string, DexAssetSpec> = {
  EURC: {
    minSanityUsd: 0.5,
    maxSanityUsd: 2.0,
    strictSendQuery:
      `source_asset_type=credit_alphanum4` +
      `&source_asset_code=EURC` +
      `&source_asset_issuer=${MAINNET_EURC_ISSUER}` +
      `&source_amount=${PROBE_AMOUNT}` +
      `&destination_assets=USDC:${MAINNET_USDC_ISSUER}`,
    orderBookQuery:
      `selling_asset_type=credit_alphanum4` +
      `&selling_asset_code=EURC` +
      `&selling_asset_issuer=${MAINNET_EURC_ISSUER}` +
      `&buying_asset_type=credit_alphanum4` +
      `&buying_asset_code=USDC` +
      `&buying_asset_issuer=${MAINNET_USDC_ISSUER}` +
      `&limit=1`,
  },
  XLM: {
    minSanityUsd: 0.01,
    maxSanityUsd: 20.0,
    strictSendQuery:
      `source_asset_type=native` +
      `&source_amount=${PROBE_AMOUNT}` +
      `&destination_assets=USDC:${MAINNET_USDC_ISSUER}`,
    orderBookQuery:
      `selling_asset_type=native` +
      `&buying_asset_type=credit_alphanum4` +
      `&buying_asset_code=USDC` +
      `&buying_asset_issuer=${MAINNET_USDC_ISSUER}` +
      `&limit=1`,
  },
};

export interface FxQuote {
  assetCode: string;
  usdPerAsset: number;
  source: "usd-peg" | "stellar-mainnet-dex";
  fetchedAtMs: number;
}

export class FxRateUnavailableError extends Error {
  readonly code: "FX_RATE_STALE" | "FX_RATE_INVALID";
  readonly statusCode: number;

  constructor(code: "FX_RATE_STALE" | "FX_RATE_INVALID", message: string, statusCode = 503) {
    super(message);
    this.name = "FxRateUnavailableError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface FxRateService {
  getUsdPerAsset(assetCode: string, network: L1Network): Promise<FxQuote>;
}

/**
 * Converts a USD-denominated 7-decimal BigInt cost (`10_000_000n = $1.00 USD`)
 * into channel asset 7-decimal units using integer ceiling division so the
 * gateway never under-bills on fractional stroops.
 *
 * Examples:
 * - 1 EURC = $1.10 USD (`usdPerAsset = 1.10`): $1.10 USD (`11_000_000n`) -> `10_000_000n` (1.00 EURC).
 * - 1 XLM  = $0.25 USD (`usdPerAsset = 0.25`): $1.00 USD (`10_000_000n`) -> `40_000_000n` (4.00 XLM).
 */
export function convertUsdUnitsToAssetUnits(usdUnits: bigint, usdPerAsset: number): bigint {
  if (usdUnits <= 0n) return 0n;
  if (usdPerAsset === 1) return usdUnits;
  if (!Number.isFinite(usdPerAsset) || usdPerAsset <= 0) {
    throw new FxRateUnavailableError("FX_RATE_INVALID", "Invalid FX rate for asset conversion.");
  }
  const rateMicros = BigInt(Math.round(usdPerAsset * 1_000_000));
  if (rateMicros <= 0n) {
    throw new FxRateUnavailableError("FX_RATE_INVALID", "Invalid FX rate precision.");
  }
  return (usdUnits * 1_000_000n + rateMicros - 1n) / rateMicros;
}

export interface StellarDexFxOptions {
  horizonUrl?: string;
  cacheTtlMs?: number;
  maxStaleMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

/**
 * Lightweight, keyless Stellar-native FX oracle for non-USD Mainnet assets
 * (`EURC` and native `XLM`). Queries Stellar Mainnet Horizon DEX + AMM paths
 * (`<ASSET> -> USDC`) with a strict sanity band and hard staleness ceiling
 * (fails closed if Horizon is unreachable past `maxStaleMs`, preventing silent
 * 1:1 fallback arbitrage).
 */
export class StellarDexFxService implements FxRateService {
  private readonly horizonUrl: string;
  private readonly cacheTtlMs: number;
  private readonly maxStaleMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly cache = new Map<string, FxQuote>();

  constructor(options: StellarDexFxOptions = {}) {
    this.horizonUrl = (options.horizonUrl ?? MAINNET_HORIZON_URL).replace(/\/+$/, "");
    this.cacheTtlMs = options.cacheTtlMs ?? 60 * 1000;
    this.maxStaleMs = options.maxStaleMs ?? 15 * 60 * 1000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  async getUsdPerAsset(assetCode: string, network: L1Network): Promise<FxQuote> {
    const rawCode = assetCode.trim().toUpperCase();
    const code = rawCode === "NATIVE" ? "XLM" : rawCode;
    const now = this.nowFn();
    const spec = network === "mainnet" ? MAINNET_DEX_ASSETS[code] : undefined;

    if (!spec) {
      return {
        assetCode: code || "USDC",
        usdPerAsset: 1,
        source: "usd-peg",
        fetchedAtMs: now,
      };
    }

    const cached = this.cache.get(code);
    if (cached && now - cached.fetchedAtMs <= this.cacheTtlMs) {
      return cached;
    }

    try {
      const rate = await this.fetchMainnetDexUsdRate(code, spec);
      const quote: FxQuote = {
        assetCode: code,
        usdPerAsset: rate,
        source: "stellar-mainnet-dex",
        fetchedAtMs: now,
      };
      this.cache.set(code, quote);
      return quote;
    } catch (err) {
      if (cached && now - cached.fetchedAtMs <= this.maxStaleMs) {
        return cached;
      }
      throw new FxRateUnavailableError(
        "FX_RATE_STALE",
        `${code}/USDC FX rate unavailable or stale from Stellar Mainnet DEX: ${
          err instanceof Error ? err.message : String(err)
        }`,
        503,
      );
    }
  }

  private async fetchMainnetDexUsdRate(code: string, spec: DexAssetSpec): Promise<number> {
    const strictSendUrl = `${this.horizonUrl}/paths/strict-send?${spec.strictSendQuery}`;
    const res = await this.fetchFn(strictSendUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        _embedded?: { records?: Array<{ destination_amount?: string }> };
      };
      const records = data._embedded?.records ?? [];
      let bestDest = 0;
      for (const rec of records) {
        const dest = Number(rec.destination_amount);
        if (Number.isFinite(dest) && dest > bestDest) {
          bestDest = dest;
        }
      }
      const rate = bestDest / PROBE_AMOUNT;
      if (Number.isFinite(rate) && rate >= spec.minSanityUsd && rate <= spec.maxSanityUsd) {
        return rate;
      }
    }

    // Fallback to SDEX orderbook best bid if strict-send returned no liquidity path
    const obUrl = `${this.horizonUrl}/order_book?${spec.orderBookQuery}`;
    const obRes = await this.fetchFn(obUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!obRes.ok) {
      throw new Error(`Horizon ${code}/USDC FX query failed (HTTP ${obRes.status})`);
    }
    const ob = (await obRes.json()) as { bids?: Array<{ price?: string }> };
    const bidPrice = Number(ob.bids?.[0]?.price);
    if (
      !Number.isFinite(bidPrice) ||
      bidPrice < spec.minSanityUsd ||
      bidPrice > spec.maxSanityUsd
    ) {
      throw new Error(
        `Horizon ${code}/USDC DEX quote outside sanity range [${spec.minSanityUsd}, ${spec.maxSanityUsd}]`,
      );
    }
    return bidPrice;
  }
}
