import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  clearFirestoreSyncError,
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import {
  addExcludedQuestionIdToIdb,
  applyCustomQuestionsDeltaInIdb,
  clearAllCustomQuestionsFromIdb,
  deleteCustomQuestionFromIdb,
  loadCustomQuestionsFromIdb,
  loadDeletedCustomQuestionIds,
  loadDriveBankMetaFromIdb,
  loadExcludedQuestionIdsFromIdb,
  recordDeletedCustomQuestionId,
  removeExcludedQuestionIdFromIdb,
  saveCustomQuestionsToIdb,
  saveDriveBankMetaToIdb,
  upsertCustomQuestionsInIdb,
  wipeLegacyStudyBankIdb,
} from '../lib/localStudyBankDb';
import { INTERNAL_COMPAT_CUTOFF } from '../utils/studyStats';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  STUDY_SCHEMA_VERSION,
  type DriveTemarioIndex,
  type StudyHistoryRecord,
  type StudyQuestion,
  type StudyQuestionBlock,
  type StudyQuestionOption,
  type StudyStateData,
} from '../types/study';
import {
  mergeRemoteStudyHistory,
  sanitizeFirestoreDocId,
} from '../utils/cloudSyncPolicy';
import {
  DRIVE_APPS_SCRIPT_BANK_URL,
  fetchDriveAppsScriptBank,
  mergeDriveBankQuestions,
  shouldApplyDriveBankUpdate,
  type DriveBankSyncMeta,
} from '../utils/driveAppsScriptBank';
import { shouldRunDriveBankAutoSync } from '../utils/driveAutoSync';
import { sanitizeDriveTemarioIndex } from '../utils/driveTemarioSync';
import {
  mergeTopicTouchMaps,
  sanitizeTopicTouchMap,
  serializeTopicTouchMap,
  type TopicTouchMap,
} from '../utils/forgettingCurve';
import {
  deduplicateQuestions,
  parseUniversalStudyImport,
} from '../utils/studyEngine';
import {
  getCanonicalTopicName,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import {
  isValidStudyQuestionV2,
  normalizeStudyQuestionV2,
  resolveQuestionTopicNumber,
} from '../utils/studyQuestionV2';
import {
  getNextPrintableSimNumber,
  mergePrintableSimCounter,
  PRINTABLE_SIM_COUNTER_STORAGE_KEY,
  sanitizePrintableSimCounter,
} from '../utils/printableSimCounter';
import {
  DEFAULT_SIMULACRO_COACH_PREFS,
  sanitizeSimulacroCoachPrefs,
  type SimulacroCoachPrefs,
} from '../utils/officialPdfSimulacros';
import { reclassifyQuestionBankLocally } from '../utils/topicClassifier';

const STUDY_STATE_DEBOUNCE_MS = 2500;

const LEGACY_LOCAL_STORAGE_KEY = 'plan_cnp_study_v1';
const LOCAL_STORAGE_KEY = 'plan_cnp_study_v2';
const LOCAL_DRIVE_PROCESSED_KEY = 'plan_cnp_drive_processed_v1';
const PENDING_Q_UPLOADS_KEY = 'plan_cnp_study_pending_q_v2';
const PENDING_H_UPLOADS_KEY = 'plan_cnp_study_pending_h_v2';
const DIRTY_STUDY_STATE_KEY = 'plan_cnp_study_dirty_state_v2';

function loadBackupPrintableSimCounter(): number {
  try {
    return sanitizePrintableSimCounter(window.localStorage.getItem(PRINTABLE_SIM_COUNTER_STORAGE_KEY));
  } catch {
    return 0;
  }
}

function saveBackupPrintableSimCounter(val: number): void {
  try {
    window.localStorage.setItem(
      PRINTABLE_SIM_COUNTER_STORAGE_KEY,
      String(sanitizePrintableSimCounter(val))
    );
  } catch {
    // Ignore storage quota
  }
}

function loadIdSet(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveIdSet(key: string, ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(ids).slice(0, 2000)));
  } catch {
    // Ignore storage quota
  }
}

function loadBoolFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function saveBoolFlag(key: string, val: boolean): void {
  try {
    window.localStorage.setItem(key, val ? '1' : '0');
  } catch {
    // Ignore storage quota
  }
}

interface LocalStudySnapshot {
  schemaVersion: number;
  studyState: StudyStateData;
  customQuestions: StudyQuestion[];
  history: StudyHistoryRecord[];
}

const DEFAULT_STUDY_STATE: StudyStateData = {
  cutoff: INTERNAL_COMPAT_CUTOFF,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
  readTopics: {},
  topicTouches: {},
  driveTemarioIndex: null,
  printableSimCounter: 0,
  simulacroCoachPrefs: { ...DEFAULT_SIMULACRO_COACH_PREFS },
};

function sanitizeReadTopicsMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 1 || n > 45 || String(n) !== k) continue;
    if (typeof v !== 'boolean') continue;
    out[k] = v;
    count += 1;
    if (count >= 45) break;
  }
  return out;
}

function createEmptyLocalSnapshot(): LocalStudySnapshot {
  return {
    schemaVersion: STUDY_SCHEMA_VERSION,
    studyState: { ...DEFAULT_STUDY_STATE },
    customQuestions: [],
    history: [],
  };
}

function loadLocalStudy(): { snapshot: LocalStudySnapshot; migratedFromLegacy: boolean } {
  try {
    let migratedFromLegacy = false;

    if (window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY) !== null) {
      window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
      migratedFromLegacy = true;
    }

    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      const empty = createEmptyLocalSnapshot();
      try {
        window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(empty));
      } catch {
        // Ignore storage quota
      }
      return { snapshot: empty, migratedFromLegacy: true };
    }

    const parsed = JSON.parse(raw) as Partial<LocalStudySnapshot>;

    // Mandatory schemaVersion === 2 guard: if missing or older, wipe bank to 0 cleanly
    if (parsed.schemaVersion !== STUDY_SCHEMA_VERSION) {
      window.localStorage.removeItem(LOCAL_STORAGE_KEY);
      const empty = createEmptyLocalSnapshot();
      try {
        window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(empty));
      } catch {
        // Ignore storage quota
      }
      return { snapshot: empty, migratedFromLegacy: true };
    }

    const validQuestions = Array.isArray(parsed.customQuestions)
      ? parsed.customQuestions.filter((q): q is StudyQuestion => isValidStudyQuestionV2(q))
      : [];

    return {
      migratedFromLegacy,
      snapshot: {
        schemaVersion: STUDY_SCHEMA_VERSION,
        studyState: {
          cutoff: INTERNAL_COMPAT_CUTOFF,
          wrongMap: parsed.studyState?.wrongMap || {},
          favMap: parsed.studyState?.favMap || {},
          qStats: parsed.studyState?.qStats || {},
          deletedQMap: parsed.studyState?.deletedQMap || {},
          readTopics: sanitizeReadTopicsMap(parsed.studyState?.readTopics),
          topicTouches: serializeTopicTouchMap(parsed.studyState?.topicTouches),
          driveTemarioIndex: sanitizeDriveTemarioIndex(parsed.studyState?.driveTemarioIndex),
          printableSimCounter: Math.max(
            sanitizePrintableSimCounter(parsed.studyState?.printableSimCounter),
            loadBackupPrintableSimCounter()
          ),
          simulacroCoachPrefs: sanitizeSimulacroCoachPrefs(parsed.studyState?.simulacroCoachPrefs),
        },
        customQuestions: validQuestions,
        history: Array.isArray(parsed.history) ? parsed.history : [],
      },
    };
  } catch {
    try {
      window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_STORAGE_KEY);
    } catch {
      // Ignore
    }
    return { snapshot: createEmptyLocalSnapshot(), migratedFromLegacy: true };
  }
}

function trimBoolMap(map: Record<string, boolean>, maxKeys: number): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  Object.entries(map || {})
    .filter(([, v]) => Boolean(v))
    .slice(0, maxKeys)
    .forEach(([k, v]) => {
      out[k.slice(0, 80)] = Boolean(v);
    });
  return out;
}

function trimStatsMap(
  map: Record<string, { seen: number; ok: number }>,
  maxKeys: number
): Record<string, { seen: number; ok: number }> {
  const out: Record<string, { seen: number; ok: number }> = {};
  Object.entries(map || {})
    .slice(0, maxKeys)
    .forEach(([k, v]) => {
      out[k.slice(0, 80)] = {
        seen: Math.max(0, Math.round(v?.seen || 0)),
        ok: Math.max(0, Math.round(v?.ok || 0)),
      };
    });
  return out;
}

