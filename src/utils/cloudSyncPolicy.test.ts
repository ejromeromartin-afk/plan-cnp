import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyHistoryRecord, StudyQuestion } from '../types/study';
import type { BodyWeightEntry, WorkoutLog } from '../types/training';
import {
  describeFirestoreArea,
  formatFriendlyFirestoreError,
  mergeRemoteBodyWeights,
  mergeRemoteStudyHistory,
  mergeRemoteStudyQuestions,
  mergeRemoteWorkoutLogs,
  sanitizeFirestoreDocId,
} from './cloudSyncPolicy';

function makeQ(id: string, ts: number): StudyQuestion {
  return {
    id,
    bloque: 'TEORIA',
    tema: 1,
    enunciado: `Enunciado ${id}`,
    opciones: [
      { texto: 'Opción A', esCorrecta: true },
      { texto: 'Opción B', esCorrecta: false },
      { texto: 'Opción C', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Explicación',
    actualizadaBOE: true,
    origen: 'Test',
    ts,
  };
}

function makeHistory(id: string, date: string): StudyHistoryRecord {
  return {
    id,
    date,
    label: `Simulacro ${id}`,
    mode: 'simulacro',
    total: 100,
    correct: 70,
    wrong: 15,
    blank: 15,
    score: 6.25,
    scoreNoDudas: 6.25,
    dudaCount: 0,
    dudaRight: 0,
    dudaWrong: 0,
    timeSpent: 2400,
    blockStats: {
      A: { c: 30, w: 5, b: 5, t: 40 },
      B: { c: 20, w: 5, b: 5, t: 30 },
      C: { c: 20, w: 5, b: 5, t: 30 },
    },
  };
}

function makeWorkout(id: string, date: string): WorkoutLog {
  return {
    id,
    userId: 'u1',
    date,
    dayKey: 'lunes',
    modality: 'run',
    title: `Entreno ${id}`,
    location: 'Cauce Turia',
    durationMin: 40,
    estimatedKcalBurn: 420,
    distanceKm: 6,
    avgPaceSecPerKm: 270,
    cadenceSpm: 174,
    avgHr: 155,
    splits: [],
    pullupsTotal: 0,
    totalSets: 0,
    effortRpe: 7,
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
    sensations: [],
    notes: '',
    source: 'manual',
  };
}

function makeWeight(id: string, date: string, weightKg: number): BodyWeightEntry {
  return {
    id,
    userId: 'u1',
    date,
    weightKg,
    note: '',
  };
}

test('sanitizeFirestoreDocId produces valid Firestore rule IDs', () => {
  assert.equal(sanitizeFirestoreDocId('q.1 / test:foo'), 'q_1_test_foo');
  assert.equal(sanitizeFirestoreDocId('valid_id-123'), 'valid_id-123');
  assert.match(sanitizeFirestoreDocId('   ', 'q'), /^q_[0-9]+_[a-z0-9]+$/);
});

test('mergeRemoteStudyQuestions respects remote deletions on Tablet while preserving pending offline uploads', () => {
  const qKept = makeQ('q_kept', 100);
  const qDeletedOnIphone = makeQ('q_deleted', 200);
  const qAddedOnIphone = makeQ('q_iphone', 300);
  const qCreatedOfflineOnTablet = makeQ('q_offline', 400);

  const res = mergeRemoteStudyQuestions({
    remoteQuestions: [qKept, qAddedOnIphone],
    localQuestions: [qKept, qDeletedOnIphone, qCreatedOfflineOnTablet],
    pendingUploadIds: new Set(['q_kept', 'q_offline']),
  });

  // q_deleted was NOT pending upload -> must NOT be resurrected back into Firestore
  assert.deepEqual(
    res.merged.map((q) => q.id),
    ['q_offline', 'q_iphone', 'q_kept']
  );
  assert.deepEqual(
    res.toUpload.map((q) => q.id),
    ['q_offline']
  );
  // q_kept is now confirmed on server
  assert.deepEqual(res.confirmedUploadedIds, ['q_kept']);
});

test('mergeRemoteStudyQuestions preserves pending local re-audit edits when remote still holds stale pre-audit copy', () => {
  const staleRemote: StudyQuestion = {
    ...makeQ('q_audit', 100),
    auditVersion: 'legacy',
    retroalimentacion: 'Explicación antigua',
  };
  const localReaudited: StudyQuestion = {
    ...makeQ('q_audit', 100),
    auditVersion: '2026-v2',
    retroalimentacion: 'Explicación actualizada BOE 2026',
    opciones: [
      { texto: 'Opción A', esCorrecta: false },
      { texto: 'Opción B', esCorrecta: true },
      { texto: 'Opción C', esCorrecta: false },
    ],
  };

  // While upload is pending and remote is stale, keep local version and keep queued for upload
  const pendingRes = mergeRemoteStudyQuestions({
    remoteQuestions: [staleRemote],
    localQuestions: [localReaudited],
    pendingUploadIds: new Set(['q_audit']),
  });
  assert.equal(pendingRes.merged.length, 1);
  assert.equal(pendingRes.merged[0].auditVersion, '2026-v2');
  assert.equal(pendingRes.merged[0].retroalimentacion, 'Explicación actualizada BOE 2026');
  assert.deepEqual(pendingRes.toUpload.map((q) => q.id), ['q_audit']);
  assert.deepEqual(pendingRes.confirmedUploadedIds, []);

  // Once remote reflects the re-audited content, confirm upload and stop re-uploading
  const syncedRes = mergeRemoteStudyQuestions({
    remoteQuestions: [localReaudited],
    localQuestions: [localReaudited],
    pendingUploadIds: new Set(['q_audit']),
  });
  assert.equal(syncedRes.merged.length, 1);
  assert.deepEqual(syncedRes.toUpload, []);
  assert.deepEqual(syncedRes.confirmedUploadedIds, ['q_audit']);
});

test('mergeRemoteStudyHistory, mergeRemoteWorkoutLogs and mergeRemoteBodyWeights prioritize remote truth', () => {
  const hRes = mergeRemoteStudyHistory({
    remoteHistory: [makeHistory('h_remote', '2026-12-05T10:00:00Z')],
    localHistory: [
      makeHistory('h_stale_deleted', '2026-12-01T10:00:00Z'),
      makeHistory('h_pending', '2026-12-06T10:00:00Z'),
    ],
    pendingUploadIds: new Set(['h_pending']),
  });
  assert.deepEqual(
    hRes.merged.map((h) => h.id),
    ['h_pending', 'h_remote']
  );
  assert.deepEqual(
    hRes.toUpload.map((h) => h.id),
    ['h_pending']
  );

  const wRes = mergeRemoteWorkoutLogs({
    remoteLogs: [makeWorkout('wl_remote', '2026-12-05')],
    localLogs: [
      makeWorkout('wl_old_deleted', '2026-12-02'),
      makeWorkout('wl_offline', '2026-12-06'),
    ],
    pendingUploadIds: new Set(['wl_offline']),
  });
  assert.deepEqual(
    wRes.merged.map((l) => l.id),
    ['wl_offline', 'wl_remote']
  );
  assert.deepEqual(
    wRes.toUpload.map((l) => l.id),
    ['wl_offline']
  );
  assert.deepEqual(wRes.toUpdate, []);

  // Pending local date edit on an existing remote workout is preserved and queued in toUpdate
  const wEditRes = mergeRemoteWorkoutLogs({
    remoteLogs: [makeWorkout('wl_edit', '2026-12-15')],
    localLogs: [{ ...makeWorkout('wl_edit', '2026-12-14'), dayKey: 'lunes' }],
    pendingUploadIds: new Set(['wl_edit']),
  });
  assert.equal(wEditRes.merged[0]?.date, '2026-12-14');
  assert.equal(wEditRes.merged[0]?.dayKey, 'lunes');
  assert.deepEqual(wEditRes.toUpload, []);
  assert.deepEqual(wEditRes.toUpdate.map((l) => l.id), ['wl_edit']);
  assert.deepEqual(wEditRes.confirmedUploadedIds, []);

  const bwRes = mergeRemoteBodyWeights({
    remoteWeights: [makeWeight('bw_remote', '2026-12-05', 75.4)],
    localWeights: [
      makeWeight('bw_old_deleted', '2026-12-01', 76.0),
      makeWeight('bw_offline', '2026-12-06', 75.1),
    ],
    pendingUploadIds: new Set(['bw_offline']),
  });
  assert.deepEqual(
    bwRes.merged.map((w) => w.id),
    ['bw_offline', 'bw_remote']
  );
  assert.deepEqual(
    bwRes.toUpload.map((w) => w.id),
    ['bw_offline']
  );
});

test('formatFriendlyFirestoreError categorizes unauthenticated, permission, offline, quota and validation errors in Spanish', () => {
  assert.equal(describeFirestoreArea('users/abc/weeklySchedule/current'), 'Horario');
  assert.equal(describeFirestoreArea('users/abc/studyQuestions'), 'Banco de preguntas v2');

  const unauth = formatFriendlyFirestoreError({
    error: new Error('unauthenticated'),
    operation: 'write',
    path: 'users/abc/weeklySchedule/current',
    hasUser: false,
  });
  assert.equal(unauth.category, 'unauthenticated');
  assert.match(unauth.message, /sesión de Google/i);

  const perm = formatFriendlyFirestoreError({
    error: new Error('Missing or insufficient permissions (permission-denied)'),
    operation: 'write',
    path: 'users/abc/studyQuestions/q1',
    hasUser: true,
    emailVerified: false,
  });
  assert.equal(perm.category, 'permission');
  assert.match(perm.message, /Permiso denegado/i);
  assert.match(perm.message, /correo verificado/i);

  const offline = formatFriendlyFirestoreError({
    error: new Error('Failed to get document because the client is offline (unavailable)'),
    operation: 'read',
    path: 'users/abc/workoutLogs',
    hasUser: true,
  });
  assert.equal(offline.category, 'offline');
  assert.match(offline.message, /Sin conexión/i);

  const quota = formatFriendlyFirestoreError({
    error: new Error(
      "FirebaseError: [code=resource-exhausted]: Quota limit exceeded. Cause - Quota exceeded for quota metric 'Free daily write units per project (free tier database)'"
    ),
    operation: 'write',
    path: 'users/abc/studyHistory/h1',
    hasUser: true,
  });
  assert.equal(quota.category, 'quota');
  assert.match(quota.message, /límite diario/i);
});

test('isFirestoreQuotaError and shouldPublishCoachSnapshot block runaway writes and duplicate publishes', async () => {
  const { isFirestoreQuotaError, shouldPublishCoachSnapshot } = await import('./cloudSyncPolicy');

  assert.equal(
    isFirestoreQuotaError(
      new Error("FirebaseError: [code=resource-exhausted]: Quota limit exceeded. Free daily write units per project")
    ),
    true
  );
  assert.equal(isFirestoreQuotaError(new Error('permission-denied')), false);

  // Identical signature must never auto-republish (prevents infinite 1.5s write loops)
  assert.equal(
    shouldPublishCoachSnapshot({
      currentSignature: '{"todayKcal":1800}',
      lastPublishedSignature: '{"todayKcal":1800}',
      quotaPaused: false,
      force: false,
    }),
    false
  );
  // Changed signature publishes when not paused
  assert.equal(
    shouldPublishCoachSnapshot({
      currentSignature: '{"todayKcal":2100}',
      lastPublishedSignature: '{"todayKcal":1800}',
      quotaPaused: false,
      force: false,
    }),
    true
  );
  // Quota pause suppresses automatic background writes
  assert.equal(
    shouldPublishCoachSnapshot({
      currentSignature: '{"todayKcal":2100}',
      lastPublishedSignature: '{"todayKcal":1800}',
      quotaPaused: true,
      force: false,
    }),
    false
  );
  // Explicit manual force still works when user triggers manual Sync
  assert.equal(
    shouldPublishCoachSnapshot({
      currentSignature: '{"todayKcal":2100}',
      lastPublishedSignature: '{"todayKcal":2100}',
      quotaPaused: false,
      force: true,
    }),
    true
  );
});

test('computeNextPacificMidnightMs, isFirestoreQuotaSdkLogMessage, and buildFirestoreUpgradeConsoleUrl handle daily quota reset safely', async () => {
  const {
    computeNextPacificMidnightMs,
    isFirestoreQuotaSdkLogMessage,
    buildFirestoreUpgradeConsoleUrl,
  } = await import('./cloudSyncPolicy');

  const now = Date.UTC(2026, 11, 7, 11, 37, 0); // 03:37 AM PST
  const nextMidnight = computeNextPacificMidnightMs(now);
  const deltaHours = (nextMidnight - now) / (3600 * 1000);
  // 03:37 PST -> next midnight PST is ~20.4 hours ahead (+5 min safety margin)
  assert.ok(deltaHours > 19.5 && deltaHours < 21.5, `Expected ~20.4h, got ${deltaHours}`);

  assert.equal(
    isFirestoreQuotaSdkLogMessage(
      "Firestore (13.4.0): FirebaseError: [code=resource-exhausted]: Quota limit exceeded. Cause - Quota exceeded for quota metric 'Free daily write units per project (free tier database)'"
    ),
    true
  );
  assert.equal(isFirestoreQuotaSdkLogMessage('Could not reach Cloud Firestore backend.'), false);

  assert.equal(
    buildFirestoreUpgradeConsoleUrl(
      'gen-lang-client-0016083584',
      'ai-studio-1a5c24f1-b5bd-4c4f-a6e0-ba04fae40f66'
    ),
    'https://console.firebase.google.com/project/gen-lang-client-0016083584/firestore/databases/ai-studio-1a5c24f1-b5bd-4c4f-a6e0-ba04fae40f66/data?openUpgradeDialog=true'
  );
});
