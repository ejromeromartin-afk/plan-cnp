import {
  isDailyQuotaExhaustedError,
  parseGeminiRetryDelayMs,
} from './geminiErrorUtils.ts';

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-2.5-flash'] as const;

export function buildModelFallbackChain(explicitModel?: string): string[] {
  const ordered = explicitModel
    ? [explicitModel, PRIMARY_GEMINI_MODEL, ...FALLBACK_GEMINI_MODELS]
    : [PRIMARY_GEMINI_MODEL, ...FALLBACK_GEMINI_MODELS];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of ordered) {
    const trimmed = m.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Computes how long a model should be skipped after an error so subsequent requests
 * route directly to healthy fallback models instead of repeatedly hitting 429/404.
 * Returns 0 when no cooldown should be applied.
 */
export function computeModelCooldownMs(error: unknown): number {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();

  if (isDailyQuotaExhaustedError(error)) {
    const parsedMs = parseGeminiRetryDelayMs(error);
    const minMs = 5 * 60 * 1000;
    const maxMs = 24 * 60 * 60 * 1000;
    const defaultMs = 60 * 60 * 1000;
    if (parsedMs === null) return defaultMs;
    return Math.max(minMs, Math.min(maxMs, parsedMs));
  }

  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const parsedMs = parseGeminiRetryDelayMs(error);
    const minMs = 15 * 1000;
    const maxMs = 5 * 60 * 1000;
    const defaultMs = 45 * 1000;
    if (parsedMs === null) return defaultMs;
    return Math.max(minMs, Math.min(maxMs, parsedMs));
  }

  if (lower.includes('404') || lower.includes('not_found') || lower.includes('is not found')) {
    return 30 * 60 * 1000;
  }

  return 0;
}

/**
 * Orders the fallback chain skipping models currently in active cooldown.
 * If every model is in cooldown, falls back to ordering by soonest-expiring cooldown
 * so callers can still attempt recovery instead of deadlocking.
 */
export function buildAvailableModelChain(
  explicitModel: string | undefined,
  cooldownUntilByModel: ReadonlyMap<string, number>,
  nowMs: number = Date.now()
): string[] {
  const fullChain = buildModelFallbackChain(explicitModel);
  const ready: string[] = [];
  const cooling: Array<{ model: string; until: number }> = [];

  for (const model of fullChain) {
    const until = cooldownUntilByModel.get(model) ?? 0;
    if (until > nowMs) {
      cooling.push({ model, until });
    } else {
      ready.push(model);
    }
  }

  if (ready.length > 0) {
    return ready;
  }

  return cooling.sort((a, b) => a.until - b.until).map((entry) => entry.model);
}

/**
 * Returns true if the error should trigger automatic fallback to the next stable model.
 * Only hard authentication/key failures (401/403 API key invalid) stop immediately.
 */
export function shouldFallbackToNextModel(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return false;
  }
  return true;
}
