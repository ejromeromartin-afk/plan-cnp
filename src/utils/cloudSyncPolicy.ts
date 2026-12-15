import type { StudyHistoryRecord, StudyQuestion } from '../types/study';
import type { BodyWeightEntry, WorkoutLog } from '../types/training';

/**
 * Pure cross-device synchronization helpers for Plan CNP (iPhone <-> Tablet via Firestore).
 *
 * Core invariant:
 * - Remote Firestore data is the source of truth across devices.
 * - Local cached items that were NOT freshly created offline on this device (i.e. not in
 *   `pendingUploadIds`) are NEVER resurrected back into Firestore when another device deletes
 *   or updates them.
 * - Items genuinely created while offline or before sign-in (`pendingUploadIds`) ARE preserved
 *   and queued for upload to Firestore once connected.
 */

export function sanitizeFirestoreDocId(rawId: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 100);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function areStudyQuestionsEquivalent(a: StudyQuestion, b: StudyQuestion): boolean {
  if (
    a.bloque !== b.bloque ||
    a.tema !== b.tema ||
    a.enunciado !== b.enunciado ||
    a.permitirBarajado !== b.permitirBarajado ||
    a.retroalimentacion !== b.retroalimentacion ||
    a.actualizadaBOE !== b.actualizadaBOE ||
    (a.notaActualizacion || '') !== (b.notaActualizacion || '') ||
    (a.auditVersion || '') !== (b.auditVersion || '')
  ) {
    return false;
  }
  if (a.opciones.length !== b.opciones.length) return false;
  for (let i = 0; i < a.opciones.length; i += 1) {
    if (
      a.opciones[i]?.texto !== b.opciones[i]?.texto ||
      Boolean(a.opciones[i]?.esCorrecta) !== Boolean(b.opciones[i]?.esCorrecta)
    ) {
      return false;
    }
  }
  return true;
}

export function mergeRemoteStudyQuestions(params: {
  remoteQuestions: StudyQuestion[];
  localQuestions: StudyQuestion[];
  pendingUploadIds: ReadonlySet<string>;
  pendingDeleteIds?: ReadonlySet<string>;
}): {
  merged: StudyQuestion[];
  toUpload: StudyQuestion[];
  confirmedUploadedIds: string[];
} {
  const { remoteQuestions, localQuestions, pendingUploadIds, pendingDeleteIds } = params;
  const deleted = pendingDeleteIds ?? new Set<string>();

  const remoteById = new Map<string, StudyQuestion>();
  for (const q of remoteQuestions) {
    if (!deleted.has(q.id)) {
      remoteById.set(q.id, q);
    }
  }

  const confirmedUploadedIds: string[] = [];
  const toUpload: StudyQuestion[] = [];

  for (const q of localQuestions) {
    if (deleted.has(q.id)) continue;
    const remoteExisting = remoteById.get(q.id);
    if (remoteExisting) {
      if (pendingUploadIds.has(q.id)) {
        if (areStudyQuestionsEquivalent(remoteExisting, q)) {
          confirmedUploadedIds.push(q.id);
        } else {
          // Local copy holds unsynced edits (e.g. re-audit updates) while offline/quota-paused
          remoteById.set(q.id, q);
          toUpload.push(q);
        }
      }
      continue;
    }
    // Only keep & upload items genuinely created locally on this device and not yet synced
    if (pendingUploadIds.has(q.id)) {
      toUpload.push(q);
    }
  }

  const mergedById = new Map<string, StudyQuestion>(remoteById);
  for (const q of toUpload) {
    mergedById.set(q.id, q);
  }
  const merged = Array.from(mergedById.values()).sort(
    (a, b) => (b.ts || 0) - (a.ts || 0)
  );

  return { merged, toUpload, confirmedUploadedIds };
}

export function mergeRemoteStudyHistory(params: {
  remoteHistory: StudyHistoryRecord[];
  localHistory: StudyHistoryRecord[];
  pendingUploadIds: ReadonlySet<string>;
}): {
  merged: StudyHistoryRecord[];
  toUpload: StudyHistoryRecord[];
  confirmedUploadedIds: string[];
} {
  const { remoteHistory, localHistory, pendingUploadIds } = params;
  const remoteIds = new Set(remoteHistory.map((h) => h.id));
  const confirmedUploadedIds: string[] = [];
  const toUpload: StudyHistoryRecord[] = [];

  for (const h of localHistory) {
    if (remoteIds.has(h.id)) {
      if (pendingUploadIds.has(h.id)) {
        confirmedUploadedIds.push(h.id);
      }
      continue;
    }
    if (pendingUploadIds.has(h.id)) {
      toUpload.push(h);
    }
  }

  const merged = [...remoteHistory, ...toUpload].sort((a, b) => b.date.localeCompare(a.date));
  return { merged, toUpload, confirmedUploadedIds };
}

