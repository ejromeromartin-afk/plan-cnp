export const CHUNK_RELOAD_STORAGE_KEY = 'plan_cnp_chunk_reload_v1';
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000;

const DYNAMIC_IMPORT_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'error loading dynamically imported module',
  'chunkloaderror',
  'loading chunk ',
  'unable to preload css',
];

function extractErrorMessage(input: unknown): string {
  if (!input) return '';
  if (typeof input === 'string') return input;
  if (input instanceof Error) return input.message || '';
  if (typeof input === 'object') {
    const rec = input as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message) return rec.message;
    if (rec.reason) return extractErrorMessage(rec.reason);
    if (rec.error) return extractErrorMessage(rec.error);
    if (rec.payload) return extractErrorMessage(rec.payload);
  }
  return '';
}

/**
 * Returns true if an error or rejection matches a stale Vite / ES dynamic module chunk fetch failure.
 */
export function isDynamicImportChunkError(input: unknown): boolean {
  const msg = extractErrorMessage(input).toLowerCase();
  if (!msg) return false;
  return DYNAMIC_IMPORT_ERROR_PATTERNS.some((pattern) => msg.includes(pattern));
}

export interface SimpleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Reloads the page at most once within the cooldown window when a stale deployed chunk fails to load,
 * preventing infinite reload loops if the user is offline or the asset is permanently unreachable.
 */
export function attemptSingleChunkReload(
  storage: SimpleStorageLike | null,
  reloadFn: () => void,
  nowMs = Date.now(),
  cooldownMs = CHUNK_RELOAD_COOLDOWN_MS
): boolean {
  try {
    if (storage) {
      const rawPrev = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const prevTs = rawPrev ? Number(rawPrev) : 0;
      if (Number.isFinite(prevTs) && prevTs > 0 && nowMs - prevTs < cooldownMs) {
        return false;
      }
      storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(nowMs));
    }
  } catch {
    // Ignore storage access errors (e.g. strict private browsing) and still attempt reload once.
  }

  reloadFn();
  return true;
}
