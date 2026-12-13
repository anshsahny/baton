// The only module that calls Forge LLMs for packs (Diagnostics has its own ping). Runs on Atlassian:
// no external model provider, no API keys.

import { chat, list } from '@forge/llm';
import type { LlmClient, ModelPrice } from '../core/llm';

let priceCache: Record<string, ModelPrice> | undefined;

export const forgeLlm: LlmClient = {
  chat: (req) => chat(req),
  async prices() {
    if (!priceCache) {
      const { models } = await list();
      priceCache = Object.fromEntries(models.map((m) => [m.model, m.pricing]));
    }
    return priceCache;
  },
};
