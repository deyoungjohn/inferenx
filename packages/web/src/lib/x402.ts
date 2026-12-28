import { Address, FeeBumpTransaction, Networks, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
import type { NetworkMode } from "./gateway";

/**
 * x402 payments on Stellar, read from the public Horizon server in the visitor's browser. An x402 payment
 * is a plain token transfer. What marks it is who pays its network fee: a known facilitator.
 */
const FACILITATORS: Record<NetworkMode, Array<{ name: string; accounts: string[]; source: string }>> = {
  mainnet: [
    {
      name: "OpenZeppelin",
      accounts: ["GA5SXMFJTUPTZRIEKM6XZLCYOZRMUEE6KGAHL3GXDBG64DYOUIWYIF3M"],
      source: "https://github.com/stellar/x402-stellar/pull/17",
    },
    {
      name: "Rail402",
      accounts: ["GDNEMVVIZENA2WNMGIBPFUNMIKTLDLUFUXKEIG6DYZWHJVFDSWICCFJY"],
      source: "https://mainnet.rail402.dev/supported",
    },
  ],
  testnet: [
    {
      name: "Coinbase",
      accounts: ["GC5OLUZ4WANPN6VT7YGTK2SRMZG762KOVKJXHWIO4K57UBASO2FMNRET"],
      source: "https://x402.org/facilitator/supported",
    },
  ],
};

const ASSETS: Record<string, string> = {
  CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75: "USDC",
  CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV: "EURC",
  CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA: "XLM",
  CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA: "USDC",
  CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC: "XLM",
};

/** Payments read per facilitator, which is the most that Horizon returns at once. */
export const X402_PAGE = 200;

export interface X402Payment {
  hash: string;
  time: string;
  /** Undefined for a token that we do not know. */
  asset?: string;
  units: bigint;
  from: string;
  to: string;
  facilitator: string;
}

export interface X402Payments {
  payments: X402Payment[];
  /** Facilitators whose payments could not be read. */
  failed: string[];
}

export const x402Facilitators = (network: NetworkMode) => FACILITATORS[network];

interface HorizonTransaction {
  hash: string;
  created_at: string;
  envelope_xdr: string;
}

function decode(record: HorizonTransaction, network: NetworkMode, facilitator: string): X402Payment | undefined {
  const outer = TransactionBuilder.fromXDR(record.envelope_xdr, network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET);
  if (!(outer instanceof FeeBumpTransaction)) return undefined;
  const [operation, ...others] = outer.innerTransaction.operations;
  if (operation?.type !== "invokeHostFunction" || others.length > 0) return undefined;
  if (operation.func.type !== "hostFunctionTypeInvokeContract") return undefined;
  const { contractAddress, functionName, args } = operation.func.invokeContract;
  if (functionName.toString() !== "transfer" || args.length !== 3) return undefined;
  const [from, to, units] = args.map((arg) => scValToNative(arg) as unknown);
  if (typeof from !== "string" || typeof to !== "string" || typeof units !== "bigint") return undefined;
  return {
    hash: record.hash,
    time: record.created_at,
    asset: ASSETS[Address.fromScAddress(contractAddress).toString()],
    units,
    from,
    to,
    facilitator,
  };
}

export async function fetchX402Payments(network: NetworkMode): Promise<X402Payments> {
  const horizon = `https://horizon${network === "mainnet" ? "" : "-testnet"}.stellar.org`;
  const failed = new Set<string>();
  const lists = await Promise.all(
    FACILITATORS[network].flatMap(({ name, accounts }) =>
      accounts.map(async (account) => {
        try {
          const res = await fetch(`${horizon}/accounts/${account}/transactions?order=desc&limit=${X402_PAGE}&include_failed=false`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = (await res.json()) as { _embedded: { records: HorizonTransaction[] } };
          return body._embedded.records.flatMap((record) => decode(record, network, name) ?? []);
        } catch {
          failed.add(name);
          return [];
        }
      }),
    ),
  );
  const payments = [...new Map(lists.flat().map((p) => [p.hash, p])).values()].sort((a, b) => b.time.localeCompare(a.time));
  return { payments, failed: [...failed] };
}