export function mergeRemoteWorkoutLogs(params: {
  remoteLogs: WorkoutLog[];
  localLogs: WorkoutLog[];
  pendingUploadIds: ReadonlySet<string>;
}): {
  merged: WorkoutLog[];
  toUpload: WorkoutLog[];
  toUpdate: WorkoutLog[];
  confirmedUploadedIds: string[];
} {
  const { remoteLogs, localLogs, pendingUploadIds } = params;
  const remoteById = new Map<string, WorkoutLog>();
  for (const r of remoteLogs) {
    remoteById.set(r.id, r);
  }
  const confirmedUploadedIds: string[] = [];
  const toUpload: WorkoutLog[] = [];
  const toUpdate: WorkoutLog[] = [];

  for (const l of localLogs) {
    const remoteExisting = remoteById.get(l.id);
    if (remoteExisting) {
      if (pendingUploadIds.has(l.id)) {
        if (remoteExisting.date === l.date && remoteExisting.dayKey === l.dayKey) {
          confirmedUploadedIds.push(l.id);
        } else {
          // Local copy holds an unsynced date/dayKey change while offline/quota-paused
          remoteById.set(l.id, l);
          toUpdate.push(l);
        }
      }
      continue;
    }
    if (pendingUploadIds.has(l.id)) {
      toUpload.push(l);
    }
  }

  const mergedById = new Map<string, WorkoutLog>(remoteById);
  for (const l of toUpload) {
    mergedById.set(l.id, l);
  }
  const merged = Array.from(mergedById.values()).sort((a, b) => b.date.localeCompare(a.date));
  return { merged, toUpload, toUpdate, confirmedUploadedIds };
}

export function mergeRemoteBodyWeights(params: {
  remoteWeights: BodyWeightEntry[];
  localWeights: BodyWeightEntry[];
  pendingUploadIds: ReadonlySet<string>;
}): {
  merged: BodyWeightEntry[];
  toUpload: BodyWeightEntry[];
  confirmedUploadedIds: string[];
} {
  const { remoteWeights, localWeights, pendingUploadIds } = params;
  const remoteIds = new Set(remoteWeights.map((w) => w.id));
  const confirmedUploadedIds: string[] = [];
  const toUpload: BodyWeightEntry[] = [];

  for (const w of localWeights) {
    if (remoteIds.has(w.id)) {
      if (pendingUploadIds.has(w.id)) {
        confirmedUploadedIds.push(w.id);
      }
      continue;
    }
    if (pendingUploadIds.has(w.id)) {
      toUpload.push(w);
    }
  }

  const merged = [...remoteWeights, ...toUpload].sort((a, b) => b.date.localeCompare(a.date));
  return { merged, toUpload, confirmedUploadedIds };
}

export type FirestoreErrorCategory =
  | 'unauthenticated'
  | 'permission'
  | 'offline'
  | 'quota'
  | 'validation'
  | 'unknown';

export interface FriendlyFirestoreError {
  category: FirestoreErrorCategory;
  area: string;
  message: string;
  rawError: string;
  path: string | null;
}

