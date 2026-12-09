/**
 * Server-side Gemini API key resolution shared by Express (`server.ts`)
 * and Vercel serverless functions (`api/*`).
 *
 * Strictly server-only — never imported from client bundles.
 */

const PLACEHOLDER_KEYS = new Set([
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_API_KEY',
  'REPLACE_ME',
  'CHANGEME',
  'UNDEFINED',
  'NULL',
]);

const ENV_KEY_PRIORITY = [
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_API_KEY',
  'API_KEY',
  'VITE_GEMINI_API_KEY',
] as const;

export type GeminiEnvKeyName = (typeof ENV_KEY_PRIORITY)[number];

export interface ResolvedServerGeminiKey {
  apiKey: string | null;
  sourceEnvVar: GeminiEnvKeyName | null;
}

function sanitizeEnvValue(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return null;
  if (PLACEHOLDER_KEYS.has(cleaned.toUpperCase())) return null;
  return cleaned;
}

export function resolveServerGeminiApiKey(
  env: Record<string, string | undefined> = process.env
): ResolvedServerGeminiKey {
  for (const keyName of ENV_KEY_PRIORITY) {
    const cleaned = sanitizeEnvValue(env[keyName]);
    if (cleaned) {
      return { apiKey: cleaned, sourceEnvVar: keyName };
    }
  }
  return { apiKey: null, sourceEnvVar: null };
}

export const MISSING_GEMINI_KEY_ERROR_CODE = 'MISSING_API_KEY';

export const MISSING_GEMINI_KEY_USER_MESSAGE =
  'No se encontró GEMINI_API_KEY en el servidor. Si usas Vercel, añádela en Settings > Environment Variables (con nombre GEMINI_API_KEY) y haz Redeploy; si usas AI Studio, configúrala en Settings > Secrets.';
