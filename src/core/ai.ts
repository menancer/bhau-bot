import { callGemini } from './gemini';
import { AiError, callOpenAi, type AiRequest } from './openai';
import { getAiConfig, type AiProvider } from './settings';

export { AiError };

export type AiCallOptions = Omit<AiRequest, 'apiKey' | 'model'>;

export type AiCallResult = {
  provider: AiProvider;
  model: string;
  text: string;
};

/** Calls whichever provider is selected in settings. */
export async function callAi(options: AiCallOptions): Promise<AiCallResult> {
  const { provider, apiKey, model } = await getAiConfig();
  if (!apiKey) {
    throw new AiError(
      `The ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API key is not set.`
    );
  }
  const request: AiRequest = { ...options, apiKey, model };
  const text =
    provider === 'openai'
      ? await callOpenAi(request)
      : await callGemini(request);
  return { provider, model, text };
}