export function describeFirestoreArea(path: string | null): string {
  const p = (path || '').toLowerCase();
  if (p.includes('weeklyschedule')) return 'Horario';
  if (p.includes('studyquestions')) return 'Banco de preguntas v2';
  if (p.includes('studyhistory')) return 'Historial de pruebas';
  if (p.includes('studystate')) return 'Estado de estudio';
  if (p.includes('workoutlogs')) return 'Entrenamientos';
  if (p.includes('bodyweights')) return 'Pesajes';
  if (p.includes('strengthprogress')) return 'Marcas de fuerza';
  if (p.includes('weeklytrainingplan')) return 'Plan de entrenamiento semanal';
  if (p.includes('strengthplans') || p.includes('runplans')) return 'Planes de entrenamiento';
  if (p.includes('profile')) return 'Perfil y objetivos';
  if (p.includes('nutritionstate')) return 'Nutrición';
  if (p.includes('coachsnapshots')) return 'Panel del preparador';
  return 'Firebase Firestore';
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const rawError = error instanceof Error ? error.message : String(error || '');
  const lower = `${code} ${rawError}`.toLowerCase();
  return (
    lower.includes('resource-exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('free daily write units') ||
    lower.includes('free daily read units')
  );
}

export function isFirestoreQuotaSdkLogMessage(message: string): boolean {
  return isFirestoreQuotaError(message);
}

/**
 * Computes the UTC timestamp (ms) of the next midnight in America/Los_Angeles
 * (when Firestore Enterprise free-tier daily quota resets), with at least a
 * 15-minute minimum buffer and a safe 6-hour fallback if Intl TZ is unavailable.
 */
export function computeNextPacificMidnightMs(nowMs = Date.now()): number {
  const minPauseMs = 15 * 60 * 1000;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(nowMs));
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
    const elapsedTodaySec = hour * 3600 + minute * 60 + second;
    const remainingSec = Math.max(1, 24 * 3600 - elapsedTodaySec);
    // Add 5-minute safety margin after Pacific midnight for quota reset propagation
    const candidateMs = nowMs + (remainingSec + 300) * 1000;
    return Math.max(nowMs + minPauseMs, candidateMs);
  } catch {
    return nowMs + 6 * 60 * 60 * 1000;
  }
}

export function buildFirestoreUpgradeConsoleUrl(
  projectId: string,
  databaseId: string
): string {
  const safeProject = encodeURIComponent(projectId.trim());
  const safeDb = encodeURIComponent((databaseId || '(default)').trim());
  return `https://console.firebase.google.com/project/${safeProject}/firestore/databases/${safeDb}/data?openUpgradeDialog=true`;
}

export function shouldPublishCoachSnapshot(params: {
  currentSignature: string;
  lastPublishedSignature: string | null;
  quotaPaused: boolean;
  force?: boolean;
}): boolean {
  if (!params.currentSignature) return false;
  if (params.quotaPaused && !params.force) return false;
  if (!params.force && params.currentSignature === params.lastPublishedSignature) {
    return false;
  }
  return true;
}

export function formatFriendlyFirestoreError(params: {
  error: unknown;
  operation: 'read' | 'write';
  path: string | null;
  hasUser: boolean;
  emailVerified?: boolean | null;
}): FriendlyFirestoreError {
  const { error, operation, path, hasUser, emailVerified } = params;
  const rawError = error instanceof Error ? error.message : String(error || '');
  const lower = rawError.toLowerCase();
  const area = describeFirestoreArea(path);
  const verb = operation === 'write' ? 'guardar' : 'leer';

  if (!hasUser || lower.includes('unauthenticated')) {
    return {
      category: 'unauthenticated',
      area,
      message: `No hay sesión de Google activa para ${verb} ${area} en la nube. Inicia sesión con la misma cuenta en iPhone y Tablet para sincronizar.`,
      rawError,
      path,
    };
  }

  if (
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    const verifyHint =
      emailVerified === false
        ? ' Tu cuenta de Google no tiene el correo verificado.'
        : ' Comprueba que has iniciado sesión con tu cuenta de Google en ambos dispositivos.';
    return {
      category: 'permission',
      area,
      message: `Permiso denegado en Firestore al ${verb} ${area}.${verifyHint}`,
      rawError,
      path,
    };
  }

  if (isFirestoreQuotaError(error)) {
    return {
      category: 'quota',
      area,
      message: `Se alcanzó el límite diario gratuito de Firebase Firestore al ${verb} ${area}. Tus datos siguen guardados en este dispositivo y la cuota gratuita se restablece mañana (medianoche hora del Pacífico).`,
      rawError,
      path,
    };
  }

  if (
    lower.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('failed to get document') ||
    lower.includes('network')
  ) {
    return {
      category: 'offline',
      area,
      message: `Sin conexión con Firebase al ${verb} ${area}. Tus cambios están guardados en este dispositivo y se sincronizarán al recuperar red.`,
      rawError,
      path,
    };
  }

  if (lower.includes('invalid-argument') || lower.includes('exceeds the maximum allowed size')) {
    return {
      category: 'validation',
      area,
      message: `Firestore rechazó ${verb} ${area} por formato o tamaño de documento.`,
      rawError,
      path,
    };
  }

  return {
    category: 'unknown',
    area,
    message: `Error al ${verb} ${area} en Firebase Firestore. Pulsa Sync para reintentar.`,
    rawError,
    path,
  };
}
