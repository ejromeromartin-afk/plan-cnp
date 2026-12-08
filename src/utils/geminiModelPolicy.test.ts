import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAvailableModelChain,
  buildModelFallbackChain,
  computeModelCooldownMs,
  FALLBACK_GEMINI_MODELS,
  PRIMARY_GEMINI_MODEL,
  shouldFallbackToNextModel,
} from './geminiModelPolicy';

test('PRIMARY_GEMINI_MODEL is gemini-4-hydrogen with stable fallbacks', () => {
  assert.equal(PRIMARY_GEMINI_MODEL, 'gemini-4-hydrogen');
  assert.ok(FALLBACK_GEMINI_MODELS.includes('gemini-3.1-flash-lite'));
  assert.ok(FALLBACK_GEMINI_MODELS.includes('gemini-2.5-flash'));
});

test('buildModelFallbackChain deduplicates and preserves priority order', () => {
  const defaultChain = buildModelFallbackChain();
  assert.deepEqual(defaultChain, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']);

  const explicitChain = buildModelFallbackChain('gemini-4-hydrogen');
  assert.deepEqual(explicitChain, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']);

  const customChain = buildModelFallbackChain('custom-fast-model');
  assert.equal(customChain[0], 'custom-fast-model');
  assert.equal(customChain[1], 'gemini-4-hydrogen');
});

test('computeModelCooldownMs assigns long cooldown for daily quota and short cooldown for rate limits', () => {
  const dailyErr = new Error(
    '{"error":{"code":429,"message":"Generate content requests per day limit exceeded on Free Tier","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"69173s"}]}}'
  );
  assert.equal(computeModelCooldownMs(dailyErr), 69173 * 1000);

  const rpmErr = new Error('{"error":{"code":429,"message":"Too many requests","status":"RESOURCE_EXHAUSTED"}}');
  assert.equal(computeModelCooldownMs(rpmErr), 45 * 1000);

  const notFoundErr = new Error('404 NOT_FOUND model is not found');
  assert.equal(computeModelCooldownMs(notFoundErr), 30 * 60 * 1000);

  const overloadErr = new Error('503 UNAVAILABLE overloaded');
  assert.equal(computeModelCooldownMs(overloadErr), 0);
});

test('buildAvailableModelChain skips models in cooldown and recovers automatically when cooldown expires', () => {
  const now = 1_700_000_000_000;
  const cooldowns = new Map<string, number>([['gemini-4-hydrogen', now + 69173 * 1000]]);

  // Immediately routes to gemini-3.1-flash-lite without hitting exhausted gemini-4-hydrogen again
  assert.deepEqual(buildAvailableModelChain(undefined, cooldowns, now), [
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
  ]);

  // Once cooldown expires, gemini-4-hydrogen automatically returns to primary position
  assert.deepEqual(buildAvailableModelChain(undefined, cooldowns, now + 70000 * 1000), [
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
  ]);

  // Safety net: if all models are cooling down, order by soonest-expiring cooldown
  const allCooling = new Map<string, number>([
    ['gemini-4-hydrogen', now + 60_000_000],
    ['gemini-3.1-flash-lite', now + 30_000],
    ['gemini-2.5-flash', now + 10_000],
  ]);
  assert.deepEqual(buildAvailableModelChain(undefined, allCooling, now), [
    'gemini-2.5-flash',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
  ]);
});

test('shouldFallbackToNextModel falls back on 429/500/not-found but stops on invalid API key', () => {
  assert.equal(shouldFallbackToNextModel(new Error('429 RESOURCE_EXHAUSTED quota exceeded')), true);
  assert.equal(shouldFallbackToNextModel(new Error('404 model not found')), true);
  assert.equal(shouldFallbackToNextModel(new Error('503 Service Unavailable')), true);
  assert.equal(shouldFallbackToNextModel(new Error('API_KEY_INVALID')), false);
  assert.equal(shouldFallbackToNextModel(new Error('403 PERMISSION_DENIED')), false);
});
