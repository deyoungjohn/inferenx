import { TRUSTED_CHANNEL_FACTORIES, type L1Network } from "@inferenx/shared";
import { sanitizeTerminalText } from "./colors.js";

/**
 * The contract that a deposit goes through. The gateway names it, so a dishonest one could name a
 * contract that keeps the money. Only our own factories are accepted without being asked for; the
 * owner of another gateway names its factory with `--factory` or `CHANNEL_FACTORY_CONTRACT`.
 */
export function chooseFactory(
  network: L1Network,
  fromGateway: string | undefined,
  fromUser: string | undefined,
): string {
  if (fromUser?.trim()) return fromUser.trim();
  const own = process.env.CHANNEL_FACTORY_CONTRACT?.trim();
  const factory = fromGateway?.trim() || own || "";
  if (factory && factory !== own && !TRUSTED_CHANNEL_FACTORIES[network].has(factory)) {
    throw new Error(
      `Refused: this gateway names an unknown contract for opening channels (${sanitizeTerminalText(factory).slice(0, 80)}). If the gateway is yours, name its factory with --factory or CHANNEL_FACTORY_CONTRACT. Nothing was sent.`,
    );
  }
  return factory;
}
