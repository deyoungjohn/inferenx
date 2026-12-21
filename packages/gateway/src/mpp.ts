import type { GatewayConfig } from "./config.js";

export interface MppChallengeOptions {
  intent: "channel" | "charge";
  amountStroops: bigint;
  assetCode: string;
  assetContract: string;
  description: string;
  channelId?: string;
  cumulativeAmountStroops?: bigint;
}

/**
 * Builds an IETF HTTP Payment Authentication (`WWW-Authenticate: Payment ...`)
 * header aligned with MPP (`@stellar/mpp` + `mppx`) for both `channel` and `charge` intents.
 */
export function buildMppChallengeHeader(
  config: GatewayConfig,
  opts: MppChallengeOptions,
): string {
  const params: string[] = [
    `method="stellar"`,
    `intent="${opts.intent}"`,
    `network="${config.network}"`,
    `recipient="${config.gatewayRecipientPublicKey}"`,
    `asset="${opts.assetContract}"`,
    `currency="${opts.assetCode}"`,
    `amount="${opts.amountStroops.toString()}"`,
    `factory="${config.channelFactoryContract}"`,
    `description="${opts.description.replace(/"/g, "'")}"`,
  ];

  if (opts.channelId) {
    params.push(`channel="${opts.channelId}"`);
  }
  if (opts.cumulativeAmountStroops !== undefined) {
    params.push(`cumulativeAmount="${opts.cumulativeAmountStroops.toString()}"`);
  }

  return `Payment ${params.join(", ")}`;
}
