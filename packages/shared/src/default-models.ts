import type { L1Network } from "./assets.js";

/** Chat model used when the caller names none. Testnet gateways accept only free models. */
export const DEFAULT_CHAT_MODELS: Record<L1Network, string> = {
  mainnet: "openai/gpt-4o-mini",
  testnet: "nvidia/nemotron-3.5-super-vl:free",
};

/** The same for questions about a picture. Nvidia's free models are listed with image input and answer it with 503. */
export const DEFAULT_VISION_MODELS: Record<L1Network, string> = {
  mainnet: "openai/gpt-4o-mini",
  testnet: "google/gemma-4-31b-it:free",
};
