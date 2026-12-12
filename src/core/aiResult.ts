export const MIN_CONFIDENCE = 0.8;

export type BhauBotResult = {
  eligible: boolean;
  confidence: number;
  reason: string;
  answer: string;
  locationQuery: string | null;
  /** Question about a weekend/riding destination or route. */
  isRideDestination: boolean;
  /** Every existing comment only repeats the post's question (no answers). */
  commentsOnlyRepeatQuestion: boolean;
};

/** Models sometimes wrap JSON in ```json fences despite instructions. */
function stripCodeFence(text: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  return m?.[1] ?? text;
}

/**
 * Parses and validates the model's JSON (see BHAU_BOT_SYSTEM_PROMPT).
 * Returns null for anything malformed so callers skip the post.
 */
export function parseBhauBotResult(text: string): BhauBotResult | null {
  let data: unknown;
  try {
    data = JSON.parse(stripCodeFence(text));
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const o = data as Record<string, unknown>;

  if (typeof o.eligible !== 'boolean') return null;
  if (typeof o.confidence !== 'number' || !Number.isFinite(o.confidence))
    return null;
  if (o.confidence < 0 || o.confidence > 1) return null;
  if (typeof o.reason !== 'string' || typeof o.answer !== 'string') return null;

  const locationQuery =
    typeof o.locationQuery === 'string' && o.locationQuery.trim()
      ? o.locationQuery.trim()
      : null;

  return {
    eligible: o.eligible,
    confidence: o.confidence,
    reason: o.reason,
    answer: o.answer,
    locationQuery,
    isRideDestination: o.isRideDestination === true,
    commentsOnlyRepeatQuestion: o.commentsOnlyRepeatQuestion === true,
  };
}

/** True only when the bot should use the answer. */
export function isAnswerable(result: BhauBotResult): boolean {
  return (
    result.eligible &&
    result.confidence >= MIN_CONFIDENCE &&
    result.answer.trim().length > 0
  );
}
