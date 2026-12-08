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
  clearAllCustomQuestionsFromIdb,
  deleteCustomQuestionFromIdb,
  loadCustomQuestionsFromIdb,
  loadDeletedCustomQuestionIds,
  recordDeletedCustomQuestionId,
  saveCustomQuestionsToIdb,
  upsertCustomQuestionsInIdb,
  wipeLegacyStudyBankIdb,
} from '../lib/localStudyBankDb';
import { DEFAULT_CUTOFF } from '../data/studyData';
import {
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
  mergeRemoteStudyQuestions,
  sanitizeFirestoreDocId,
} from '../utils/cloudSyncPolicy';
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
  isValidStudyQuestionV2,
  normalizeStudyQuestionV2,
} from '../utils/studyQuestionV2';
import {
  getNextPrintableSimNumber,
  mergePrintableSimCounter,
  PRINTABLE_SIM_COUNTER_STORAGE_KEY,
  sanitizePrintableSimCounter,
} from '../utils/printableSimCounter';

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
  cutoff: DEFAULT_CUTOFF,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
  readTopics: {},
  topicTouches: {},
  driveTemarioIndex: null,
  printableSimCounter: 0,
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
          cutoff:
            typeof parsed.studyState?.cutoff === 'number' &&
            parsed.studyState.cutoff >= 1 &&
            parsed.studyState.cutoff <= 10
              ? parsed.studyState.cutoff
              : DEFAULT_CUTOFF,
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

function serializeQuestionForFirestore(userId: string, q: StudyQuestion) {
  const cleanEnunciado = String(q.enunciado || '').trim().slice(0, 1000);
  const safeTema =
    q.bloque === 'TEORIA'
      ? Math.max(1, Math.min(45, Math.round(Number(q.tema) || 1)))
      : null;

  const rawOpts = Array.isArray(q.opciones) ? q.opciones.slice(0, 3) : [];
  while (rawOpts.length < 3) {
    rawOpts.push({ texto: '-', esCorrecta: false });
  }
  const firstCorrectIdx = rawOpts.findIndex((o) => Boolean(o?.esCorrecta));
  const safeCorrectIdx = firstCorrectIdx >= 0 ? firstCorrectIdx : 0;

  const payload: Record<string, unknown> = {
    userId,
    bloque: q.bloque,
    tema: safeTema,
    enunciado: cleanEnunciado.length >= 5 ? cleanEnunciado : `${cleanEnunciado} .....`.slice(0, 1000),
    opciones: rawOpts.map((opt, idx) => ({
      texto: String(opt?.texto || '').trim().slice(0, 400) || '-',
      esCorrecta: idx === safeCorrectIdx,
    })),
    permitirBarajado: Boolean(q.permitirBarajado),
    retroalimentacion: String(q.retroalimentacion || '').trim().slice(0, 1500),
    actualizadaBOE: Boolean(q.actualizadaBOE),
    origen: String(q.origen || 'Local').trim().slice(0, 160) || 'Local',
    ts: typeof q.ts === 'number' && Number.isFinite(q.ts) && q.ts >= 0 ? q.ts : Date.now(),
    updatedAt: serverTimestamp(),
  };
  if (q.notaActualizacion && q.notaActualizacion.trim().length > 0) {
    payload.notaActualizacion = q.notaActualizacion.trim().slice(0, 500);
  }
  if (typeof q.auditVersion === 'string') {
    const cleanAuditVer = q.auditVersion
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 32);
    if (cleanAuditVer.length > 0) {
      payload.auditVersion = cleanAuditVer;
    }
  }
  return payload;
}

function serializeHistoryForFirestore(userId: string, rec: StudyHistoryRecord) {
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
    createdAt: serverTimestamp(),
  };
}

export interface AddSingleQuestionInput {
  bloque?: StudyQuestionBlock;
  tema?: number | null;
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

  const studyStateRef = useRef(studyState);
  studyStateRef.current = studyState;
  const customQuestionsRef = useRef(customQuestions);
  customQuestionsRef.current = customQuestions;
  const historyRef = useRef(history);
  historyRef.current = history;
  const pendingQuestionIdsRef = useRef<Set<string>>(loadIdSet(PENDING_Q_UPLOADS_KEY));
  const pendingHistoryIdsRef = useRef<Set<string>>(loadIdSet(PENDING_H_UPLOADS_KEY));
  const dirtyStudyStateRef = useRef<boolean>(loadBoolFlag(DIRTY_STUDY_STATE_KEY));

