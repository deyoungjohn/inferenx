import { cn } from "../../lib/cn";
import { ArrowUpRight } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { type NetworkMode, formatAssetAmount, shortenAddress } from "../../lib/gateway";
import { type X402Payments as Data, X402_PAGE, fetchX402Payments, x402Facilitators } from "../../lib/x402";
import { Pagination } from "../ui/Pagination";
import { AssetAmounts } from "./AssetAmounts";

const PAGE_SIZE = 10;

/** The newest x402 payments of anyone on Stellar, read straight from the public ledger. */
export function X402Payments({ network }: { network: NetworkMode }) {
  const [data, setData] = useState<Data | null>(null);
  const [page, setPage] = useState(1);
  const facilitators = x402Facilitators(network);

  useEffect(() => {
    let stopped = false;
    setData(null);
    setPage(1);
    void fetchX402Payments(network).then((next) => !stopped && setData(next));
    return () => {
      stopped = true;
    };
  }, [network]);

  const payments = data?.payments ?? [];
  const totals = useMemo(() => {
    const sums = new Map<string, bigint>();
    for (const { asset, units } of data?.payments ?? []) if (asset) sums.set(asset, (sums.get(asset) ?? 0n) + units);
    return sums;
  }, [data]);
  const oldest = payments.at(-1);
  const pages = Math.max(1, Math.ceil(payments.length / PAGE_SIZE));
  const explorer = `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/tx/`;
  const count = (value: number) => (data ? value.toLocaleString() : "—");

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-[14px] leading-relaxed text-fg-secondary">
        x402 payments that anyone made on Stellar {network === "mainnet" ? "Mainnet" : "Testnet"}, read from the public ledger. We
        count token transfers whose network fee was paid by{" "}
        {facilitators.map((f, i) => (
          <Fragment key={f.name}>
            {i > 0 && (i === facilitators.length - 1 ? " or " : ", ")}
            <a href={f.source} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-muted underline-offset-4">
              {f.name}
            </a>
          </Fragment>
        ))}
        . Other facilitators and one-off MPP charges are not included. This list covers up to {X402_PAGE} recent transactions for
        each facilitator, so the totals are not all-time numbers.
      </p>

      {data && data.failed.length > 0 && (
        <p role="alert" className="rounded-[12px] bg-[var(--amber-3)]/60 p-4 text-[13px] text-warning">
          Stellar&apos;s public Horizon server did not answer for {data.failed.join(" and ")}. This is not a fault of Inferenx. Try
          again in a few minutes.
        </p>
      )}

      <div className="grid grid-cols-2 gap-6 border-t border-line-subtle pt-6 lg:grid-cols-4">
        {[
          ["Payments", count(payments.length)],
          ["Payers", count(new Set(payments.map((p) => p.from)).size)],
          ["Sellers", count(new Set(payments.map((p) => p.to)).size)],
          ["Since", oldest ? new Date(oldest.time).toLocaleDateString() : "—"],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-[12px] text-muted">{label}</p>
            <p className="mt-1 text-[24px] font-semibold tabular-nums text-fg">{value}</p>
          </div>
        ))}
      </div>
      {payments.length > 0 && <AssetAmounts title="Paid by asset" totals={totals} network={network} />}

      <div className="overflow-x-auto rounded-[12px] border border-line-subtle bg-surface px-3.5 py-3 sm:px-5">
        <table className="w-full whitespace-nowrap text-left text-[13px]">
          <thead>
            <tr className="border-b border-line-subtle text-[12px] text-muted">
              {["Amount", "Payer", "Seller", "Facilitator", "Time"].map((label) => (
                <th key={label} className={cn("pb-3 font-medium sm:pr-4", (label === "Facilitator" || label === "Payer") && "hidden sm:table-cell", label === "Time" ? "max-sm:text-right" : "pr-3")}>{label}</th>
              ))}
              <th className="hidden pb-3 text-right sm:table-cell font-medium">Transaction</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-subtle">
            {payments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((p) => (
              <tr key={p.hash}>
                <td className="py-3 pr-4 tabular-nums text-fg">{p.asset ? formatAssetAmount(p.units, p.asset, network) : "Another token"}</td>
                <td className="hidden py-3 pr-4 tabular-nums text-fg-secondary sm:table-cell">{shortenAddress(p.from, 5, 4)}</td>
                <td className="py-3 pr-3 tabular-nums text-fg-secondary sm:pr-4">{shortenAddress(p.to, 5, 4)}</td>
                <td className="hidden py-3 pr-4 text-fg-secondary sm:table-cell">{p.facilitator}</td>
                <td className="py-3 tabular-nums text-muted max-sm:text-right sm:pr-4">
                  <span className="hidden sm:inline">{new Date(p.time).toLocaleString()}</span>
                  <a href={explorer + p.hash} target="_blank" rel="noreferrer" aria-label="Open the transaction" className="inline-flex items-center gap-1 sm:hidden">
                    {new Date(p.time).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                </td>
                <td className="hidden py-3 text-right sm:table-cell">
                  <a href={explorer + p.hash} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 tabular-nums text-fg-secondary hover:text-fg">
                    {p.hash.slice(0, 12)}…
                    <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
                  </a>
                </td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-muted">{data ? "No payments found." : "Reading the ledger…"}</td>
              </tr>
            )}
          </tbody>
        </table>
        {pages > 1 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
            <p className="text-[12px] tabular-nums text-muted">
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, payments.length)} of {payments.length} payments
            </p>
            <Pagination totalPages={pages} page={page} onPageChange={setPage} />
          </div>
        )}
      </div>
    </div>
  );
}
