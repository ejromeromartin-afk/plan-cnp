import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

test('resolveServerGeminiApiKey prefers GEMINI_API_KEY and trims whitespace/quotes', () => {
  const res = resolveServerGeminiApiKey({
    GEMINI_API_KEY: '  "AIzaSyDemoKey123456"  ',
    GOOGLE_API_KEY: 'AIzaSyFallbackKey',
  });
  assert.equal(res.apiKey, 'AIzaSyDemoKey123456');
  assert.equal(res.sourceEnvVar, 'GEMINI_API_KEY');
});

test('resolveServerGeminiApiKey ignores placeholders and falls back to common aliases', () => {
  const res1 = resolveServerGeminiApiKey({
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    GOOGLE_GENERATIVE_AI_API_KEY: "'AIzaSyVercelKey999'",
  });
  assert.equal(res1.apiKey, 'AIzaSyVercelKey999');
  assert.equal(res1.sourceEnvVar, 'GOOGLE_GENERATIVE_AI_API_KEY');

  const res2 = resolveServerGeminiApiKey({
    GEMINI_API_KEY: '   ',
    GOOGLE_API_KEY: 'AIzaSyGoogleApiKey',
  });
  assert.equal(res2.apiKey, 'AIzaSyGoogleApiKey');
  assert.equal(res2.sourceEnvVar, 'GOOGLE_API_KEY');

  const res3 = resolveServerGeminiApiKey({
    VITE_GEMINI_API_KEY: 'AIzaSyViteAliasKey',
  });
  assert.equal(res3.apiKey, 'AIzaSyViteAliasKey');
  assert.equal(res3.sourceEnvVar, 'VITE_GEMINI_API_KEY');
});

test('resolveServerGeminiApiKey returns null when all candidates are empty or placeholders', () => {
  const res = resolveServerGeminiApiKey({
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    GOOGLE_API_KEY: '""',
    API_KEY: '   ',
  });
  assert.equal(res.apiKey, null);
  assert.equal(res.sourceEnvVar, null);
  assert.equal(MISSING_GEMINI_KEY_ERROR_CODE, 'MISSING_API_KEY');
  assert.match(MISSING_GEMINI_KEY_USER_MESSAGE, /Environment Variables/);
  assert.match(MISSING_GEMINI_KEY_USER_MESSAGE, /Settings > Secrets/);
});
