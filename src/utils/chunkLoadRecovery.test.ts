import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  attemptSingleChunkReload,
  isDynamicImportChunkError,
} from './chunkLoadRecovery';

test('isDynamicImportChunkError detects Vite and ES dynamic module load errors', () => {
  assert.equal(
    isDynamicImportChunkError(
      new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/pdf-abc123.js')
    ),
    true
  );
  assert.equal(isDynamicImportChunkError('Importing a module script failed.'), true);
  assert.equal(isDynamicImportChunkError({ reason: { message: 'ChunkLoadError: Loading chunk 12 failed.' } }), true);
  assert.equal(isDynamicImportChunkError(new Error('Network timeout on /api/test')), false);
});

test('attemptSingleChunkReload reloads once and blocks infinite reload loops during cooldown', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  let reloadCount = 0;
  const reload = () => {
    reloadCount += 1;
  };

  const t0 = 1_000_000;
  assert.equal(attemptSingleChunkReload(mockStorage, reload, t0), true);
  assert.equal(reloadCount, 1);

  // Within cooldown -> must NOT reload again
  assert.equal(attemptSingleChunkReload(mockStorage, reload, t0 + 5_000), false);
  assert.equal(reloadCount, 1);

  // After cooldown -> allowed again
  assert.equal(attemptSingleChunkReload(mockStorage, reload, t0 + CHUNK_RELOAD_COOLDOWN_MS + 1), true);
  assert.equal(reloadCount, 2);
});
