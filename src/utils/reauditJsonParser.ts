/**
 * Safely parses JSON returned by Gemini during batch bank re-audits.
 * Handles markdown code fences, leading/trailing commentary, and direct arrays.
 */
export function parseReauditResultsJson<T = Record<string, unknown>>(
  rawText: string
): T[] {
  let cleaned = String(rawText || '').trim();
  if (!cleaned) {
    throw new Error('EMPTY_REAUDIT_RESPONSE');
  }

  // Strip ```json ... ``` fences if present
  if (cleaned.startsWith('```')) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  // Extract outermost JSON object or array if Gemini wrapped it with text
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  const startIdx =
    firstObj === -1
      ? firstArr
      : firstArr === -1
        ? firstObj
        : Math.min(firstObj, firstArr);

  if (startIdx > 0) {
    cleaned = cleaned.slice(startIdx);
  }

  const lastObj = cleaned.lastIndexOf('}');
  const lastArr = cleaned.lastIndexOf(']');
  const endIdx = Math.max(lastObj, lastArr);
  if (endIdx > 0 && endIdx < cleaned.length - 1) {
    cleaned = cleaned.slice(0, endIdx + 1);
  }

  const parsed = JSON.parse(cleaned) as unknown;
  if (Array.isArray(parsed)) {
    return parsed as T[];
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.results)) return obj.results as T[];
    if (Array.isArray(obj.items)) return obj.items as T[];
    if (Array.isArray(obj.preguntas)) return obj.preguntas as T[];
  }
  throw new Error('INVALID_REAUDIT_SCHEMA');
}

/**
 * Splits a batch into two balanced halves when a large batch truncates or times out.
 */
export function splitBatchInHalf<T>(items: readonly T[]): [T[], T[]] {
  const mid = Math.ceil(items.length / 2);
  return [items.slice(0, mid), items.slice(mid)];
}
