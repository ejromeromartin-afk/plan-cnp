import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_AUTO_SYNC_INTERVAL_MS,
  buildDriveTemarioIndex,
  driveTemarioIndexToPdfFiles,
  formatDriveSyncStatus,
  sanitizeDriveTemarioIndex,
  shouldRunDriveAutoSync,
} from './driveTemarioSync';
import { matchFilenameToTema, buildTemaToDriveMap, type DrivePdfFile } from './driveTopicMatcher';
import {
  applyTopicTouches,
  reconcileTopicTouchMapWithReadTopics,
  removeTopicTouch,
} from './forgettingCurve';

test('matchFilenameToTema handles uppercase extensions and spaces before .pdf', () => {
  assert.equal(matchFilenameToTema('TEMA 4 .pdf'), 4);
  assert.equal(matchFilenameToTema('TEMA 7 .PDF'), 7);
  assert.equal(matchFilenameToTema('TEMA 8 .PDF '), 8);
  assert.equal(matchFilenameToTema('Tema 14 - Derechos.pdf'), 14);
});

test('shouldRunDriveAutoSync enforces throttle window and honors force=true', () => {
  const now = Date.parse('2026-06-15T10:05:00.000Z');
  assert.equal(shouldRunDriveAutoSync({ lastSyncedAtIso: null, nowMs: now }), true);
  assert.equal(
    shouldRunDriveAutoSync({
      lastSyncedAtIso: '2026-06-15T10:03:30.000Z',
      nowMs: now,
      minIntervalMs: DRIVE_AUTO_SYNC_INTERVAL_MS,
    }),
    false
  );
  assert.equal(
    shouldRunDriveAutoSync({
      lastSyncedAtIso: '2026-06-15T10:01:59.000Z',
      nowMs: now,
      minIntervalMs: DRIVE_AUTO_SYNC_INTERVAL_MS,
    }),
    true
  );
  assert.equal(
    shouldRunDriveAutoSync({
      lastSyncedAtIso: '2026-06-15T10:04:55.000Z',
      nowMs: now,
      force: true,
    }),
    true
  );
});

test('buildDriveTemarioIndex excludes tests, maps tolerant names, and prefers newest modifiedTime', () => {
  const pdfs: DrivePdfFile[] = [
    {
      id: 'old-4',
      name: 'TEMA 4 .pdf',
      mimeType: 'application/pdf',
      modifiedTime: '2026-05-01T08:00:00.000Z',
      webViewLink: 'https://drive.google.com/file/d/old-4/view',
      matchedTema: null,
      source: 'drive',
    },
    {
      id: 'new-4',
      name: 'TEMA 4 .PDF',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-10T12:00:00.000Z',
      webViewLink: 'https://drive.google.com/file/d/new-4/view',
      matchedTema: null,
      source: 'drive',
    },
    {
      id: 'tema-7',
      name: 'TEMA 7 .PDF',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-11T09:00:00.000Z',
      matchedTema: null,
      source: 'drive',
    },
    {
      id: 'test-7',
      name: 'TEST TEMA 7 .PDF',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-12T09:00:00.000Z',
      matchedTema: 7,
      source: 'drive',
    },
    {
      id: 'tema-8',
      name: 'TEMA 8 .PDF',
      mimeType: 'application/pdf',
      modifiedTime: '2026-06-11T10:00:00.000Z',
      matchedTema: null,
      source: 'drive',
    },
  ];

  const idx = buildDriveTemarioIndex({
    folderId: 'folder-edupol-1',
    folderName: 'TEMARIO EDUPOL',
    pdfs,
    syncedAtIso: '2026-06-15T10:00:00.000Z',
  });

  assert.equal(idx.folderId, 'folder-edupol-1');
  assert.equal(idx.folderName, 'TEMARIO EDUPOL');
  assert.deepEqual(Object.keys(idx.topics).sort(), ['4', '7', '8']);
  assert.equal(idx.topics['4'].fileId, 'new-4');
  assert.equal(idx.topics['7'].fileId, 'tema-7');
  assert.equal(idx.topics['8'].fileId, 'tema-8');

  const sanitized = sanitizeDriveTemarioIndex(idx);
  assert.ok(sanitized);
  const hydrated = driveTemarioIndexToPdfFiles(sanitized);
  assert.equal(hydrated.length, 3);
  assert.deepEqual(
    hydrated.map((f) => f.matchedTema),
    [4, 7, 8]
  );

  // buildTemaToDriveMap also prefers newer modifiedTime within same source
  const map = buildTemaToDriveMap(pdfs);
  assert.equal(map[4]?.id, 'new-4');
  assert.equal(map[7]?.id, 'tema-7');
});

test('formatDriveSyncStatus displays active HH:MM or reconnect prompt clearly', () => {
  const active = formatDriveSyncStatus({
    hasLinkedFolder: true,
    hasToken: true,
    tokenExpired: false,
    lastSyncedAtIso: '2026-06-15T08:30:00.000Z',
    timeZone: 'UTC',
  });
  assert.equal(active.mode, 'active');
  assert.equal(active.label, 'Auto-sync activo · 08:30');

  const reconnect = formatDriveSyncStatus({
    hasLinkedFolder: true,
    hasToken: false,
    tokenExpired: true,
    lastSyncedAtIso: '2026-06-15T08:30:00.000Z',
  });
  assert.equal(reconnect.mode, 'reconnect');
  assert.equal(reconnect.label, 'Reconectar Drive para actualizar');
});

test('reversible topic read state adds and removes Forgetting Curve touches without resurrecting unmarked topics', () => {
  const t1 = applyTopicTouches({}, [14], 'manual', 1000, 0.85);
  assert.ok(t1[14]);
  const removed = removeTopicTouch(t1, 14);
  assert.equal(removed[14], undefined);

  const reconciled = reconcileTopicTouchMapWithReadTopics(
    t1,
    { '14': false, '7': true },
    2000
  );
  assert.equal(reconciled.changed, true);
  assert.equal(reconciled.next[14], undefined);
  assert.ok(reconciled.next[7]);
});
