import { type NetworkMode, formatAssetAmount } from "../../lib/gateway";

const ORDER = ["USDC", "PYUSD", "USDT0", "USDe", "EURC", "XLM"];
const rank = (code: string) => (ORDER.includes(code) ? ORDER.indexOf(code) : ORDER.length);

/** One cell per asset, always in the same order. */
export function AssetAmounts({ title, totals, network, loading }: { title: string; totals: Map<string, bigint>; network: NetworkMode; loading?: boolean }) {
  const entries = [...totals].filter(([, units]) => units > 0n).sort(([a], [b]) => rank(a) - rank(b));
  return (
    <div>
      <p className="text-[12px] text-muted">{title}</p>
      {entries.length > 0 ? (
        <dl className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {entries.map(([code, units]) => (
            <div key={code} className="rounded-[10px] border border-line-subtle bg-surface px-4 py-3">
              <dt className="text-[12px] text-muted">{code}</dt>
              <dd className="mt-0.5 text-[16px] font-semibold tabular-nums text-fg">
                {formatAssetAmount(units, code, network).replace(new RegExp(` ${code}$`), "")}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 text-[14px] font-medium text-fg">{loading ? "Loading…" : "Nothing yet"}</p>
      )}
    </div>
  );
}
