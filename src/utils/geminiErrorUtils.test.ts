import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFriendlyGeminiError,
  isBillingOrCreditsError,
  isDailyQuotaExhaustedError,
  isTransientGeminiError,
  parseGeminiRetryDelayMs,
} from './geminiErrorUtils';

test('detects HTTP 402 prepayment credits depleted as non-transient billing error even with RESOURCE_EXHAUSTED status', () => {
  const err = new Error(
    '{"error":{"code":402,"message":"Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing. Learn more at https://ai.google.dev/gemini-api/docs/billing#prepay. ","status":"RESOURCE_EXHAUSTED"}}'
  );

  assert.equal(isBillingOrCreditsError(err), true);
  assert.equal(isTransientGeminiError(err), false);

  const friendly = extractFriendlyGeminiError(err, 'Fallback');
  assert.equal(friendly.status, 402);
  assert.match(friendly.message, /créditos prepago de Gemini/i);
  assert.match(friendly.message, /Settings > Secrets/i);
});

test('detects Free Tier daily quota exhaustion (20 req/day) as non-transient and parses retryDelay', () => {
  const errDaily = new Error(
    '{"error":{"code":429,"message":"You exceeded your current quota... Generate content requests per day limit exceeded on Free Tier... Please retry in 19h12m53.028312013s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"20"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"69173s"}]}}'
  );

  assert.equal(isDailyQuotaExhaustedError(errDaily), true);
  assert.equal(isTransientGeminiError(errDaily), false);
  assert.equal(parseGeminiRetryDelayMs(errDaily), 69173 * 1000);

  const friendly = extractFriendlyGeminiError(errDaily, 'Fallback');
  assert.equal(friendly.status, 429);
  assert.match(friendly.message, /límite diario gratuito/i);
  assert.match(friendly.message, /Settings > Secrets/i);
});

test('still treats genuine short 429 rate-limit and 503 overload as transient', () => {
  const err503 = new Error('{"error":{"code":503,"message":"The model is overloaded","status":"UNAVAILABLE"}}');
  const err429 = new Error('{"error":{"code":429,"message":"Too many requests","status":"RESOURCE_EXHAUSTED"}}');

  assert.equal(isBillingOrCreditsError(err503), false);
  assert.equal(isDailyQuotaExhaustedError(err503), false);
  assert.equal(isTransientGeminiError(err503), true);
  assert.equal(extractFriendlyGeminiError(err503, 'Fallback').status, 503);

  assert.equal(isBillingOrCreditsError(err429), false);
  assert.equal(isDailyQuotaExhaustedError(err429), false);
  assert.equal(isTransientGeminiError(err429), true);
  assert.equal(extractFriendlyGeminiError(err429, 'Fallback').status, 429);
});

test('treats 403 invalid API key as non-transient', () => {
  const err403 = new Error('{"error":{"code":403,"message":"API_KEY_INVALID","status":"PERMISSION_DENIED"}}');
  assert.equal(isTransientGeminiError(err403), false);
  assert.equal(extractFriendlyGeminiError(err403, 'Fallback').status, 403);
});

test('extracts HTTP 404 model NOT_FOUND with clear Spanish message', () => {
  const err404 = new Error(
    '{"error":{"code":404,"message":"models/gemini-1.5-flash is not found for API version v1beta","status":"NOT_FOUND"}}'
  );
  assert.equal(isTransientGeminiError(err404), false);
  const friendly = extractFriendlyGeminiError(err404, 'Fallback');
  assert.equal(friendly.status, 404);
  assert.match(friendly.message, /modelo de Gemini|no disponible|404/i);
});
