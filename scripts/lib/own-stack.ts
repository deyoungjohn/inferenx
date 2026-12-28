/** The contracts a judge deployed with `pnpm run reproduce --deploy-contracts`, for every test to use. */
import { AGENT_WALLET_FACTORIES } from "../../packages/sdk-client/src/smart-wallet.js";

export interface OwnContracts {
  channelFactory: string;
  walletFactory: string;
  /** What was deployed, for the report. */
  steps: Array<{ what: string; how: string; url?: string }>;
}

export const ownContracts: OwnContracts | undefined = process.env.INFERENX_OWN_CONTRACTS
  ? (JSON.parse(process.env.INFERENX_OWN_CONTRACTS) as OwnContracts)
  : undefined;

export const walletFactory = (network: "testnet" | "mainnet"): string => ownContracts?.walletFactory ?? AGENT_WALLET_FACTORIES[network];
/** Clients deposit only into the official factory, unless their owner names another one. */
export const extraFactories: string[] = ownContracts ? [ownContracts.channelFactory] : [];
