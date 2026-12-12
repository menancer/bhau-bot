import { settings } from '@devvit/web/server';

export type ReplyMode = 'test' | 'automatic';
export type AiProvider = 'gemini' | 'openai';

export const DEFAULT_OPENAI_MODEL = 'gpt-5.4-mini';
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';

/** Select values can arrive as string or string[]. */
async function getSelect(name: string): Promise<string | undefined> {
  const raw = await settings.get<string | string[]>(name);
  return Array.isArray(raw) ? raw[0] : raw;
}

async function getTrimmed(name: string): Promise<string | undefined> {
  const value = (await settings.get<string>(name))?.trim();
  return value ? value : undefined;
}

/** Global setting. Anything other than "openai" means Gemini. */
export async function getAiProvider(): Promise<AiProvider> {
  return (await getSelect('aiProvider')) === 'openai' ? 'openai' : 'gemini';
}

export type AiConfig = {
  provider: AiProvider;
  /** Secret. Never log it. Undefined when not set. */
  apiKey: string | undefined;
  model: string;
};

/** Reads the provider, its secret key and its model from global settings. */
export async function getAiConfig(): Promise<AiConfig> {
  const provider = await getAiProvider();
  if (provider === 'openai') {
    return {
      provider,
      apiKey: await getTrimmed('openaiApiKey'),
      model: (await getTrimmed('openaiModel')) ?? DEFAULT_OPENAI_MODEL,
    };
  }
  return {
    provider,
    apiKey: await getTrimmed('geminiApiKey'),
    model: (await getTrimmed('geminiModel')) ?? DEFAULT_GEMINI_MODEL,
  };
}

/**
 * Subreddit setting. Anything other than an explicit "automatic" is treated
 * as test mode.
 */
export async function getReplyMode(): Promise<ReplyMode> {
  return (await getSelect('replyMode')) === 'automatic' ? 'automatic' : 'test';
}
