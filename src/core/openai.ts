const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const DEFAULT_TIMEOUT_MS = 30_000;

export class AiError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    // Defensive: never let anything that looks like a key reach logs or toasts.
    super(
      message
        .replace(/sk-[A-Za-z0-9_*-]+/g, 'sk-***')
        .replace(/AIza[A-Za-z0-9_-]+/g, 'AIza***')
    );
    this.name = 'AiError';
    this.status = status;
  }
}

export type AiRequest = {
  apiKey: string;
  model: string;
  instructions: string;
  input: string;
  /** Ask for a JSON object. The instructions or input must mention JSON. */
  jsonOutput?: boolean;
  maxOutputTokens?: number;
  timeoutMs?: number;
};

type ResponsesApiBody = {
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: { message?: string } | null;
};

/** Calls the OpenAI Responses API and returns the output text. */
export async function callOpenAi(request: AiRequest): Promise<string> {
  const controller = new AbortController();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: request.model,
        instructions: request.instructions,
        input: request.input,
        ...(request.maxOutputTokens
          ? { max_output_tokens: request.maxOutputTokens }
          : {}),
        ...(request.jsonOutput
          ? { text: { format: { type: 'json_object' } } }
          : {}),
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AiError(`OpenAI request timed out after ${timeoutMs} ms.`);
    }
    throw new AiError(
      `OpenAI request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    clearTimeout(timer);
  }

  let body: ResponsesApiBody;
  try {
    body = (await response.json()) as ResponsesApiBody;
  } catch {
    throw new AiError(
      `OpenAI returned a non-JSON response (HTTP ${response.status}).`,
      response.status
    );
  }

  if (!response.ok) {
    throw new AiError(
      `OpenAI HTTP ${response.status}: ${body.error?.message ?? 'unknown error'}`,
      response.status
    );
  }

  const text = (body.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    throw new AiError(
      'OpenAI response contained no output text.',
      response.status
    );
  }
  return text;
}
