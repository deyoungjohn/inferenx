import type { L1Network } from "@inferenx/shared";

const MAINNET_HORIZON_URL = "https://horizon.stellar.org";
const MAINNET_EURC_ISSUER = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const MAINNET_USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const PROBE_EURC_AMOUNT = 100;
const MIN_SANITY_USD_PER_EUR = 0.5;
const MAX_SANITY_USD_PER_EUR = 2.0;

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
 * Example: if 1 EURC = $1.10 USD (`usdPerAsset = 1.10`), a $1.10 USD prompt
 * (`11_000_000n`) converts to `10_000_000n` (1.00 EURC).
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
 * Lightweight, keyless Stellar-native FX oracle for non-USD Mainnet stablecoins.
 * Queries Stellar Mainnet Horizon DEX + AMM paths (`EURC -> USDC`) with a strict
 * sanity band and hard staleness ceiling (fails closed if Horizon is unreachable
 * past `maxStaleMs`, preventing silent 1:1 fallback arbitrage).
 */
export class StellarDexFxService implements FxRateService {
  private readonly horizonUrl: string;
  private readonly cacheTtlMs: number;
  private readonly maxStaleMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private eurcCache: FxQuote | null = null;

  constructor(options: StellarDexFxOptions = {}) {
    this.horizonUrl = (options.horizonUrl ?? MAINNET_HORIZON_URL).replace(/\/+$/, "");
    this.cacheTtlMs = options.cacheTtlMs ?? 5 * 60 * 1000;
    this.maxStaleMs = options.maxStaleMs ?? 15 * 60 * 1000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  async getUsdPerAsset(assetCode: string, network: L1Network): Promise<FxQuote> {
    const code = assetCode.trim().toUpperCase();
    const now = this.nowFn();

    if (network !== "mainnet" || code !== "EURC") {
      return {
        assetCode: code || "USDC",
        usdPerAsset: 1,
        source: "usd-peg",
        fetchedAtMs: now,
      };
    }

    if (this.eurcCache && now - this.eurcCache.fetchedAtMs <= this.cacheTtlMs) {
      return this.eurcCache;
    }

    try {
      const rate = await this.fetchMainnetEurcUsdRate();
      this.eurcCache = {
        assetCode: "EURC",
        usdPerAsset: rate,
        source: "stellar-mainnet-dex",
        fetchedAtMs: now,
      };
      return this.eurcCache;
    } catch (err) {
      if (this.eurcCache && now - this.eurcCache.fetchedAtMs <= this.maxStaleMs) {
        return this.eurcCache;
      }
      throw new FxRateUnavailableError(
        "FX_RATE_STALE",
        `EURC/USDC FX rate unavailable or stale from Stellar Mainnet DEX: ${
          err instanceof Error ? err.message : String(err)
        }`,
        503,
      );
    }
  }

  private async fetchMainnetEurcUsdRate(): Promise<number> {
    const strictSendUrl =
      `${this.horizonUrl}/paths/strict-send` +
      `?source_asset_type=credit_alphanum4` +
      `&source_asset_code=EURC` +
      `&source_asset_issuer=${MAINNET_EURC_ISSUER}` +
      `&source_amount=${PROBE_EURC_AMOUNT}` +
      `&destination_assets=USDC:${MAINNET_USDC_ISSUER}`;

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
      const rate = bestDest / PROBE_EURC_AMOUNT;
      if (Number.isFinite(rate) && rate >= MIN_SANITY_USD_PER_EUR && rate <= MAX_SANITY_USD_PER_EUR) {
        return rate;
      }
    }

    // Fallback to SDEX orderbook best bid if strict-send returned no liquidity path
    const obUrl =
      `${this.horizonUrl}/order_book` +
      `?selling_asset_type=credit_alphanum4` +
      `&selling_asset_code=EURC` +
      `&selling_asset_issuer=${MAINNET_EURC_ISSUER}` +
      `&buying_asset_type=credit_alphanum4` +
      `&buying_asset_code=USDC` +
      `&buying_asset_issuer=${MAINNET_USDC_ISSUER}` +
      `&limit=1`;

    const obRes = await this.fetchFn(obUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!obRes.ok) {
      throw new Error(`Horizon FX query failed (HTTP ${obRes.status})`);
    }
    const ob = (await obRes.json()) as { bids?: Array<{ price?: string }> };
    const bidPrice = Number(ob.bids?.[0]?.price);
    if (
      !Number.isFinite(bidPrice) ||
      bidPrice < MIN_SANITY_USD_PER_EUR ||
      bidPrice > MAX_SANITY_USD_PER_EUR
    ) {
      throw new Error("Horizon EURC/USDC DEX quote outside sanity range [0.50, 2.00]");
    }
    return bidPrice;
  }
}
