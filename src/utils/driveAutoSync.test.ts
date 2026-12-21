import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_BANK_AUTO_SYNC_INTERVAL_MS,
  MAX_PRECACHE_PDF_BYTES,
  needsDrivePdfDownload,
  selectDrivePdfsToPrecache,
  shouldRunDriveBankAutoSync,
  type CachedDrivePdfMeta,
} from './driveAutoSync';
import type { DrivePdfFile } from './driveTopicMatcher';

test('shouldRunDriveBankAutoSync respects offline, inFlight, interval throttle, and force', () => {
  const now = 1_700_000_000_000;

  assert.equal(
    shouldRunDriveBankAutoSync({ lastCheckedAtMs: 0, nowMs: now, isOnline: true, inFlight: false }),
    true
  );
  assert.equal(
    shouldRunDriveBankAutoSync({ lastCheckedAtMs: 0, nowMs: now, isOnline: false }),
    false
  );
  assert.equal(
    shouldRunDriveBankAutoSync({ lastCheckedAtMs: 0, nowMs: now, isOnline: true, inFlight: true }),
    false
  );
  assert.equal(
    shouldRunDriveBankAutoSync({
      lastCheckedAtMs: now - DRIVE_BANK_AUTO_SYNC_INTERVAL_MS + 1000,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldRunDriveBankAutoSync({
      lastCheckedAtMs: now - DRIVE_BANK_AUTO_SYNC_INTERVAL_MS,
      nowMs: now,
    }),
    true
  );
  assert.equal(
    shouldRunDriveBankAutoSync({
      lastCheckedAtMs: now - 500,
      nowMs: now,
      force: true,
    }),
    true
  );
});

test('needsDrivePdfDownload detects missing cache, newer modifiedTime, size mismatch, and skips local files', () => {
  const remote: DrivePdfFile = {
    id: 'drive-10',
    name: 'TEMA 10.pdf',
    mimeType: 'application/pdf',
    modifiedTime: '2026-06-15T10:00:00.000Z',
    size: '120000',
    matchedTema: 10,
    source: 'drive',
  };

  // Missing cache -> download
  assert.equal(needsDrivePdfDownload(null, remote), true);

  // Exact same modifiedTime -> fresh, no download
  assert.equal(
    needsDrivePdfDownload(
      { modifiedTime: '2026-06-15T10:00:00.000Z', byteLength: 120000 },
      remote
    ),
    false
  );

  // Remote is newer -> download
  assert.equal(
    needsDrivePdfDownload(
      { modifiedTime: '2026-06-14T10:00:00.000Z', byteLength: 120000 },
      remote
    ),
    true
  );

  // Cached is newer or equal -> skip
  assert.equal(
    needsDrivePdfDownload(
      { modifiedTime: '2026-06-16T10:00:00.000Z', byteLength: 120000 },
      remote
    ),
    false
  );

  // Local PDFs never download from Drive
  assert.equal(
    needsDrivePdfDownload(null, {
      ...remote,
      id: 'local_10',
      source: 'local',
    }),
    false
  );

  // Without timestamps, size delta triggers refresh
  const noTimeRemote = { ...remote, modifiedTime: undefined, size: '250000' };
  assert.equal(
    needsDrivePdfDownload({ modifiedTime: null, byteLength: 120000 }, noTimeRemote),
    true
  );
  assert.equal(
    needsDrivePdfDownload({ modifiedTime: null, byteLength: 250000 }, noTimeRemote),
    false
  );
});

test('selectDrivePdfsToPrecache prioritizes today topics, uncached before stale, and skips fresh/local/oversized', () => {
  const files: DrivePdfFile[] = [
    {
      id: 'local-1',
      name: 'TEMA 1.pdf',
      mimeType: 'application/pdf',
      matchedTema: 1,
      source: 'local',
    },
    {
      id: 'fresh-2',
      name: 'TEMA 2.pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-10T08:00:00.000Z',
      size: '500000',
      matchedTema: 2,
      source: 'drive',
    },
    {
      id: 'stale-3',
      name: 'TEMA 3.pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-15T12:00:00.000Z',
      size: '500000',
      matchedTema: 3,
      source: 'drive',
    },
    {
      id: 'uncached-5',
      name: 'TEMA 5.pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-15T12:00:00.000Z',
      size: '500000',
      matchedTema: 5,
      source: 'drive',
    },
    {
      id: 'today-14',
      name: 'TEMA 14.pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-15T12:00:00.000Z',
      size: '500000',
      matchedTema: 14,
      source: 'drive',
    },
    {
      id: 'huge-20',
      name: 'TEMA 20.pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-15T12:00:00.000Z',
      size: String(MAX_PRECACHE_PDF_BYTES + 1024),
      matchedTema: 20,
      source: 'drive',
    },
  ];

  const cachedMetaMap: Record<string, CachedDrivePdfMeta> = {
    'fresh-2': {
      fileId: 'fresh-2',
      name: 'TEMA 2.pdf',
      modifiedTime: '2026-06-10T08:00:00.000Z',
      size: '500000',
      matchedTema: 2,
      cachedAt: 1000,
      byteLength: 500000,
    },
    'stale-3': {
      fileId: 'stale-3',
      name: 'TEMA 3.pdf',
      modifiedTime: '2026-06-01T08:00:00.000Z',
      size: '450000',
      matchedTema: 3,
      cachedAt: 1000,
      byteLength: 450000,
    },
  };

  const queue = selectDrivePdfsToPrecache({
    files,
    cachedMetaMap,
    priorityTemas: [14, 3],
  });

  // Priority topics first (14 then 3), then uncached (5). Local-1, fresh-2, and huge-20 are excluded.
  assert.deepEqual(
    queue.map((f) => f.id),
    ['today-14', 'stale-3', 'uncached-5']
  );

  // Without priorityTemas, uncached (5, 14) come before stale (3)
  const defaultQueue = selectDrivePdfsToPrecache({
    files,
    cachedMetaMap,
  });
  assert.deepEqual(
    defaultQueue.map((f) => f.id),
    ['uncached-5', 'today-14', 'stale-3']
  );
});
