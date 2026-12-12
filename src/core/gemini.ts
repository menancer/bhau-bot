import { AiError, type AiRequest } from './openai';

const GEMINI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_TIMEOUT_MS = 30_000;

type GeminiBody = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  error?: { message?: string } | null;
};

type ThinkingLevel = 'minimal' | 'low';

/** Least thinking first; models reject levels they don't support. */
const THINKING_LEVELS: readonly (ThinkingLevel | null)[] = [
  'minimal',
  'low',
  null,
];

/** Calls Gemini generateContent with as little thinking as the model allows. */
export async function callGemini(request: AiRequest): Promise<string> {
  let lastError: unknown;
  for (const level of THINKING_LEVELS) {
    try {
      return await callGeminiOnce(request, level);
    } catch (error) {
      const unsupportedLevel =
        error instanceof AiError &&
        error.status === 400 &&
        /thinking/i.test(error.message);
      if (!unsupportedLevel) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

async function callGeminiOnce(
  request: AiRequest,
  thinkingLevel: ThinkingLevel | null
): Promise<string> {
  const controller = new AbortController();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(request.model)}:generateContent`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'x-goog-api-key': request.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.instructions }] },
        contents: [{ role: 'user', parts: [{ text: request.input }] }],
        generationConfig: {
          ...(request.maxOutputTokens
            ? { maxOutputTokens: request.maxOutputTokens }
            : {}),
          ...(request.jsonOutput
            ? { responseMimeType: 'application/json' }
            : {}),
          // Minimal thinking keeps calls well inside Devvit's HTTP deadline.
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        },
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AiError(`Gemini request timed out after ${timeoutMs} ms.`);
    }
    throw new AiError(
      `Gemini request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    clearTimeout(timer);
  }

  let body: GeminiBody;
  try {
    body = (await response.json()) as GeminiBody;
  } catch {
    throw new AiError(
      `Gemini returned a non-JSON response (HTTP ${response.status}).`,
      response.status
    );
  }

  if (!response.ok) {
    throw new AiError(
      `Gemini HTTP ${response.status}: ${body.error?.message ?? 'unknown error'}`,
      response.status
    );
  }

  const text = (body.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    const reason = body.candidates?.[0]?.finishReason ?? 'unknown';
    throw new AiError(
      `Gemini response contained no text (finish reason: ${reason}).`
    );
  }
  return text;
}