function serializeHistoryFieldsForFirestore(userId: string, rec: StudyHistoryRecord) {
  const cleanReportId =
    typeof rec.reportId === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(rec.reportId)
      ? rec.reportId
      : undefined;
  return {
    userId,
    date: String(rec.date || new Date().toISOString()).slice(0, 40),
    label: String(rec.label || 'Test Plan CNP').trim().slice(0, 160) || 'Test Plan CNP',
    mode: rec.mode === 'estudio' ? 'estudio' : 'simulacro',
    total: Math.max(1, Math.min(500, Math.round(Number(rec.total) || 1))),
    correct: Math.max(0, Math.min(500, Math.round(Number(rec.correct) || 0))),
    wrong: Math.max(0, Math.min(500, Math.round(Number(rec.wrong) || 0))),
    blank: Math.max(0, Math.min(500, Math.round(Number(rec.blank) || 0))),
    score: Math.max(0, Math.min(10, Number(Number(rec.score || 0).toFixed(2)))),
    scoreNoDudas: Math.max(0, Math.min(10, Number(Number(rec.scoreNoDudas || 0).toFixed(2)))),
    dudaCount: Math.max(0, Math.min(500, Math.round(Number(rec.dudaCount) || 0))),
    dudaRight: Math.max(0, Math.min(500, Math.round(Number(rec.dudaRight) || 0))),
    dudaWrong: Math.max(0, Math.min(500, Math.round(Number(rec.dudaWrong) || 0))),
    timeSpent: Math.max(0, Math.min(36000, Math.round(Number(rec.timeSpent) || 0))),
    blockStats: rec.blockStats || {
      A: { c: 0, w: 0, b: 0, t: 0 },
      B: { c: 0, w: 0, b: 0, t: 0 },
      C: { c: 0, w: 0, b: 0, t: 0 },
    },
    ...(cleanReportId ? { reportId: cleanReportId } : {}),
  };
}

function serializeHistoryForFirestore(userId: string, rec: StudyHistoryRecord) {
  return {
    ...serializeHistoryFieldsForFirestore(userId, rec),
    createdAt: serverTimestamp(),
  };
}

function serializeStudyQuestionForFirestore(userId: string, q: StudyQuestion) {
  const isTeoria = q.bloque === 'TEORIA';
  const rawTopicNum = isTeoria ? resolveQuestionTopicNumber(q) : 0;
  const topicNumber =
    isTeoria && Number.isInteger(rawTopicNum) && rawTopicNum >= 0 && rawTopicNum <= 45
      ? rawTopicNum
      : 0;
  const topicName = isTeoria
    ? (typeof q.topicName === 'string' && q.topicName.trim().length > 0
        ? q.topicName.trim().slice(0, 180)
        : getCanonicalTopicName(topicNumber).slice(0, 180))
    : q.bloque === 'INGLES'
      ? 'Inglés'
      : 'Psicotécnicos';
  const cleanAuditVersion =
    typeof q.auditVersion === 'string' && /^[a-zA-Z0-9._-]{1,32}$/.test(q.auditVersion.trim())
      ? q.auditVersion.trim()
      : undefined;
  const cleanTopicVerifiedVersion =
    typeof q.topicVerifiedVersion === 'string' &&
    /^[a-zA-Z0-9._-]{1,32}$/.test(q.topicVerifiedVersion.trim())
      ? q.topicVerifiedVersion.trim()
      : undefined;
  const cleanNota =
    typeof q.notaActualizacion === 'string' && q.notaActualizacion.trim().length > 0
      ? q.notaActualizacion.trim().slice(0, 500)
      : undefined;

  return {
    userId,
    bloque: q.bloque,
    tema: isTeoria ? topicNumber : null,
    topicNumber,
    topicName,
    topicLocked: Boolean(q.topicLocked),
    enunciado: String(q.enunciado || '').trim().slice(0, 1000),
    opciones: q.opciones.slice(0, 3).map((opt) => ({
      texto: String(opt.texto || '').trim().slice(0, 400),
      esCorrecta: Boolean(opt.esCorrecta),
    })),
    permitirBarajado: Boolean(q.permitirBarajado),
    retroalimentacion: String(q.retroalimentacion || '').trim().slice(0, 1500),
    actualizadaBOE: Boolean(q.actualizadaBOE),
    ...(cleanNota ? { notaActualizacion: cleanNota } : {}),
    ...(cleanAuditVersion ? { auditVersion: cleanAuditVersion } : {}),
    ...(cleanTopicVerifiedVersion ? { topicVerifiedVersion: cleanTopicVerifiedVersion } : {}),
    origen: String(q.origen || 'Manual').trim().slice(0, 160) || 'Manual',
    ts: Math.max(0, Math.round(Number(q.ts) || Date.now())),
    updatedAt: serverTimestamp(),
  };
}