  // Wipe legacy v1 IndexedDB if needed, then hydrate Schema v2 questions from IndexedDB v2
  useEffect(() => {
    let active = true;
    void (async () => {
      if (boot.migratedFromLegacy) {
        await wipeLegacyStudyBankIdb();
      }
      const idbList = await loadCustomQuestionsFromIdb();
      if (!active || idbList.length === 0) return;
      const deletedIds = loadDeletedCustomQuestionIds();
      const mergedMap = new Map<string, StudyQuestion>();
      for (const q of idbList) {
        if (!deletedIds.has(q.id)) mergedMap.set(q.id, q);
      }
      for (const q of customQuestionsRef.current) {
        if (!deletedIds.has(q.id) && !mergedMap.has(q.id)) {
          mergedMap.set(q.id, q);
        }
      }
      const merged = Array.from(mergedMap.values()).sort((a, b) => (b.ts || 0) - (a.ts || 0));
      customQuestionsRef.current = merged;
      setCustomQuestions(merged);
    })();
    return () => {
      active = false;
    };
  }, [boot.migratedFromLegacy]);

  // Local offline mirror (always stamped with schemaVersion = 2)
  useEffect(() => {
    try {
      const snap: LocalStudySnapshot = {
        schemaVersion: STUDY_SCHEMA_VERSION,
        studyState,
        customQuestions,
        history,
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snap));
    } catch {
      try {
        const slimSnap: LocalStudySnapshot = {
          schemaVersion: STUDY_SCHEMA_VERSION,
          studyState,
          customQuestions: customQuestions.slice(0, 150),
          history,
        };
        window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(slimSnap));
      } catch {
        // Ignore storage quota
      }
    }
  }, [studyState, customQuestions, history]);

  const persistStudyState = useCallback(
    async (next: StudyStateData): Promise<boolean> => {
      if (!user || isFirestoreQuotaPaused()) return false;
      const path = `users/${user.uid}/studyState/current`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/studyState`, 'current'), {
            userId: user.uid,
            cutoff: Math.max(1, Math.min(10, Number(next.cutoff.toFixed(2)))),
            wrongMap: trimBoolMap(next.wrongMap, 1000),
            favMap: trimBoolMap(next.favMap, 1000),
            qStats: trimStatsMap(next.qStats, 1500),
            deletedQMap: trimBoolMap(next.deletedQMap, 500),
            readTopics: sanitizeReadTopicsMap(next.readTopics),
            topicTouches: serializeTopicTouchMap(next.topicTouches),
            driveTemarioIndex: sanitizeDriveTemarioIndex(next.driveTemarioIndex),
            printableSimCounter: sanitizePrintableSimCounter(next.printableSimCounter),
            updatedAt: serverTimestamp(),
          })
        );
        dirtyStudyStateRef.current = false;
        saveBoolFlag(DIRTY_STUDY_STATE_KEY, false);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    },
    [user]
  );

  const uploadQuestionsToFirestore = useCallback(
    async (uid: string, list: StudyQuestion[]): Promise<boolean> => {
      if (list.length === 0) return true;
      if (isFirestoreQuotaPaused()) return false;
      const colPath = `users/${uid}/studyQuestions`;
      try {
        for (let i = 0; i < list.length; i += 400) {
          const chunk = list.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const q of chunk) {
            const safeId = sanitizeFirestoreDocId(q.id, 'qv2');
            batch.set(doc(db, colPath, safeId), serializeQuestionForFirestore(uid, q));
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }
        list.forEach((q) => pendingQuestionIdsRef.current.delete(q.id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, colPath);
        return false;
      }
    },
    []
  );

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
        const next: StudyStateData = {
          cutoff: typeof d.cutoff === 'number' ? d.cutoff : DEFAULT_CUTOFF,
          wrongMap: d.wrongMap || {},
          favMap: d.favMap || {},
          qStats: d.qStats || {},
          deletedQMap: d.deletedQMap || {},
          readTopics: sanitizeReadTopicsMap(d.readTopics),
          topicTouches: serializeTopicTouchMap(
            mergeTopicTouchMaps(
              sanitizeTopicTouchMap(studyStateRef.current.topicTouches),
              sanitizeTopicTouchMap(d.topicTouches)
            )
          ),
          driveTemarioIndex: sanitizeDriveTemarioIndex(d.driveTemarioIndex),
          printableSimCounter: mergePrintableSimCounter(
            studyStateRef.current.printableSimCounter,
            d.printableSimCounter,
            dirtyStudyStateRef.current
          ),
        };
        saveBackupPrintableSimCounter(next.printableSimCounter ?? 0);
        studyStateRef.current = next;
        setStudyState(next);
      },
      (error) => {
        reportFirestoreError(error, OperationType.GET, statePath);
      }
    );

    const qPath = `users/${user.uid}/studyQuestions`;
    const unsubQuestions = onSnapshot(
      query(collection(db, qPath), where('userId', '==', user.uid), limit(2500)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache && snap.empty) return;
        const deletedIds = loadDeletedCustomQuestionIds();
        const cloudList: StudyQuestion[] = snap.docs
          .map((d) => {
            const candidate = { ...d.data(), id: d.id };
            return isValidStudyQuestionV2(candidate) ? candidate : null;
          })
          .filter((q): q is StudyQuestion => q !== null && !deletedIds.has(q.id));

        const { merged, confirmedUploadedIds } = mergeRemoteStudyQuestions({
          remoteQuestions: cloudList,
          localQuestions: customQuestionsRef.current,
          pendingUploadIds: pendingQuestionIdsRef.current,
          pendingDeleteIds: deletedIds,
        });

        if (confirmedUploadedIds.length > 0) {
          confirmedUploadedIds.forEach((id) => pendingQuestionIdsRef.current.delete(id));
          saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        }

        customQuestionsRef.current = merged;
        setCustomQuestions(merged);
        void saveCustomQuestionsToIdb(merged);
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, qPath);
      }
    );

    const hPath = `users/${user.uid}/studyHistory`;
    const unsubHistory = onSnapshot(
      query(collection(db, hPath), where('userId', '==', user.uid), limit(250)),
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

    return () => {
      unsubState();
      unsubQuestions();
      unsubHistory();
    };
  }, [authReady, user]);

  /**
   * Forces a true server-side Firestore pull (`getDocFromServer` + `getDocsFromServer`)
   * for studyState, studyQuestions v2, and studyHistory, uploading only genuinely pending
   * offline items and replacing stale local caches cleanly across iPhone <-> Tablet.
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
    const qPath = `users/${user.uid}/studyQuestions`;
    const hPath = `users/${user.uid}/studyHistory`;

    try {
      if (dirtyStudyStateRef.current) {
        const statePushed = await persistStudyState(studyStateRef.current);
        if (!statePushed) return { ok: false, errorMessage: 'No se pudo guardar el estado de estudio.' };
      }

      const [stateSnap, qSnap, hSnap] = await Promise.all([
        getDoc(doc(db, `users/${user.uid}/studyState`, 'current')),
        getDocs(query(collection(db, qPath), where('userId', '==', user.uid), limit(2500))),
        getDocs(query(collection(db, hPath), where('userId', '==', user.uid), limit(250))),
      ]);

      if (stateSnap.exists()) {
        const d = stateSnap.data() as Partial<StudyStateData>;
        const nextState: StudyStateData = {
          cutoff: typeof d.cutoff === 'number' ? d.cutoff : DEFAULT_CUTOFF,
          wrongMap: d.wrongMap || {},
          favMap: d.favMap || {},
          qStats: d.qStats || {},
          deletedQMap: d.deletedQMap || {},
          readTopics: sanitizeReadTopicsMap(d.readTopics),
          topicTouches: serializeTopicTouchMap(
            mergeTopicTouchMaps(
              sanitizeTopicTouchMap(studyStateRef.current.topicTouches),
              sanitizeTopicTouchMap(d.topicTouches)
            )
          ),
          driveTemarioIndex: sanitizeDriveTemarioIndex(d.driveTemarioIndex),
          printableSimCounter: mergePrintableSimCounter(
            studyStateRef.current.printableSimCounter,
            d.printableSimCounter,
            dirtyStudyStateRef.current
          ),
        };
        saveBackupPrintableSimCounter(nextState.printableSimCounter ?? 0);
        studyStateRef.current = nextState;
        setStudyState(nextState);
      }

      const deletedIds = loadDeletedCustomQuestionIds();
      const remoteQuestions: StudyQuestion[] = qSnap.docs
        .map((d) => {
          const candidate = { ...d.data(), id: d.id };
          return isValidStudyQuestionV2(candidate) ? candidate : null;
        })
        .filter((q): q is StudyQuestion => q !== null && !deletedIds.has(q.id));

      const qMerge = mergeRemoteStudyQuestions({
        remoteQuestions,
        localQuestions: customQuestionsRef.current,
        pendingUploadIds: pendingQuestionIdsRef.current,
        pendingDeleteIds: deletedIds,
      });

      if (qMerge.confirmedUploadedIds.length > 0) {
        qMerge.confirmedUploadedIds.forEach((id) => pendingQuestionIdsRef.current.delete(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
      }

      customQuestionsRef.current = qMerge.merged;
      setCustomQuestions(qMerge.merged);
      await saveCustomQuestionsToIdb(qMerge.merged);

      if (qMerge.toUpload.length > 0) {
        const uploaded = await uploadQuestionsToFirestore(user.uid, qMerge.toUpload);
        if (!uploaded) return { ok: false, errorMessage: 'Error subiendo preguntas v2 a Firestore.' };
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

      return { ok: true };
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.GET, statePath);
      return { ok: false, errorMessage: alert.message };
    }
  }, [user, persistStudyState, uploadQuestionsToFirestore, uploadHistoryToFirestore]);

  const mutateStudyState = useCallback(
    (updater: (prev: StudyStateData) => StudyStateData) => {
      const next = updater(studyStateRef.current);
      studyStateRef.current = next;
      dirtyStudyStateRef.current = true;
      saveBoolFlag(DIRTY_STUDY_STATE_KEY, true);
      setStudyState(next);
      void persistStudyState(next);
    },
    [persistStudyState]
  );

  // Embedded BASE_QUESTIONS is intentionally empty; the bank starts strictly at 0
  const allQuestions = useMemo<StudyQuestion[]>(() => {
    return customQuestions;
  }, [customQuestions]);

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

  const addSingleQuestion = useCallback(
    async (input: AddSingleQuestionInput): Promise<{ added: boolean; duplicate?: boolean }> => {
      const q = normalizeStudyQuestionV2(input, {
        idPrefix: 'q',
        defaultOrigen: 'Manual',
        defaultActualizadaBOE: true,
        ts: Date.now(),
      });
      if (!q) return { added: false };

      const { added } = deduplicateQuestions(customQuestionsRef.current, [q]);
      if (added.length === 0) return { added: false, duplicate: true };

      customQuestionsRef.current = [q, ...customQuestionsRef.current];
      setCustomQuestions((prev) => [q, ...prev]);
      pendingQuestionIdsRef.current.add(q.id);
      saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
      await upsertCustomQuestionsInIdb([q]);

      if (user) {
        await uploadQuestionsToFirestore(user.uid, [q]);
      }

      return { added: true };
    },
    [user, uploadQuestionsToFirestore]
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

      const { added, duplicates } = deduplicateQuestions(customQuestionsRef.current, candidates);

      if (added.length > 0) {
        customQuestionsRef.current = [...added, ...customQuestionsRef.current];
        setCustomQuestions((prev) => [...added, ...prev]);
        added.forEach((q) => pendingQuestionIdsRef.current.add(q.id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        await upsertCustomQuestionsInIdb(added);

        if (user) {
          await uploadQuestionsToFirestore(user.uid, added);
        }
      }

      return { added: added.length, duplicates };
    },
    [user, uploadQuestionsToFirestore]
  );

  const importUniversalText = useCallback(
    async (
      rawText: string,
      sourceLabel = 'Importación'
    ): Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }> => {
      const parsed = parseUniversalStudyImport(rawText, sourceLabel);
      const { added, duplicates } = deduplicateQuestions(
        customQuestionsRef.current,
        parsed.questions
      );

      if (added.length > 0) {
        customQuestionsRef.current = [...added, ...customQuestionsRef.current];
        setCustomQuestions((prev) => [...added, ...prev]);
        added.forEach((q) => pendingQuestionIdsRef.current.add(q.id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        await upsertCustomQuestionsInIdb(added);

        if (user) {
          await uploadQuestionsToFirestore(user.uid, added);
        }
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
    [history, mutateStudyState, user, uploadQuestionsToFirestore]
  );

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
      pendingQuestionIdsRef.current.delete(question.id);
      saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
      recordDeletedCustomQuestionId(question.id);
      await deleteCustomQuestionFromIdb(question.id);

      if (user && !isFirestoreQuotaPaused()) {
        const safeId = sanitizeFirestoreDocId(question.id, 'qv2');
        const path = `users/${user.uid}/studyQuestions/${safeId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/studyQuestions`, safeId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [mutateStudyState, user]
  );

  const clearQuestionBank = useCallback(async (): Promise<{ deletedCount: number }> => {
    const previousCount = customQuestionsRef.current.length;

    customQuestionsRef.current = [];
    setCustomQuestions([]);
    pendingQuestionIdsRef.current.clear();
    saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);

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

    if (user && !isFirestoreQuotaPaused()) {
      const colPath = `users/${user.uid}/studyQuestions`;
      try {
        const snap = await getDocs(
          query(collection(db, colPath), where('userId', '==', user.uid), limit(2500))
        );
        const docs = snap.docs;
        for (let i = 0; i < docs.length; i += 400) {
          const batch = writeBatch(db);
          for (const d of docs.slice(i, i + 400)) {
            batch.delete(d.ref);
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }
        clearFirestoreSyncError();
      } catch (error) {
        reportFirestoreError(error, OperationType.DELETE, colPath);
      }
    }

    return { deletedCount: previousCount };
  }, [history, mutateStudyState, user]);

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
      if (!isValidStudyQuestionV2(updated)) {
        return { ok: false, syncedToCloud: false, errorMessage: 'La pregunta no cumple el formato válido.' };
      }

      const nextList = customQuestionsRef.current.map((q) => (q.id === updated.id ? updated : q));
      const found = customQuestionsRef.current.some((q) => q.id === updated.id);
      const finalList = found ? nextList : [updated, ...nextList];
      customQuestionsRef.current = finalList;
      setCustomQuestions(finalList);
      await upsertCustomQuestionsInIdb([updated]);

      if (!user || isFirestoreQuotaPaused()) {
        pendingQuestionIdsRef.current.add(updated.id);
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        return { ok: true, syncedToCloud: false };
      }

      const safeId = sanitizeFirestoreDocId(updated.id, 'qv2');
      const path = `users/${user.uid}/studyQuestions/${safeId}`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/studyQuestions`, safeId), serializeQuestionForFirestore(user.uid, updated))
        );
        pendingQuestionIdsRef.current.delete(updated.id);
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        clearFirestoreSyncError();
        return { ok: true, syncedToCloud: true };
      } catch (error) {
        pendingQuestionIdsRef.current.add(updated.id);
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        const alert = reportFirestoreError(error, OperationType.WRITE, path);
        return { ok: false, syncedToCloud: false, errorMessage: alert.message };
      }
    },
    [user]
  );

  const batchUpdateQuestions = useCallback(
    async (
      updates: StudyQuestion[]
    ): Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }> => {
      const valid = updates.filter((q) => isValidStudyQuestionV2(q));
      if (valid.length === 0) {
        return { ok: true, updatedCount: 0, syncedToCloud: true };
      }
      const updateMap = new Map<string, StudyQuestion>();
      for (const q of valid) {
        updateMap.set(q.id, q);
      }

      const nextList = customQuestionsRef.current.map((existing) => updateMap.get(existing.id) ?? existing);
      customQuestionsRef.current = nextList;
      setCustomQuestions(nextList);
      await saveCustomQuestionsToIdb(nextList);

      if (!user || isFirestoreQuotaPaused()) {
        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.add(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        return { ok: true, updatedCount: updateMap.size, syncedToCloud: false };
      }

      const qPath = `users/${user.uid}/studyQuestions`;
      const list = Array.from(updateMap.values());
      try {
        // Strict chunking of max 450 docs per Firestore writeBatch
        for (let i = 0; i < list.length; i += 450) {
          const chunk = list.slice(i, i + 450);
          const batch = writeBatch(db);
          for (const q of chunk) {
            const safeId = sanitizeFirestoreDocId(q.id, 'qv2');
            batch.set(doc(db, qPath, safeId), serializeQuestionForFirestore(user.uid, q));
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }
        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.delete(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        clearFirestoreSyncError();
        return { ok: true, updatedCount: updateMap.size, syncedToCloud: true };
      } catch (error) {
        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.add(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        const alert = reportFirestoreError(error, OperationType.WRITE, qPath);
        return { ok: false, updatedCount: updateMap.size, syncedToCloud: false, errorMessage: alert.message };
      }
    },
    [user]
  );

  const applyBankReauditBatch = useCallback(
    async (
      plan: {
        updates: StudyQuestion[];
        deleteIds: string[];
      },
      options?: { skipCloudPull?: boolean }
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

      // 1. Update local React state, studyState stats for deleted IDs, IndexedDB & localStorage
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
          pendingQuestionIdsRef.current.delete(id);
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
      await saveCustomQuestionsToIdb(nextList);

      // 2. Persist updates & deletes to Firestore in writeBatch chunks of up to 400 ops
      if (!user || isFirestoreQuotaPaused()) {
        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.add(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        return {
          ok: true,
          updatedCount: updateMap.size,
          deletedCount: deleteIdSet.size,
          syncedToCloud: false,
        };
      }

      const qPath = `users/${user.uid}/studyQuestions`;
      type BatchOp =
        | { kind: 'set'; question: StudyQuestion }
        | { kind: 'delete'; id: string };
      const ops: BatchOp[] = [
        ...Array.from(updateMap.values()).map((question): BatchOp => ({ kind: 'set', question })),
        ...Array.from(deleteIdSet).map((id): BatchOp => ({ kind: 'delete', id })),
      ];

      try {
        for (let i = 0; i < ops.length; i += 400) {
          const chunk = ops.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const op of chunk) {
            if (op.kind === 'set') {
              const safeId = sanitizeFirestoreDocId(op.question.id, 'qv2');
              batch.set(
                doc(db, qPath, safeId),
                serializeQuestionForFirestore(user.uid, op.question)
              );
            } else {
              const safeId = sanitizeFirestoreDocId(op.id, 'qv2');
              batch.delete(doc(db, qPath, safeId));
            }
          }
          await raceWithFirestoreQuotaPause(batch.commit());
        }

        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.delete(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        clearFirestoreSyncError();

        if (options?.skipCloudPull) {
          return {
            ok: true,
            updatedCount: updateMap.size,
            deletedCount: deleteIdSet.size,
            syncedToCloud: true,
          };
        }

        // Force server pull/sync so cross-device caches stay 100% aligned
        const syncRes = await syncStudyWithCloud();
        return {
          ok: true,
          updatedCount: updateMap.size,
          deletedCount: deleteIdSet.size,
          syncedToCloud: syncRes.ok,
          errorMessage: syncRes.ok ? undefined : syncRes.errorMessage,
        };
      } catch (error) {
        updateMap.forEach((_q, id) => pendingQuestionIdsRef.current.add(id));
        saveIdSet(PENDING_Q_UPLOADS_KEY, pendingQuestionIdsRef.current);
        const alert = reportFirestoreError(error, OperationType.WRITE, qPath);
        return {
          ok: false,
          updatedCount: updateMap.size,
          deletedCount: deleteIdSet.size,
          syncedToCloud: false,
          errorMessage: alert.message,
        };
      }
    },
    [mutateStudyState, syncStudyWithCloud, user]
  );

  return {
    studyState,
    allQuestions,
    customQuestions,
    history,
    processedDriveFiles,
    markDriveFileProcessed,
    setCutoff,
    consumeNextPrintableSimNumber,
    setPrintableSimCounter,
    toggleFav,
    markWrongDominated,
    setTopicRead,
    toggleTopicRead,
    saveTopicTouches,
    resetReadTopicsAndTouches,
    saveDriveTemarioIndex,
    recordQuizCompletion,
    addSingleQuestion,
    addGeneratedQuestionsBatch,
    importUniversalText,
    updateSingleQuestion,
    batchUpdateQuestions,
    deleteQuestion,
    clearQuestionBank,
    applyBankReauditBatch,
    deleteHistoryRecord,
    buildFullBackupPayload,
    syncStudyWithCloud,
  };
}
