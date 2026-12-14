export interface FriendlyGeminiError {
  status: number;
  message: string;
}

/**
 * Detects non-transient billing / depleted prepayment credits errors (HTTP 402).
 * Note: Google's 402 responses also include `"status":"RESOURCE_EXHAUSTED"`,
 * so billing errors MUST be checked before generic transient quota/rate-limit checks.
 */
export function isBillingOrCreditsError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  return (
    lower.includes('"code":402') ||
    lower.includes('code: 402') ||
    lower.includes('status 402') ||
    lower.includes('http 402') ||
    lower.includes('prepayment credits') ||
    lower.includes('credits are depleted') ||
    lower.includes('billing#prepay') ||
    lower.includes('payment required')
  );
}

/**
 * Parses Google API RetryInfo delay (e.g. `"retryDelay":"69173s"` or `"Please retry in 19h12m53s"`).
 * Returns delay in milliseconds, or null if not present.
 */
export function parseGeminiRetryDelayMs(err: unknown): number | null {
  const raw = err instanceof Error ? err.message : String(err || '');

  // Match JSON field: "retryDelay":"69173s" or "retryDelay": "45.2s"
  const jsonSecMatch = raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (jsonSecMatch) {
    const secs = Number(jsonSecMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.round(secs * 1000);
    }
  }

  // Match human message: "Please retry in 19h12m53.02s." or "Please retry in 42s"
  const humanMatch = raw.match(/please retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (humanMatch) {
    const hours = Number(humanMatch[1] || 0);
    const mins = Number(humanMatch[2] || 0);
    const secs = Number(humanMatch[3] || 0);
    const totalSecs = hours * 3600 + mins * 60 + secs;
    if (Number.isFinite(totalSecs) && totalSecs > 0) {
      return Math.round(totalSecs * 1000);
    }
  }

  return null;
}

/**
 * Detects Free Tier / Per-Day quota exhaustion (e.g. GenerateRequestsPerDayPerProjectPerModel-FreeTier,
 * "requests per day limit exceeded", or a 429 with retryDelay >= 5 minutes).
 * Retrying these errors 800ms later is guaranteed to fail and only spams 429 errors.
 */
export function isDailyQuotaExhaustedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  const isQuotaOr429 =
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota');

  if (!isQuotaOr429) {
    return false;
  }

  if (
    lower.includes('requests per day') ||
    lower.includes('per day limit') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('perdayperproject') ||
    lower.includes('daily limit') ||
    lower.includes('generate_content_free_tier_requests')
  ) {
    return true;
  }

  const retryMs = parseGeminiRetryDelayMs(err);
  if (retryMs !== null && retryMs >= 5 * 60 * 1000) {
    return true;
  }

  return false;
}

/**
 * Returns true only for genuinely transient errors worth retrying briefly.
 * Billing / depleted credits (402), invalid API key (403), and daily quota exhaustion (429 PerDay)
 * are NOT transient and should jump immediately to a fallback model without retrying the same model.
 */
export function isTransientGeminiError(err: unknown): boolean {
  if (isBillingOrCreditsError(err) || isDailyQuotaExhaustedError(err)) {
    return false;
  }
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('"code":403') ||
    lower.includes('"code":400')
  ) {
    return false;
  }
  return (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('deadline') ||
    lower.includes('timeout') ||
    lower.includes('abort') ||
    lower.includes('econnreset')
  );
}

export function extractFriendlyGeminiError(
  err: unknown,
  fallbackMsg: string
): FriendlyGeminiError {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (isBillingOrCreditsError(err)) {
    return {
      status: 402,
      message:
        'Tu proyecto de AI Studio se ha quedado sin créditos prepago de Gemini (Error 402). Abre Settings > Secrets en AI Studio y vincula una clave de API de Gemini con cuota gratuita o saldo activo.',
    };
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('"code":403') ||
    lower.includes('403')
  ) {
    return {
      status: 403,
      message:
        'La clave de Gemini API no es válida o no tiene permisos. Revísala en Settings > Secrets.',
    };
  }
  if (
    lower.includes('"code":404') ||
    lower.includes('status 404') ||
    lower.includes('http 404') ||
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('not supported for generatecontent')
  ) {
    return {
      status: 404,
      message:
        'Modelo de Gemini no encontrado o no disponible en esta cuenta (HTTP 404). Reintenta para usar un modelo de respaldo válido.',
    };
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      status: 503,
      message:
        'Los servidores de Gemini están saturados temporalmente. Espera unos segundos y pulsa Reintentar.',
    };
  }
  if (isDailyQuotaExhaustedError(err)) {
    return {
      status: 429,
      message:
        'Se ha alcanzado el límite diario gratuito de peticiones de Gemini en este modelo. Espera a que se reinicie la cuota o selecciona una clave API con facturación activa en Settings > Secrets para ampliar el límite.',
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Se ha alcanzado temporalmente el límite de peticiones de Gemini. Inténtalo de nuevo en un minuto.',
    };
  }
  return {
    status: 500,
    message: fallbackMsg,
  };
}