function mergeCloudStudyQuestionsIntoLocal(
  localList: readonly StudyQuestion[],
  cloudList: readonly StudyQuestion[]
): { merged: StudyQuestion[]; changed: StudyQuestion[] } {
  if (cloudList.length === 0) {
    return { merged: Array.from(localList), changed: [] };
  }
  const byId = new Map<string, StudyQuestion>();
  for (const q of localList) {
    byId.set(q.id, q);
  }
  const changed: StudyQuestion[] = [];
  for (const cloudQ of cloudList) {
    const existing = byId.get(cloudQ.id);
    if (!existing) {
      byId.set(cloudQ.id, cloudQ);
      changed.push(cloudQ);
      continue;
    }
    // Cloud locked assignment or explicit cloud update overrides unlocked local copy,
    // while preserving local Drive metadata (`fuente`, `ref`, `syncSource`).
    const shouldOverride =
      Boolean(cloudQ.topicLocked) ||
      (!existing.topicLocked && (cloudQ.ts || 0) >= (existing.ts || 0));
    if (shouldOverride) {
      const mergedItem: StudyQuestion = {
        ...existing,
        ...cloudQ,
        fuente: existing.fuente ?? cloudQ.fuente,
        ref: existing.ref ?? cloudQ.ref,
        syncSource: existing.syncSource ?? cloudQ.syncSource,
      };
      if (
        mergedItem.bloque !== existing.bloque ||
        mergedItem.tema !== existing.tema ||
        mergedItem.topicNumber !== existing.topicNumber ||
        Boolean(mergedItem.topicLocked) !== Boolean(existing.topicLocked) ||
        mergedItem.enunciado !== existing.enunciado
      ) {
        byId.set(cloudQ.id, mergedItem);
        changed.push(mergedItem);
      }
    }
  }
  const merged = Array.from(byId.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return { merged, changed };
}

export interface AddSingleQuestionInput {
  bloque?: StudyQuestionBlock;
  tema?: number | null;
  topicNumber?: number | null;
  topicName?: string;
  topicLocked?: boolean;
  enunciado: string;
  opciones:
    | [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption]
    | [string, string, string];
  correcta?: 0 | 1 | 2;
  permitirBarajado?: boolean;
  retroalimentacion?: string;
  ref?: string;
  exp?: string;
  actualizadaBOE?: boolean;
  notaActualizacion?: string;
  auditVersion?: string;
  origen?: string;
  fuente?: string;
}

export function useStudyStore(user: User | null, authReady: boolean) {
  const [boot] = useState(() => loadLocalStudy());
  const [studyState, setStudyState] = useState<StudyStateData>(boot.snapshot.studyState);
  const [customQuestions, setCustomQuestions] = useState<StudyQuestion[]>(
    boot.snapshot.customQuestions
  );
  const [history, setHistory] = useState<StudyHistoryRecord[]>(boot.snapshot.history);
  const [processedDriveFiles, setProcessedDriveFiles] = useState<
    Record<string, { count: number; ts: number }>
  >(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_DRIVE_PROCESSED_KEY);
      return raw ? (JSON.parse(raw) as Record<string, { count: number; ts: number }>) : {};
    } catch {
      return {};
    }
  });

  const [driveBankMeta, setDriveBankMeta] = useState<DriveBankSyncMeta | null>(null);
  const [driveBankSyncing, setDriveBankSyncing] = useState(false);
  const [driveBankSyncError, setDriveBankSyncError] = useState<string | null>(null);
  const [driveBankAutoUpdateNotice, setDriveBankAutoUpdateNotice] = useState<{
    nonce: number;
    totalLoaded: number;
    addedCount: number;
  } | null>(null);
  const driveBankSyncInFlightRef = useRef(false);
  const driveBankMutationEpochRef = useRef(0);

  const [excludedQuestionIds, setExcludedQuestionIds] = useState<Set<string>>(() => new Set());
  const excludedQuestionIdsRef = useRef<Set<string>>(excludedQuestionIds);
  excludedQuestionIdsRef.current = excludedQuestionIds;

  const studyStateRef = useRef(studyState);
  studyStateRef.current = studyState;
  const customQuestionsRef = useRef(customQuestions);
  customQuestionsRef.current = customQuestions;
  const historyRef = useRef(history);
  historyRef.current = history;
  const pendingHistoryIdsRef = useRef<Set<string>>(loadIdSet(PENDING_H_UPLOADS_KEY));
  const dirtyStudyStateRef = useRef<boolean>(loadBoolFlag(DIRTY_STUDY_STATE_KEY));
  const studyStateSaveTimerRef = useRef<number | null>(null);
  const lastSyncedStudyStateSigRef = useRef<string | null>(null);
  const pendingStudyStatePayloadRef = useRef<StudyStateData | null>(null);
  const lastDriveBankCheckAtRef = useRef<number>(0);
  const driveBankMetaRef = useRef<DriveBankSyncMeta | null>(null);
  driveBankMetaRef.current = driveBankMeta;
  const hydratedCloudQuestionsUidRef = useRef<string | null>(null);

  const syncBankFromDriveAppsScript = useCallback(async (): Promise<{
    ok: boolean;
    addedCount: number;
    duplicateCount: number;
    totalLoaded: number;
    meta: DriveBankSyncMeta | null;
    errorMessage?: string;
  }> => {
    const activeLoadedNow = customQuestionsRef.current.filter(
      (q) => !excludedQuestionIdsRef.current.has(q.id)
    ).length;
    if (driveBankSyncInFlightRef.current) {
      return {
        ok: false,
        addedCount: 0,
        duplicateCount: 0,
        totalLoaded: activeLoadedNow,
        meta: driveBankMeta,
        errorMessage: 'Ya hay una sincronización en curso.',
      };
    }

    driveBankSyncInFlightRef.current = true;
    driveBankMutationEpochRef.current += 1;
    setDriveBankSyncing(true);
    setDriveBankSyncError(null);

    try {
      const parsed = await fetchDriveAppsScriptBank(DRIVE_APPS_SCRIPT_BANK_URL);
      const prevIds = new Set(customQuestionsRef.current.map((q) => q.id));
      const { merged: rawMerged, duplicateCount } = mergeDriveBankQuestions(
        customQuestionsRef.current,
        parsed.questions
      );
      const { nextQuestions: merged } = reclassifyQuestionBankLocally(rawMerged);
      const excluded = excludedQuestionIdsRef.current;
      const activeAddedCount = merged.filter(
        (q) => !prevIds.has(q.id) && !excluded.has(q.id)
      ).length;
      const activeTotalLoaded = merged.filter((q) => !excluded.has(q.id)).length;

      customQuestionsRef.current = merged;
      setCustomQuestions(merged);
      setDriveBankMeta(parsed.meta);

      await Promise.all([
        saveCustomQuestionsToIdb(merged),
        saveDriveBankMetaToIdb(parsed.meta),
      ]);

      return {
        ok: true,
        addedCount: activeAddedCount,
        duplicateCount,
        totalLoaded: activeTotalLoaded,
        meta: parsed.meta,
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo sincronizar el banco desde Google Drive.';
      setDriveBankSyncError(msg);
      return {
        ok: false,
        addedCount: 0,
        duplicateCount: 0,
        totalLoaded: customQuestionsRef.current.filter(
          (q) => !excludedQuestionIdsRef.current.has(q.id)
        ).length,
        meta: driveBankMeta,
        errorMessage: msg,
      };
    } finally {
      driveBankSyncInFlightRef.current = false;
      lastDriveBankCheckAtRef.current = Date.now();
      setDriveBankSyncing(false);
    }
  }, [driveBankMeta]);

  /**
   * Silent, throttled background check of the Google Apps Script question bank.
   * Safe to call on tab focus, network reconnect, and periodic intervals across the whole app.
   */
  const checkDriveBankInBackground = useCallback(async (force = false): Promise<boolean> => {
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (
      !shouldRunDriveBankAutoSync({
        lastCheckedAtMs: lastDriveBankCheckAtRef.current,
        isOnline,
        inFlight: driveBankSyncInFlightRef.current,
        force,
      })
    ) {
      return false;
    }

    const checkEpoch = driveBankMutationEpochRef.current;
    driveBankSyncInFlightRef.current = true;
    lastDriveBankCheckAtRef.current = Date.now();

    try {
      const remoteBank = await fetchDriveAppsScriptBank(DRIVE_APPS_SCRIPT_BANK_URL);
      if (driveBankMutationEpochRef.current !== checkEpoch) {
        return false;
      }

      if (
        !shouldApplyDriveBankUpdate(
          driveBankMetaRef.current,
          remoteBank.meta,
          customQuestionsRef.current.length
        )
      ) {
        return false;
      }

      const prevIds = new Set(customQuestionsRef.current.map((q) => q.id));
      const { merged: rawMerged } = mergeDriveBankQuestions(
        customQuestionsRef.current,
        remoteBank.questions
      );
      const { nextQuestions: merged } = reclassifyQuestionBankLocally(rawMerged);
      if (driveBankMutationEpochRef.current !== checkEpoch) {
        return false;
      }

      customQuestionsRef.current = merged;
      setCustomQuestions(merged);
      setDriveBankMeta(remoteBank.meta);

      await Promise.all([
        saveCustomQuestionsToIdb(merged),
        saveDriveBankMetaToIdb(remoteBank.meta),
      ]);

      const excludedNow = excludedQuestionIdsRef.current;
      const activeTotalLoaded = merged.filter((q) => !excludedNow.has(q.id)).length;
      const activeAddedCount = merged.filter(
        (q) => !prevIds.has(q.id) && !excludedNow.has(q.id)
      ).length;

      if (activeAddedCount > 0) {
        setDriveBankAutoUpdateNotice({
          nonce: Date.now(),
          totalLoaded: activeTotalLoaded,
          addedCount: activeAddedCount,
        });
      }
      return true;
    } catch {
      // Silent background error: keep local IndexedDB bank working seamlessly
      return false;
    } finally {
      driveBankSyncInFlightRef.current = false;
    }
  }, []);

  // 1) Hydrate Schema v2 question bank and metadata immediately from IndexedDB (never blocking UI).
  // 2) In parallel, run a silent background check against the Google Apps Script URL when online:
  //    if `updatedAt` or `totalPreguntas` is greater than what IndexedDB stores, merge without
  //    duplicates, update IndexedDB, and emit a discreet update notice. Any offline/network failure
  //    is ignored silently so local IndexedDB data keeps working seamlessly.
  useEffect(() => {
    let active = true;
    const startupEpoch = driveBankMutationEpochRef.current;

    const canCheckRemote =
      typeof navigator === 'undefined' || navigator.onLine !== false;
    const backgroundFetchPromise = canCheckRemote
      ? fetchDriveAppsScriptBank(DRIVE_APPS_SCRIPT_BANK_URL).catch(() => null)
      : Promise.resolve(null);

    void (async () => {
      if (boot.migratedFromLegacy) {
        await wipeLegacyStudyBankIdb();
      }
      const [idbList, storedMeta, storedExcludedIds] = await Promise.all([
        loadCustomQuestionsFromIdb(),
        loadDriveBankMetaFromIdb(),
        loadExcludedQuestionIdsFromIdb(),
      ]);
      if (!active) return;

      excludedQuestionIdsRef.current = storedExcludedIds;
      setExcludedQuestionIds(storedExcludedIds);

      if (storedMeta) {
        setDriveBankMeta(storedMeta);
      }

      const deletedIds = loadDeletedCustomQuestionIds();
      const mergedMap = new Map<string, StudyQuestion>();
      for (const q of idbList) {
        if (!deletedIds.has(q.id)) mergedMap.set(q.id, q);
      }
      let migratedFromLs = false;
      for (const q of customQuestionsRef.current) {
        if (!deletedIds.has(q.id) && !mergedMap.has(q.id)) {
          mergedMap.set(q.id, q);
          migratedFromLs = true;
        }
      }

      const rawLocalHydrated = Array.from(mergedMap.values()).sort(
        (a, b) => (b.ts || 0) - (a.ts || 0)
      );
      const localReclass = reclassifyQuestionBankLocally(rawLocalHydrated);
      const localHydrated = localReclass.nextQuestions;
      customQuestionsRef.current = localHydrated;
      setCustomQuestions(localHydrated);

      if (
        (migratedFromLs || localReclass.changedQuestions.length > 0) &&
        localHydrated.length > 0
      ) {
        await saveCustomQuestionsToIdb(localHydrated);
      }

      // Wait for the parallel background Apps Script check without blocking initial render
      const remoteBank = await backgroundFetchPromise;
      lastDriveBankCheckAtRef.current = Date.now();
      if (!active || !remoteBank) return;
      if (
        driveBankSyncInFlightRef.current ||
        driveBankMutationEpochRef.current !== startupEpoch
      ) {
        return;
      }

      if (
        !shouldApplyDriveBankUpdate(
          storedMeta,
          remoteBank.meta,
          customQuestionsRef.current.length
        )
      ) {
        return;
      }

      const prevIds = new Set(customQuestionsRef.current.map((q) => q.id));
      const { merged: rawMerged } = mergeDriveBankQuestions(
        customQuestionsRef.current,
        remoteBank.questions
      );
      const { nextQuestions: merged } = reclassifyQuestionBankLocally(rawMerged);
      if (!active || driveBankMutationEpochRef.current !== startupEpoch) return;

      customQuestionsRef.current = merged;
      setCustomQuestions(merged);
      setDriveBankMeta(remoteBank.meta);

      await Promise.all([
        saveCustomQuestionsToIdb(merged),
        saveDriveBankMetaToIdb(remoteBank.meta),
      ]);

      if (!active) return;
      const excludedNow = excludedQuestionIdsRef.current;
      const activeTotalLoaded = merged.filter((q) => !excludedNow.has(q.id)).length;
      const activeAddedCount = merged.filter(
        (q) => !prevIds.has(q.id) && !excludedNow.has(q.id)
      ).length;
      setDriveBankAutoUpdateNotice({
        nonce: Date.now(),
        totalLoaded: activeTotalLoaded,
        addedCount: activeAddedCount,
      });
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boot.migratedFromLegacy]);

  // Local offline mirror for lightweight state & history ONLY —
  // customQuestions live strictly in IndexedDB so >10,000 questions never overflow localStorage.
  useEffect(() => {
    try {
      const snap: LocalStudySnapshot = {
        schemaVersion: STUDY_SCHEMA_VERSION,
        studyState,
        customQuestions: [],
        history,
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snap));
    } catch {
      // Ignore storage quota
    }
  }, [studyState, history]);

  const buildStudyStateCloudPayload = useCallback(
    (uid: string, next: StudyStateData) => ({
      userId: uid,
      cutoff: INTERNAL_COMPAT_CUTOFF,
      wrongMap: trimBoolMap(next.wrongMap, 1000),
      favMap: trimBoolMap(next.favMap, 1000),
      qStats: trimStatsMap(next.qStats, 1500),
      deletedQMap: trimBoolMap(next.deletedQMap, 500),
      readTopics: sanitizeReadTopicsMap(next.readTopics),
      topicTouches: serializeTopicTouchMap(next.topicTouches),
      driveTemarioIndex: sanitizeDriveTemarioIndex(next.driveTemarioIndex),
      printableSimCounter: sanitizePrintableSimCounter(next.printableSimCounter),
      simulacroCoachPrefs: sanitizeSimulacroCoachPrefs(next.simulacroCoachPrefs),
    }),
    []
  );

  const persistStudyStateNow = useCallback(
    async (next: StudyStateData): Promise<boolean> => {
      if (!user || isFirestoreQuotaPaused()) return false;
      const payload = buildStudyStateCloudPayload(user.uid, next);
      const sig = JSON.stringify(payload);
      if (lastSyncedStudyStateSigRef.current === sig) {
        dirtyStudyStateRef.current = false;
        saveBoolFlag(DIRTY_STUDY_STATE_KEY, false);
        pendingStudyStatePayloadRef.current = null;
        return true;
      }
      const path = `users/${user.uid}/studyState/current`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/studyState`, 'current'), {
            ...payload,
            updatedAt: serverTimestamp(),
          })
        );
        lastSyncedStudyStateSigRef.current = sig;
        pendingStudyStatePayloadRef.current = null;
        dirtyStudyStateRef.current = false;
        saveBoolFlag(DIRTY_STUDY_STATE_KEY, false);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    },
    [user, buildStudyStateCloudPayload]
  );

  const schedulePersistStudyState = useCallback(
    (next: StudyStateData) => {
      pendingStudyStatePayloadRef.current = next;
      if (!user || isFirestoreQuotaPaused()) return;
      if (studyStateSaveTimerRef.current !== null) {
        window.clearTimeout(studyStateSaveTimerRef.current);
      }
      studyStateSaveTimerRef.current = window.setTimeout(() => {
        studyStateSaveTimerRef.current = null;
        const latest = pendingStudyStatePayloadRef.current;
        if (latest) {
          void persistStudyStateNow(latest);
        }
      }, STUDY_STATE_DEBOUNCE_MS);
    },
    [user, persistStudyStateNow]
  );

  useEffect(() => {
    const flushPending = () => {
      if (studyStateSaveTimerRef.current !== null) {
        window.clearTimeout(studyStateSaveTimerRef.current);
        studyStateSaveTimerRef.current = null;
      }
      const latest = pendingStudyStatePayloadRef.current;
      if (latest && user && !isFirestoreQuotaPaused()) {
        void persistStudyStateNow(latest);
      }
    };
    window.addEventListener('pagehide', flushPending);
    return () => {
      window.removeEventListener('pagehide', flushPending);
      flushPending();
    };
  }, [user, persistStudyStateNow]);

  const uploadHistoryToFirestore = useCallback(
    async (uid: string, records: StudyHistoryRecord[]): Promise<boolean> => {
      if (records.length === 0) return true;
      if (isFirestoreQuotaPaused()) return false;
      const hPath = `users/${uid}/studyHistory`;
      try {
        for (let i = 0; i < records.length; i += 400) {
          const chunk = records.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const rec of chunk) {
            const safeId = sanitizeFirestoreDocId(rec.id, 'sh');
            batch.set(doc(db, hPath, safeId), serializeHistoryForFirestore(uid, rec));
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }
        records.forEach((rec) => pendingHistoryIdsRef.current.delete(rec.id));
        saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, hPath);
        return false;
      }
    },
    []
  );

  const persistQuestionsToFirestoreBatch = useCallback(
    async (questions: StudyQuestion[]): Promise<boolean> => {
      if (!user || questions.length === 0 || isFirestoreQuotaPaused()) return false;
      const valid = questions.filter((q) => isValidStudyQuestionV2(q));
      if (valid.length === 0) return false;
      const qPath = `users/${user.uid}/studyQuestions`;
      try {
        for (let i = 0; i < valid.length; i += 400) {
          const chunk = valid.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const q of chunk) {
            const safeId = sanitizeFirestoreDocId(q.id, 'sq');
            batch.set(doc(db, qPath, safeId), serializeStudyQuestionForFirestore(user.uid, q));
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, qPath);
        return false;
      }
    },
    [user]
  );

  const hydrateCloudStudyQuestions = useCallback(async (uid: string): Promise<void> => {
    if (isFirestoreQuotaPaused()) return;
    const qPath = `users/${uid}/studyQuestions`;
    try {
      const snap = await raceWithFirestoreQuotaPause(
        getDocs(query(collection(db, qPath), where('userId', '==', uid), limit(500)))
      );
      if (snap.empty) return;
      const deletedIds = loadDeletedCustomQuestionIds();
      const cloudQuestions: StudyQuestion[] = [];
      for (const docSnap of snap.docs) {
        if (deletedIds.has(docSnap.id)) continue;
        const rawDoc = docSnap.data() as Record<string, unknown>;
        const normalized = normalizeStudyQuestionV2(
          {
            ...(rawDoc as unknown as Parameters<typeof normalizeStudyQuestionV2>[0]),
            id: docSnap.id,
          },
          { idPrefix: 'sq', defaultOrigen: 'Nube' }
        );
        if (normalized) cloudQuestions.push(normalized);
      }
      if (cloudQuestions.length === 0) return;

      const { merged, changed } = mergeCloudStudyQuestionsIntoLocal(
        customQuestionsRef.current,
        cloudQuestions
      );
      if (changed.length > 0) {
        customQuestionsRef.current = merged;
        setCustomQuestions(merged);
        await upsertCustomQuestionsInIdb(changed);
      }
    } catch (error) {
      reportFirestoreError(error, OperationType.LIST, qPath);
    }
  }, []);

  // Real-time Firestore listeners when signed in (read-only: never write inside onSnapshot).
  // Pending offline mutations stay queued locally and upload on explicit Sync.
  useEffect(() => {
    if (!authReady || !user) return;

    const statePath = `users/${user.uid}/studyState/current`;
    const unsubState = onSnapshot(
      doc(db, `users/${user.uid}/studyState`, 'current'),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (!snap.exists()) return;
        if (dirtyStudyStateRef.current && !snap.metadata.fromCache) return;
        const d = snap.data() as Partial<StudyStateData>;
        const cleanReadTopics = sanitizeReadTopicsMap(d.readTopics);
        const next: StudyStateData = {
          cutoff: INTERNAL_COMPAT_CUTOFF,
          wrongMap: d.wrongMap || {},
          favMap: d.favMap || {},
          qStats: d.qStats || {},
          deletedQMap: d.deletedQMap || {},
          readTopics: cleanReadTopics,
          topicTouches: serializeTopicTouchMap(
            mergeTopicTouchMaps(
              sanitizeTopicTouchMap(studyStateRef.current.topicTouches),
              sanitizeTopicTouchMap(d.topicTouches),
              cleanReadTopics
            )
          ),
          driveTemarioIndex: sanitizeDriveTemarioIndex(d.driveTemarioIndex),
          printableSimCounter: mergePrintableSimCounter(
            studyStateRef.current.printableSimCounter,
            d.printableSimCounter,
            dirtyStudyStateRef.current
          ),
          simulacroCoachPrefs: d.simulacroCoachPrefs
            ? sanitizeSimulacroCoachPrefs(d.simulacroCoachPrefs)
            : sanitizeSimulacroCoachPrefs(studyStateRef.current.simulacroCoachPrefs),
        };
        saveBackupPrintableSimCounter(next.printableSimCounter ?? 0);
        lastSyncedStudyStateSigRef.current = JSON.stringify(
          buildStudyStateCloudPayload(user.uid, next)
        );
        studyStateRef.current = next;
        setStudyState(next);
      },
      (error) => {
        reportFirestoreError(error, OperationType.GET, statePath);
      }
    );

    const hPath = `users/${user.uid}/studyHistory`;
    const unsubHistory = onSnapshot(
      query(collection(db, hPath), where('userId', '==', user.uid), limit(120)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache && snap.empty) return;
        const cloudHistory: StudyHistoryRecord[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<StudyHistoryRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));

        const { merged, confirmedUploadedIds } = mergeRemoteStudyHistory({
          remoteHistory: cloudHistory,
          localHistory: historyRef.current,
          pendingUploadIds: pendingHistoryIdsRef.current,
        });

        if (confirmedUploadedIds.length > 0) {
          confirmedUploadedIds.forEach((id) => pendingHistoryIdsRef.current.delete(id));
          saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
        }

        historyRef.current = merged;
        setHistory(merged);
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, hPath);
      }
    );

    if (hydratedCloudQuestionsUidRef.current !== user.uid) {
      hydratedCloudQuestionsUidRef.current = user.uid;
      void hydrateCloudStudyQuestions(user.uid);
    }

    return () => {
      unsubState();
      unsubHistory();
    };
  }, [authReady, user, hydrateCloudStudyQuestions]);

  /**
   * Syncs studyState and studyHistory with Firestore (question bank is never read from or
   * written to Firestore — it syncs directly from Google Apps Script into IndexedDB).
   */
  const syncStudyWithCloud = useCallback(async (): Promise<{
    ok: boolean;
    errorMessage?: string;
  }> => {
    if (!user) return { ok: false, errorMessage: 'Sin sesión de Google activa.' };
    if (isFirestoreQuotaPaused()) {
      return {
        ok: false,
        errorMessage:
          'Cuota diaria gratuita de Firebase Firestore alcanzada. Tu banco de preguntas e historial siguen guardados en este dispositivo.',
      };
    }
    const statePath = `users/${user.uid}/studyState/current`;
    const hPath = `users/${user.uid}/studyHistory`;

    try {
      if (dirtyStudyStateRef.current || pendingStudyStatePayloadRef.current) {
        if (studyStateSaveTimerRef.current !== null) {
          window.clearTimeout(studyStateSaveTimerRef.current);
          studyStateSaveTimerRef.current = null;
        }
        const statePushed = await persistStudyStateNow(studyStateRef.current);
        if (!statePushed) return { ok: false, errorMessage: 'No se pudo guardar el estado de estudio.' };
      }

      const [stateSnap, hSnap] = await Promise.all([
        getDoc(doc(db, `users/${user.uid}/studyState`, 'current')),
        getDocs(query(collection(db, hPath), where('userId', '==', user.uid), limit(120))),
      ]);

      if (stateSnap.exists()) {
        const d = stateSnap.data() as Partial<StudyStateData>;
        const cleanReadTopics = sanitizeReadTopicsMap(d.readTopics);
        const nextState: StudyStateData = {
          cutoff: INTERNAL_COMPAT_CUTOFF,
          wrongMap: d.wrongMap || {},
          favMap: d.favMap || {},
          qStats: d.qStats || {},
          deletedQMap: d.deletedQMap || {},
          readTopics: cleanReadTopics,
          topicTouches: serializeTopicTouchMap(
            mergeTopicTouchMaps(
              sanitizeTopicTouchMap(studyStateRef.current.topicTouches),
              sanitizeTopicTouchMap(d.topicTouches),
              cleanReadTopics
            )
          ),
          driveTemarioIndex: sanitizeDriveTemarioIndex(d.driveTemarioIndex),
          printableSimCounter: mergePrintableSimCounter(
            studyStateRef.current.printableSimCounter,
            d.printableSimCounter,
            dirtyStudyStateRef.current
          ),
          simulacroCoachPrefs: d.simulacroCoachPrefs
            ? sanitizeSimulacroCoachPrefs(d.simulacroCoachPrefs)
            : sanitizeSimulacroCoachPrefs(studyStateRef.current.simulacroCoachPrefs),
        };
        saveBackupPrintableSimCounter(nextState.printableSimCounter ?? 0);
        studyStateRef.current = nextState;
        setStudyState(nextState);
      }

      const remoteHistory: StudyHistoryRecord[] = hSnap.docs
        .map((d) => ({
          ...(d.data() as Omit<StudyHistoryRecord, 'id'>),
          id: d.id,
        }))
        .sort((a, b) => b.date.localeCompare(a.date));

      const hMerge = mergeRemoteStudyHistory({
        remoteHistory,
        localHistory: historyRef.current,
        pendingUploadIds: pendingHistoryIdsRef.current,
      });

      if (hMerge.confirmedUploadedIds.length > 0) {
        hMerge.confirmedUploadedIds.forEach((id) => pendingHistoryIdsRef.current.delete(id));
        saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
      }

      historyRef.current = hMerge.merged;
      setHistory(hMerge.merged);

      if (hMerge.toUpload.length > 0) {
        const uploadedH = await uploadHistoryToFirestore(user.uid, hMerge.toUpload);
        if (!uploadedH) return { ok: false, errorMessage: 'Error subiendo historial de pruebas a Firestore.' };
      }

      await hydrateCloudStudyQuestions(user.uid);

      return { ok: true };
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.GET, statePath);
      return { ok: false, errorMessage: alert.message };
    }
  }, [user, persistStudyStateNow, uploadHistoryToFirestore, hydrateCloudStudyQuestions]);

  const mutateStudyState = useCallback(
    (updater: (prev: StudyStateData) => StudyStateData) => {
      const next = updater(studyStateRef.current);
      studyStateRef.current = next;
      dirtyStudyStateRef.current = true;
      saveBoolFlag(DIRTY_STUDY_STATE_KEY, true);
      setStudyState(next);
      schedulePersistStudyState(next);
    },
    [schedulePersistStudyState]
  );

  // Embedded BASE_QUESTIONS is intentionally empty; active bank always honors excludedQuestionIds
  const allQuestions = useMemo<StudyQuestion[]>(() => {
    if (excludedQuestionIds.size === 0) return customQuestions;
    return customQuestions.filter((q) => !excludedQuestionIds.has(q.id));
  }, [customQuestions, excludedQuestionIds]);

  const excludedQuestions = useMemo<StudyQuestion[]>(() => {
    if (excludedQuestionIds.size === 0) return [];
    return customQuestions.filter((q) => excludedQuestionIds.has(q.id));
  }, [customQuestions, excludedQuestionIds]);

  const setCutoff = useCallback(
    (val: number) => {
      const clamped = Math.max(1, Math.min(10, Math.round(val * 100) / 100));
      mutateStudyState((prev) => ({ ...prev, cutoff: clamped }));
    },
    [mutateStudyState]
  );

  const consumeNextPrintableSimNumber = useCallback((): number => {
    const currentLastUsed = Math.max(
      sanitizePrintableSimCounter(studyStateRef.current.printableSimCounter),
      loadBackupPrintableSimCounter()
    );
    const assignedNumber = getNextPrintableSimNumber(currentLastUsed);
    saveBackupPrintableSimCounter(assignedNumber);
    mutateStudyState((prev) => ({
      ...prev,
      printableSimCounter: assignedNumber,
    }));
    return assignedNumber;
  }, [mutateStudyState]);

  const setPrintableSimCounter = useCallback(
    (nextLastUsed: number) => {
      const clean = sanitizePrintableSimCounter(nextLastUsed);
      saveBackupPrintableSimCounter(clean);
      mutateStudyState((prev) => ({
        ...prev,
        printableSimCounter: clean,
      }));
    },
    [mutateStudyState]
  );

  const updateSimulacroCoachPrefs = useCallback(
    (patch: Partial<SimulacroCoachPrefs>) => {
      mutateStudyState((prev) => ({
        ...prev,
        simulacroCoachPrefs: sanitizeSimulacroCoachPrefs({
          ...sanitizeSimulacroCoachPrefs(prev.simulacroCoachPrefs),
          ...patch,
        }),
      }));
    },
    [mutateStudyState]
  );

  const toggleFav = useCallback(
    (questionId: string) => {
      mutateStudyState((prev) => {
        const next = { ...prev.favMap };
        if (next[questionId]) delete next[questionId];
        else next[questionId] = true;
        return { ...prev, favMap: next };
      });
    },
    [mutateStudyState]
  );

  const markWrongDominated = useCallback(
    (questionId: string) => {
      mutateStudyState((prev) => {
        const next = { ...prev.wrongMap };
        delete next[questionId];
        return { ...prev, wrongMap: next };
      });
    },
    [mutateStudyState]
  );

  const setTopicRead = useCallback(
    (temaNum: number, isRead: boolean) => {
      if (!Number.isInteger(temaNum) || temaNum < 1 || temaNum > 45) return;
      const key = String(temaNum);
      mutateStudyState((prev) => ({
        ...prev,
        readTopics: {
          ...prev.readTopics,
          [key]: Boolean(isRead),
        },
      }));
    },
    [mutateStudyState]
  );

  const toggleTopicRead = useCallback(
    (temaNum: number): boolean => {
      if (!Number.isInteger(temaNum) || temaNum < 1 || temaNum > 45) return false;
      const key = String(temaNum);
      const nextVal = !(studyStateRef.current.readTopics?.[key] === true);
      mutateStudyState((prev) => ({
        ...prev,
        readTopics: {
          ...prev.readTopics,
          [key]: nextVal,
        },
      }));
      return nextVal;
    },
    [mutateStudyState]
  );

  const saveTopicTouches = useCallback(
    (nextMap: TopicTouchMap, readTopicsPatch?: Record<string, boolean>) => {
      const serialized = serializeTopicTouchMap(nextMap);
      mutateStudyState((prev) => ({
        ...prev,
        readTopics: readTopicsPatch
          ? {
              ...prev.readTopics,
              ...readTopicsPatch,
            }
          : prev.readTopics,
        topicTouches: serialized,
      }));
    },
    [mutateStudyState]
  );

  const resetReadTopicsAndTouches = useCallback(() => {
    mutateStudyState((prev) => {
      const clearedRead: Record<string, boolean> = {};
      for (const k of Object.keys(prev.readTopics || {})) {
        const n = Number(k);
        if (Number.isInteger(n) && n >= 1 && n <= 45) {
          clearedRead[k] = false;
        }
      }
      return {
        ...prev,
        readTopics: clearedRead,
        topicTouches: {},
      };
    });
  }, [mutateStudyState]);

  const saveDriveTemarioIndex = useCallback(
    (index: DriveTemarioIndex | null) => {
      const sanitized = sanitizeDriveTemarioIndex(index);
      mutateStudyState((prev) => ({
        ...prev,
        driveTemarioIndex: sanitized,
      }));
    },
    [mutateStudyState]
  );

  const recordQuizCompletion = useCallback(
    async (params: {
      record: StudyHistoryRecord;
      wrongIds: string[];
      correctIds: string[];
    }) => {
      const { record, wrongIds, correctIds } = params;

      mutateStudyState((prev) => {
        const nextWrong = { ...prev.wrongMap };
        const nextStats = { ...prev.qStats };

        wrongIds.forEach((id) => {
          nextWrong[id] = true;
          const s = nextStats[id] || { seen: 0, ok: 0 };
          nextStats[id] = { seen: s.seen + 1, ok: s.ok };
        });

        correctIds.forEach((id) => {
          delete nextWrong[id];
          const s = nextStats[id] || { seen: 0, ok: 0 };
          nextStats[id] = { seen: s.seen + 1, ok: s.ok + 1 };
        });

        return { ...prev, wrongMap: nextWrong, qStats: nextStats };
      });

      const safeRecord: StudyHistoryRecord = {
        ...record,
        id: sanitizeFirestoreDocId(record.id, 'sh'),
      };

      const nextHistory = [safeRecord, ...historyRef.current].slice(0, 200);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      pendingHistoryIdsRef.current.add(safeRecord.id);
      saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/studyHistory`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, path, safeRecord.id), serializeHistoryForFirestore(user.uid, safeRecord))
          );
          pendingHistoryIdsRef.current.delete(safeRecord.id);
          saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.CREATE, `${path}/${safeRecord.id}`);
        }
      }
    },
    [mutateStudyState, user]
  );

  const updateQuizCompletionRecord = useCallback(
    async (params: {
      record: StudyHistoryRecord;
      wrongIds: string[];
      correctIds: string[];
    }) => {
      const { record, wrongIds, correctIds } = params;

      mutateStudyState((prev) => {
        const nextWrong = { ...prev.wrongMap };
        wrongIds.forEach((id) => {
          nextWrong[id] = true;
        });
        correctIds.forEach((id) => {
          delete nextWrong[id];
        });
        return { ...prev, wrongMap: nextWrong };
      });

      const safeRecord: StudyHistoryRecord = {
        ...record,
        id: sanitizeFirestoreDocId(record.id, 'sh'),
      };

      const existsInHistory = historyRef.current.some((item) => item.id === safeRecord.id);
      const nextHistory = existsInHistory
        ? historyRef.current.map((item) => (item.id === safeRecord.id ? safeRecord : item))
        : [safeRecord, ...historyRef.current].slice(0, 200);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      pendingHistoryIdsRef.current.add(safeRecord.id);
      saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/studyHistory`;
        const historyRefDoc = doc(db, path, safeRecord.id);
        try {
          try {
            await raceWithFirestoreQuotaPause(
              updateDoc(historyRefDoc, serializeHistoryFieldsForFirestore(user.uid, safeRecord))
            );
          } catch {
            await raceWithFirestoreQuotaPause(
              setDoc(historyRefDoc, serializeHistoryForFirestore(user.uid, safeRecord))
            );
          }
          pendingHistoryIdsRef.current.delete(safeRecord.id);
          saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.UPDATE, `${path}/${safeRecord.id}`);
        }
      }
    },
    [mutateStudyState, user]
  );

  const addSingleQuestion = useCallback(
    async (input: AddSingleQuestionInput): Promise<{ added: boolean; duplicate?: boolean }> => {
      const normalized = normalizeStudyQuestionV2(input, {
        idPrefix: 'q',
        defaultOrigen: 'Manual',
        defaultActualizadaBOE: true,
        ts: Date.now(),
      });
      if (!normalized) return { added: false };

      const q: StudyQuestion = {
        ...normalized,
        id: sanitizeFirestoreDocId(normalized.id, 'q'),
        topicLocked:
          input.topicLocked ??
          (normalized.bloque === 'TEORIA' &&
            resolveQuestionTopicNumber(normalized) !== UNCLASSIFIED_TOPIC_NUMBER),
      };

      const { added } = deduplicateQuestions(customQuestionsRef.current, [q]);
      if (added.length === 0) return { added: false, duplicate: true };

      customQuestionsRef.current = [q, ...customQuestionsRef.current];
      setCustomQuestions((prev) => [q, ...prev]);
      await upsertCustomQuestionsInIdb([q]);
      void persistQuestionsToFirestoreBatch([q]);

      return { added: true };
    },
    [persistQuestionsToFirestoreBatch]
  );

  const markDriveFileProcessed = useCallback((fileId: string, addedCount: number) => {
    setProcessedDriveFiles((prev) => {
      const prevEntry = prev[fileId];
      const next = {
        ...prev,
        [fileId]: {
          count: (prevEntry?.count || 0) + addedCount,
          ts: Date.now(),
        },
      };
      try {
        window.localStorage.setItem(LOCAL_DRIVE_PROCESSED_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const addGeneratedQuestionsBatch = useCallback(
    async (
      items: Array<AddSingleQuestionInput>
    ): Promise<{ added: number; duplicates: number }> => {
      const now = Date.now();
      const candidates: StudyQuestion[] = [];
      items.forEach((item, idx) => {
        const normalized = normalizeStudyQuestionV2(item, {
          idPrefix: `qai_${idx}`,
          defaultOrigen: item.origen || item.fuente || 'Importación IA',
          defaultActualizadaBOE: item.actualizadaBOE ?? true,
          ts: now + idx,
        });
        if (normalized) candidates.push(normalized);
      });

      const { added: rawAdded, duplicates } = deduplicateQuestions(customQuestionsRef.current, candidates);
      const { nextQuestions: added } = reclassifyQuestionBankLocally(rawAdded);

      if (added.length > 0) {
        customQuestionsRef.current = [...added, ...customQuestionsRef.current];
        setCustomQuestions((prev) => [...added, ...prev]);
        await upsertCustomQuestionsInIdb(added);
      }

      return { added: added.length, duplicates };
    },
    []
  );

  const importUniversalText = useCallback(
    async (
      rawText: string,
      sourceLabel = 'Importación'
    ): Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }> => {
      const parsed = parseUniversalStudyImport(rawText, sourceLabel);
      const { added: rawAdded, duplicates } = deduplicateQuestions(
        customQuestionsRef.current,
        parsed.questions
      );
      const { nextQuestions: added } = reclassifyQuestionBankLocally(rawAdded);

      if (added.length > 0) {
        customQuestionsRef.current = [...added, ...customQuestionsRef.current];
        setCustomQuestions((prev) => [...added, ...prev]);
        await upsertCustomQuestionsInIdb(added);
      }

      let restoredBackup = false;
      if (parsed.backupData) {
        restoredBackup = true;
        const b = parsed.backupData;
        mutateStudyState((prev) => ({
          ...prev,
          cutoff: typeof b.cutoff === 'number' ? b.cutoff : prev.cutoff,
          wrongMap: { ...prev.wrongMap, ...(b.wrongMap || {}) },
          favMap: { ...prev.favMap, ...(b.favMap || {}) },
          qStats: { ...prev.qStats, ...(b.qStats || {}) },
          deletedQMap: { ...prev.deletedQMap, ...(b.deletedQMap || {}) },
          readTopics: { ...(prev.readTopics || {}) },
          driveTemarioIndex: prev.driveTemarioIndex ?? null,
        }));

        if (Array.isArray(b.history) && b.history.length > 0) {
          const existingIds = new Set(history.map((h) => h.id));
          const newHistory = b.history
            .filter((h) => h && h.id && !existingIds.has(h.id))
            .slice(0, 100);
          if (newHistory.length > 0) {
            setHistory((prev) =>
              [...newHistory, ...prev].sort((a, bRec) => bRec.date.localeCompare(a.date))
            );
            if (user && !isFirestoreQuotaPaused()) {
              const hPath = `users/${user.uid}/studyHistory`;
              try {
                const batch = writeBatch(db);
                for (const rec of newHistory) {
                  const safeId = sanitizeFirestoreDocId(rec.id, 'sh');
                  batch.set(doc(db, hPath, safeId), serializeHistoryForFirestore(user.uid, rec));
                }
                await raceWithFirestoreQuotaPause(batch.commit());
                clearFirestoreSyncError();
              } catch (error) {
                reportFirestoreError(error, OperationType.WRITE, hPath);
              }
            }
          }
        }
      }

      return { added: added.length, duplicates, skipped: parsed.skipped, restoredBackup };
    },
    [history, mutateStudyState, user]
  );

  const excludeDefectiveQuestion = useCallback(
    async (question: StudyQuestion) => {
      const cleanId = question.id.trim();
      if (!cleanId) return;

      const nextSet = new Set(excludedQuestionIdsRef.current);
      nextSet.add(cleanId);
      excludedQuestionIdsRef.current = nextSet;
      setExcludedQuestionIds(nextSet);

      const cur = studyStateRef.current;
      if (cur.wrongMap[cleanId] || cur.favMap[cleanId]) {
        mutateStudyState((prev) => {
          const nextWrong = { ...prev.wrongMap };
          const nextFav = { ...prev.favMap };
          delete nextWrong[cleanId];
          delete nextFav[cleanId];
          return {
            ...prev,
            wrongMap: nextWrong,
            favMap: nextFav,
          };
        });
      }

      await addExcludedQuestionIdToIdb(cleanId);
    },
    [mutateStudyState]
  );

  const restoreExcludedQuestion = useCallback(async (questionId: string) => {
    const cleanId = questionId.trim();
    if (!cleanId) return;

    const nextSet = new Set(excludedQuestionIdsRef.current);
    nextSet.delete(cleanId);
    excludedQuestionIdsRef.current = nextSet;
    setExcludedQuestionIds(nextSet);

    await removeExcludedQuestionIdFromIdb(cleanId);
  }, []);

  const deleteQuestion = useCallback(
    async (question: StudyQuestion) => {
      mutateStudyState((prev) => {
        const nextWrong = { ...prev.wrongMap };
        const nextFav = { ...prev.favMap };
        const nextStats = { ...prev.qStats };
        delete nextWrong[question.id];
        delete nextFav[question.id];
        delete nextStats[question.id];
        return {
          ...prev,
          wrongMap: nextWrong,
          favMap: nextFav,
          qStats: nextStats,
        };
      });

      customQuestionsRef.current = customQuestionsRef.current.filter((q) => q.id !== question.id);
      setCustomQuestions((prev) => prev.filter((q) => q.id !== question.id));
      recordDeletedCustomQuestionId(question.id);
      await deleteCustomQuestionFromIdb(question.id);
    },
    [mutateStudyState]
  );

  const clearQuestionBank = useCallback(async (): Promise<{ deletedCount: number }> => {
    driveBankMutationEpochRef.current += 1;
    const previousCount = customQuestionsRef.current.length;

    customQuestionsRef.current = [];
    setCustomQuestions([]);
    setDriveBankMeta(null);
    setDriveBankSyncError(null);

    mutateStudyState((prev) => ({
      ...prev,
      wrongMap: {},
      favMap: {},
      qStats: {},
      deletedQMap: {},
    }));

    await clearAllCustomQuestionsFromIdb();

    try {
      window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_DRIVE_PROCESSED_KEY);
      window.localStorage.removeItem(PENDING_Q_UPLOADS_KEY);
      setProcessedDriveFiles({});
      const clearedSnap: LocalStudySnapshot = {
        schemaVersion: STUDY_SCHEMA_VERSION,
        studyState: {
          ...studyStateRef.current,
          wrongMap: {},
          favMap: {},
          qStats: {},
          deletedQMap: {},
        },
        customQuestions: [],
        history,
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(clearedSnap));
    } catch {
      // Ignore storage errors
    }

    return { deletedCount: previousCount };
  }, [history, mutateStudyState]);

  const deleteHistoryRecord = useCallback(
    async (recordId: string) => {
      const next = historyRef.current.filter((r) => r.id !== recordId);
      historyRef.current = next;
      setHistory(next);
      pendingHistoryIdsRef.current.delete(recordId);
      saveIdSet(PENDING_H_UPLOADS_KEY, pendingHistoryIdsRef.current);
      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/studyHistory/${recordId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/studyHistory`, recordId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  const buildFullBackupPayload = useCallback(() => {
    return {
      tipo: 'cnp_full_backup',
      schemaVersion: STUDY_SCHEMA_VERSION,
      version: 'PlanCNP-Edupol-2026-v2',
      exportedAt: new Date().toISOString(),
      cutoff: studyState.cutoff,
      wrongMap: studyState.wrongMap,
      favMap: studyState.favMap,
      qStats: studyState.qStats,
      deletedQMap: studyState.deletedQMap,
      readTopics: studyState.readTopics,
      topicTouches: studyState.topicTouches,
      driveTemarioIndex: studyState.driveTemarioIndex,
      customQuestions,
      history,
    };
  }, [customQuestions, history, studyState]);

  const updateSingleQuestion = useCallback(
    async (
      updated: StudyQuestion
    ): Promise<{ ok: boolean; syncedToCloud: boolean; errorMessage?: string }> => {
      const isTeoria = updated.bloque === 'TEORIA';
      const resolvedTopicNum = isTeoria ? resolveQuestionTopicNumber(updated) : 0;
      const stamped: StudyQuestion = {
        ...updated,
        tema: isTeoria ? resolvedTopicNum : null,
        topicNumber: resolvedTopicNum,
        topicName: isTeoria
          ? getCanonicalTopicName(resolvedTopicNum)
          : updated.bloque === 'INGLES'
            ? 'Inglés'
            : 'Psicotécnicos',
        topicVerifiedVersion: updated.topicVerifiedVersion || CURRENT_TOPIC_AUDIT_VERSION,
      };
      if (!isValidStudyQuestionV2(stamped)) {
        return { ok: false, syncedToCloud: false, errorMessage: 'La pregunta no cumple el formato válido.' };
      }

      const nextList = customQuestionsRef.current.map((q) => (q.id === stamped.id ? stamped : q));
      const found = customQuestionsRef.current.some((q) => q.id === stamped.id);
      const finalList = found ? nextList : [stamped, ...nextList];
      customQuestionsRef.current = finalList;
      setCustomQuestions(finalList);
      await upsertCustomQuestionsInIdb([stamped]);
      const syncedToCloud = await persistQuestionsToFirestoreBatch([stamped]);

      return { ok: true, syncedToCloud };
    },
    [persistQuestionsToFirestoreBatch]
  );

  const batchUpdateQuestions = useCallback(
    async (
      updates: StudyQuestion[]
    ): Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }> => {
      const valid = updates
        .map((q) => {
          const isTeoria = q.bloque === 'TEORIA';
          const resolvedTopicNum = isTeoria ? resolveQuestionTopicNumber(q) : 0;
          return {
            ...q,
            tema: isTeoria ? resolvedTopicNum : null,
            topicNumber: resolvedTopicNum,
            topicName: isTeoria
              ? getCanonicalTopicName(resolvedTopicNum)
              : q.bloque === 'INGLES'
                ? 'Inglés'
                : 'Psicotécnicos',
            topicVerifiedVersion: q.topicVerifiedVersion || CURRENT_TOPIC_AUDIT_VERSION,
          };
        })
        .filter((q) => isValidStudyQuestionV2(q));
      if (valid.length === 0) {
        return { ok: true, updatedCount: 0, syncedToCloud: false };
      }
      const updateMap = new Map<string, StudyQuestion>();
      for (const q of valid) {
        updateMap.set(q.id, q);
      }

      const seenExisting = new Set<string>();
      const mapped = customQuestionsRef.current.map((existing) => {
        const replacement = updateMap.get(existing.id);
        if (replacement) {
          seenExisting.add(existing.id);
          return replacement;
        }
        return existing;
      });
      const newlyInserted: StudyQuestion[] = [];
      for (const [id, q] of updateMap.entries()) {
        if (!seenExisting.has(id)) {
          newlyInserted.push(q);
        }
      }
      const nextList = newlyInserted.length > 0 ? [...newlyInserted, ...mapped] : mapped;
      customQuestionsRef.current = nextList;
      setCustomQuestions(nextList);
      await upsertCustomQuestionsInIdb(valid);
      const syncedToCloud = await persistQuestionsToFirestoreBatch(valid);

      return { ok: true, updatedCount: updateMap.size, syncedToCloud };
    },
    [persistQuestionsToFirestoreBatch]
  );

  const reclassifyBankTopicsLocally = useCallback(
    async (options?: {
      forceAll?: boolean;
    }): Promise<{
      nextQuestions: StudyQuestion[];
      movedCount: number;
      locallyConfirmedCount: number;
    }> => {
      const res = reclassifyQuestionBankLocally(customQuestionsRef.current, options);
      if (res.changedQuestions.length > 0) {
        customQuestionsRef.current = res.nextQuestions;
        setCustomQuestions(res.nextQuestions);
        await upsertCustomQuestionsInIdb(res.changedQuestions);
      }
      const excluded = excludedQuestionIdsRef.current;
      const activeList =
        excluded.size === 0
          ? res.nextQuestions
          : res.nextQuestions.filter((q) => !excluded.has(q.id));
      return {
        nextQuestions: activeList,
        movedCount: res.movedCount,
        locallyConfirmedCount: res.locallyConfirmedCount,
      };
    },
    []
  );

  const applyTopicVerificationUpdates = useCallback(
    async (
      updates: StudyQuestion[]
    ): Promise<{ nextQuestions: StudyQuestion[]; updatedCount: number }> => {
      const valid = updates.filter((q) => isValidStudyQuestionV2(q));
      if (valid.length === 0) {
        const excluded = excludedQuestionIdsRef.current;
        const activeList =
          excluded.size === 0
            ? customQuestionsRef.current
            : customQuestionsRef.current.filter((q) => !excluded.has(q.id));
        return { nextQuestions: activeList, updatedCount: 0 };
      }
      const updateMap = new Map<string, StudyQuestion>();
      for (const q of valid) {
        updateMap.set(q.id, q);
      }
      const nextList = customQuestionsRef.current.map((existing) => updateMap.get(existing.id) ?? existing);
      customQuestionsRef.current = nextList;
      setCustomQuestions(nextList);
      await upsertCustomQuestionsInIdb(valid);

      const excluded = excludedQuestionIdsRef.current;
      const activeList =
        excluded.size === 0 ? nextList : nextList.filter((q) => !excluded.has(q.id));
      return { nextQuestions: activeList, updatedCount: updateMap.size };
    },
    []
  );

  const applyBankReauditBatch = useCallback(
    async (
      plan: {
        updates: StudyQuestion[];
        deleteIds: string[];
      },
      _options?: { skipCloudPull?: boolean }
    ): Promise<{
      ok: boolean;
      updatedCount: number;
      deletedCount: number;
      syncedToCloud: boolean;
      errorMessage?: string;
    }> => {
      const updates = plan.updates.filter((q) => isValidStudyQuestionV2(q));
      const deleteIdSet = new Set(plan.deleteIds.filter((id) => typeof id === 'string' && id.length > 0));
      const updateMap = new Map<string, StudyQuestion>();
      for (const q of updates) {
        if (!deleteIdSet.has(q.id)) {
          updateMap.set(q.id, q);
        }
      }

      if (deleteIdSet.size > 0) {
        const curState = studyStateRef.current;
        const touchesStudyState = Array.from(deleteIdSet).some(
          (id) =>
            Boolean(curState.wrongMap[id]) ||
            Boolean(curState.favMap[id]) ||
            Boolean(curState.qStats[id])
        );
        if (touchesStudyState) {
          mutateStudyState((prev) => {
            const nextWrong = { ...prev.wrongMap };
            const nextFav = { ...prev.favMap };
            const nextStats = { ...prev.qStats };
            deleteIdSet.forEach((id) => {
              delete nextWrong[id];
              delete nextFav[id];
              delete nextStats[id];
            });
            return {
              ...prev,
              wrongMap: nextWrong,
              favMap: nextFav,
              qStats: nextStats,
            };
          });
        }
        deleteIdSet.forEach((id) => {
          recordDeletedCustomQuestionId(id);
        });
      }

      const nextList: StudyQuestion[] = [];
      const seenIds = new Set<string>();
      for (const existing of customQuestionsRef.current) {
        if (deleteIdSet.has(existing.id)) continue;
        const replacement = updateMap.get(existing.id);
        nextList.push(replacement ?? existing);
        seenIds.add(existing.id);
      }
      for (const [id, q] of updateMap.entries()) {
        if (!seenIds.has(id)) {
          nextList.push(q);
        }
      }
      nextList.sort((a, b) => (b.ts || 0) - (a.ts || 0));

      customQuestionsRef.current = nextList;
      setCustomQuestions(nextList);
      await applyCustomQuestionsDeltaInIdb(
        Array.from(updateMap.values()),
        Array.from(deleteIdSet)
      );

      return {
        ok: true,
        updatedCount: updateMap.size,
        deletedCount: deleteIdSet.size,
        syncedToCloud: false,
      };
    },
    [mutateStudyState]
  );

  return {
    studyState,
    allQuestions,
    customQuestions,
    excludedQuestions,
    excludedQuestionIds,
    history,
    processedDriveFiles,
    driveBankMeta,
    driveBankSyncing,
    driveBankSyncError,
    driveBankAutoUpdateNotice,
    syncBankFromDriveAppsScript,
    checkDriveBankInBackground,
    markDriveFileProcessed,
    setCutoff,
    consumeNextPrintableSimNumber,
    setPrintableSimCounter,
    updateSimulacroCoachPrefs,
    toggleFav,
    markWrongDominated,
    setTopicRead,
    toggleTopicRead,
    saveTopicTouches,
    resetReadTopicsAndTouches,
    saveDriveTemarioIndex,
    recordQuizCompletion,
    updateQuizCompletionRecord,
    addSingleQuestion,
    addGeneratedQuestionsBatch,
    importUniversalText,
    updateSingleQuestion,
    batchUpdateQuestions,
    reclassifyBankTopicsLocally,
    applyTopicVerificationUpdates,
    excludeDefectiveQuestion,
    restoreExcludedQuestion,
    deleteQuestion,
    clearQuestionBank,
    applyBankReauditBatch,
    deleteHistoryRecord,
    buildFullBackupPayload,
    syncStudyWithCloud,
  };
}
