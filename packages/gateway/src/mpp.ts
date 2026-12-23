import type { GatewayConfig } from "./config.js";

export interface MppChallengeOptions {
  intent: "channel" | "charge";
  amountUnits: bigint;
  assetCode: string;
  assetContract: string;
  description: string;
  channelId?: string;
  cumulativeAmountUnits?: bigint;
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
    `amount="${opts.amountUnits.toString()}"`,
    `factory="${config.channelFactoryContract}"`,
    `description="${opts.description.replace(/"/g, "'")}"`,
  ];

  if (opts.channelId) {
    params.push(`channel="${opts.channelId}"`);
  }
  if (opts.cumulativeAmountUnits !== undefined) {
    params.push(`cumulativeAmount="${opts.cumulativeAmountUnits.toString()}"`);
  }

  return `Payment ${params.join(", ")}`;
}
