import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Timestamp,
} from 'firebase/firestore';
import {
  clearFirestoreSyncError,
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey, RunDayId, RunWorkoutPlan, StrengthDayId, StrengthWorkoutPlan } from '../types/training';
import {
  buildDayHistoryEntry,
  getBlockStatus,
  getDateIsoForCurrentWeekDay,
  trimDailyHistory,
} from '../utils/scheduleMetrics';
import {
  createEmptyScheduleMeta,
  hydrateScheduleFromParsed,
  markDayEditedInMeta,
  markScheduleSyncedInMeta,
  mergeCloudScheduleWithLocal,
  sanitizeScheduleMeta,
  type SchedulePersistenceMeta,
} from '../utils/schedulePersistence';
import {
  buildDefaultDaySchedule,
  buildDefaultWeeklySchedule,
  ORDERED_DAY_KEYS,
  reorderScheduleBlocks,
  sanitizeDailyHistory,
  sanitizeScheduleBlock,
  sortScheduleBlocks,
} from '../utils/scheduleUtils';
import { getTodayISO } from '../utils/trainingMath';

const LOCAL_SCHEDULE_KEY = 'plan_cnp_weekly_schedule_v2';
const LOCAL_SCHEDULE_META_KEY = 'plan_cnp_weekly_schedule_meta_v1';
const LEGACY_SCHEDULE_KEY = 'plan_cnp_weekly_schedule_v1';

function loadScheduleMeta(): SchedulePersistenceMeta {
  try {
    const raw = window.localStorage.getItem(LOCAL_SCHEDULE_META_KEY);
    if (!raw) return createEmptyScheduleMeta();
    return sanitizeScheduleMeta(JSON.parse(raw));
  } catch {
    return createEmptyScheduleMeta();
  }
}

function saveScheduleMeta(meta: SchedulePersistenceMeta) {
  try {
    window.localStorage.setItem(LOCAL_SCHEDULE_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore quota issues
  }
}

function extractFirestoreMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    try {
      return (ts as Timestamp).toMillis();
    } catch {
      return 0;
    }
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function loadLocalSchedule(fallback: WeeklyScheduleData, meta: SchedulePersistenceMeta): WeeklyScheduleData {
  try {
    const raw = window.localStorage.getItem(LOCAL_SCHEDULE_KEY);
    if (!raw) {
      const legacyRaw = window.localStorage.getItem(LEGACY_SCHEDULE_KEY);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as Partial<WeeklyScheduleData>;
        return {
          ...fallback,
          aiSummary:
            typeof legacyParsed.aiSummary === 'string'
              ? legacyParsed.aiSummary.slice(0, 1450)
              : '',
          dailyHistory: sanitizeDailyHistory(legacyParsed.dailyHistory),
        };
      }
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<WeeklyScheduleData>;
    return hydrateScheduleFromParsed(parsed, fallback, meta.editedDays);
  } catch {
    return fallback;
  }
}

export function useScheduleStore(
  user: User | null,
  authReady: boolean,
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>,
  runPlans: Record<RunDayId, RunWorkoutPlan>
) {
  const metaRef = useRef<SchedulePersistenceMeta>(loadScheduleMeta());
  const [schedule, setSchedule] = useState<WeeklyScheduleData>(() =>
    loadLocalSchedule(buildDefaultWeeklySchedule({ strengthPlans, runPlans }), metaRef.current)
  );
  const [structureEditVersion, setStructureEditVersion] = useState(0);

  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
  const lastSyncedSigRef = useRef<string | null>(null);
  const cloudDebounceRef = useRef<number | null>(null);

  const buildCleanPayload = useCallback((next: WeeklyScheduleData, uid: string) => {
    const cleanDays: Record<string, ScheduleBlock[]> = {};
    for (const dk of ORDERED_DAY_KEYS) {
      cleanDays[dk] = (next.days[dk] || []).slice(0, 24).map((b, i) =>
        sanitizeScheduleBlock(b, `${dk}_${i + 1}`)
      );
    }
    const cleanHistory = sanitizeDailyHistory(next.dailyHistory);
    return {
      userId: uid,
      days: cleanDays,
      aiSummary: (next.aiSummary || '').slice(0, 1450),
      dailyHistory: cleanHistory,
    };
  }, []);

  // Persist locally
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_SCHEDULE_KEY, JSON.stringify(schedule));
    } catch {
      // Ignore quota issues
    }
  }, [schedule]);

  const persistToCloud = useCallback(
    async (next: WeeklyScheduleData): Promise<boolean> => {
      if (cloudDebounceRef.current !== null) {
        window.clearTimeout(cloudDebounceRef.current);
        cloudDebounceRef.current = null;
      }
      if (!user || isFirestoreQuotaPaused()) return false;
      const path = `users/${user.uid}/weeklySchedule/current`;
      try {
        const cleanPayload = buildCleanPayload(next, user.uid);
        const sig = JSON.stringify(cleanPayload);
        if (lastSyncedSigRef.current === sig) {
          metaRef.current = markScheduleSyncedInMeta(metaRef.current, Date.now());
          saveScheduleMeta(metaRef.current);
          return true;
        }
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/weeklySchedule`, 'current'), {
            ...cleanPayload,
            updatedAt: serverTimestamp(),
          })
        );
        lastSyncedSigRef.current = sig;
        metaRef.current = markScheduleSyncedInMeta(metaRef.current, Date.now());
        saveScheduleMeta(metaRef.current);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    },
    [user, buildCleanPayload]
  );

  const scheduleCloudPersist = useCallback(() => {
    if (cloudDebounceRef.current !== null) {
      window.clearTimeout(cloudDebounceRef.current);
    }
    cloudDebounceRef.current = window.setTimeout(() => {
      cloudDebounceRef.current = null;
      void persistToCloud(scheduleRef.current);
    }, 2500);
  }, [persistToCloud]);

  // Flush pending debounced schedule writes on pagehide or unmount
  useEffect(() => {
    const flushIfDirty = () => {
      if (cloudDebounceRef.current !== null) {
        window.clearTimeout(cloudDebounceRef.current);
        cloudDebounceRef.current = null;
      }
      if (metaRef.current.dirtyLocal && user && !isFirestoreQuotaPaused()) {
        void persistToCloud(scheduleRef.current);
      }
    };
    window.addEventListener('pagehide', flushIfDirty);
    return () => {
      window.removeEventListener('pagehide', flushIfDirty);
      flushIfDirty();
    };
  }, [user, persistToCloud]);

  // Real-time cloud listener (read-only: never write inside onSnapshot).
  // Only genuinely unsaved offline edits (`dirtyLocal === true`) stay protected until explicit Sync.
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/weeklySchedule/current`;
    const unsub = onSnapshot(
      doc(db, `users/${user.uid}/weeklySchedule`, 'current'),
      (snap) => {
        if (!snap.exists()) return;
        if (snap.metadata.hasPendingWrites) return;
        const d = snap.data() as Partial<WeeklyScheduleData> & { updatedAt?: unknown };
        const cloudUpdatedAtMs = extractFirestoreMillis(d.updatedAt);
        const base = buildDefaultWeeklySchedule({ strengthPlans, runPlans });
        const merged = mergeCloudScheduleWithLocal({
          localSchedule: scheduleRef.current,
          localMeta: metaRef.current,
          cloudData: d,
          cloudUpdatedAtMs,
          defaultSchedule: base,
        });
        if (merged.shouldPushLocalToCloud) return;
        if (merged.acceptedCloud) {
          lastSyncedSigRef.current = JSON.stringify(
            buildCleanPayload(merged.schedule, user.uid)
          );
          scheduleRef.current = merged.schedule;
          setSchedule(merged.schedule);
          if (!snap.metadata.fromCache) {
            metaRef.current = markScheduleSyncedInMeta(
              metaRef.current,
              cloudUpdatedAtMs || Date.now()
            );
            saveScheduleMeta(metaRef.current);
          }
        }
      },
      (error) => {
        reportFirestoreError(error, OperationType.GET, path);
      }
    );
    return () => unsub();
  }, [authReady, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback(
    (
      updater: (prev: WeeklyScheduleData) => WeeklyScheduleData,
      editedDay: DayKey | 'all' = 'all',
      isStructuralEdit = true
    ) => {
      const next = updater(scheduleRef.current);
      scheduleRef.current = next;
      metaRef.current = markDayEditedInMeta(metaRef.current, editedDay, Date.now());
      saveScheduleMeta(metaRef.current);
      setSchedule(next);
      if (isStructuralEdit) {
        setStructureEditVersion((v) => v + 1);
      }
      scheduleCloudPersist();
    },
    [scheduleCloudPersist]
  );

  const setBlockStatus = useCallback(
    (dayKey: DayKey, blockId: string, nextStatus: ScheduleBlockStatus) => {
      const targetDateIso = getDateIsoForCurrentWeekDay(dayKey, getTodayISO());
      commit(
        (prev) => {
          const updatedDay = (prev.days[dayKey] || []).map((b) =>
            b.id === blockId
              ? {
                  ...b,
                  status: nextStatus,
                  done: nextStatus === 'done',
                }
              : b
          );
          const dayEntry = buildDayHistoryEntry(targetDateIso, updatedDay);
          const nextHistory = trimDailyHistory(
            {
              ...(prev.dailyHistory || {}),
              [targetDateIso]: dayEntry,
            },
            90
          );
          return {
            ...prev,
            days: {
              ...prev.days,
              [dayKey]: updatedDay,
            },
            dailyHistory: nextHistory,
          };
        },
        dayKey,
        false
      );
    },
    [commit]
  );

  const toggleBlockDone = useCallback(
    (dayKey: DayKey, blockId: string) => {
      const current = (scheduleRef.current.days[dayKey] || []).find((b) => b.id === blockId);
      const currentStatus = current ? getBlockStatus(current) : 'pending';
      setBlockStatus(dayKey, blockId, currentStatus === 'done' ? 'pending' : 'done');
    },
    [setBlockStatus]
  );

  const addBlock = useCallback(
    (
      dayKey: DayKey,
      input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
    ) => {
      const id = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const block = sanitizeScheduleBlock({ ...input, id, done: false, status: 'pending' }, id);
      const targetDateIso = getDateIsoForCurrentWeekDay(dayKey, getTodayISO());
      commit((prev) => {
        const updatedDay = sortScheduleBlocks([...(prev.days[dayKey] || []), block]).slice(0, 24);
        const existingHist = prev.dailyHistory?.[targetDateIso];
        const nextHistory = existingHist
          ? trimDailyHistory(
              {
                ...prev.dailyHistory,
                [targetDateIso]: buildDayHistoryEntry(targetDateIso, updatedDay),
              },
              90
            )
          : prev.dailyHistory || {};
        return {
          ...prev,
          days: {
            ...prev.days,
            [dayKey]: updatedDay,
          },
          dailyHistory: nextHistory,
        };
      });
    },
    [commit]
  );

  const updateBlock = useCallback(
    (
      dayKey: DayKey,
      blockId: string,
      input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
    ) => {
      commit((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [dayKey]: sortScheduleBlocks(
            (prev.days[dayKey] || []).map((b) =>
              b.id === blockId
                ? sanitizeScheduleBlock({ ...b, ...input, id: blockId }, blockId)
                : b
            )
          ),
        },
      }));
    },
    [commit]
  );

  const deleteBlock = useCallback(
    (dayKey: DayKey, blockId: string) => {
      const targetDateIso = getDateIsoForCurrentWeekDay(dayKey, getTodayISO());
      commit((prev) => {
        const updatedDay = (prev.days[dayKey] || []).filter((b) => b.id !== blockId);
        const existingHist = prev.dailyHistory?.[targetDateIso];
        const nextHistory = existingHist
          ? trimDailyHistory(
              {
                ...prev.dailyHistory,
                [targetDateIso]: buildDayHistoryEntry(targetDateIso, updatedDay),
              },
              90
            )
          : prev.dailyHistory || {};
        return {
          ...prev,
          days: {
            ...prev.days,
            [dayKey]: updatedDay,
          },
          dailyHistory: nextHistory,
        };
      });
    },
    [commit]
  );

  const resetDayToAuto = useCallback(
    (dayKey: DayKey) => {
      const autoBlocks = buildDefaultDaySchedule(dayKey, { strengthPlans, runPlans });
      commit((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [dayKey]: autoBlocks,
        },
      }));
    },
    [commit, strengthPlans, runPlans]
  );

  const applyAiWeeklySchedule = useCallback(
    (days: Record<DayKey, ScheduleBlock[]>, aiSummary: string) => {
      commit((prev) => ({
        days,
        aiSummary: aiSummary.slice(0, 1450),
        dailyHistory: prev.dailyHistory || {},
      }));
    },
    [commit]
  );

  const applyAiDaySchedule = useCallback(
    (dayKey: DayKey, blocks: ScheduleBlock[], aiSummary: string) => {
      const targetDateIso = getDateIsoForCurrentWeekDay(dayKey, getTodayISO());
      const cleaned = sortScheduleBlocks(
        blocks.slice(0, 24).map((b, i) => sanitizeScheduleBlock(b, `${dayKey}_ai_${i + 1}`))
      );
      commit((prev) => {
        const existingHist = prev.dailyHistory?.[targetDateIso];
        const nextHistory = existingHist
          ? trimDailyHistory(
              {
                ...prev.dailyHistory,
                [targetDateIso]: buildDayHistoryEntry(targetDateIso, cleaned),
              },
              90
            )
          : prev.dailyHistory || {};
        return {
          days: {
            ...prev.days,
            [dayKey]: cleaned,
          },
          aiSummary: aiSummary.slice(0, 1450),
          dailyHistory: nextHistory,
        };
      });
    },
    [commit]
  );

  const reorderBlocks = useCallback(
    (dayKey: DayKey, fromIndex: number, toIndex: number, blockCount = 1) => {
      if (fromIndex === toIndex) return;
      commit((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [dayKey]: reorderScheduleBlocks(prev.days[dayKey] || [], fromIndex, toIndex, blockCount),
        },
      }));
    },
    [commit]
  );

  /**
   * Bidirectional server-first sync for weeklySchedule:
   * - Fetches fresh data directly from Cloud Firestore server (`getDocFromServer`), bypassing
   *   stale Safari/Tablet IndexedDB cache.
   * - Never overwrites newer remote changes from another device unless THIS device has unsaved
   *   offline edits (`dirtyLocal === true`) that are strictly newer.
   */
  const syncScheduleWithCloud = useCallback(async (): Promise<{
    ok: boolean;
    errorMessage?: string;
  }> => {
    if (!user) return { ok: false, errorMessage: 'Sin sesión de Google activa.' };
    if (isFirestoreQuotaPaused()) {
      return {
        ok: false,
        errorMessage:
          'Cuota diaria gratuita de Firebase Firestore alcanzada. Tu horario sigue guardado en este dispositivo.',
      };
    }
    const path = `users/${user.uid}/weeklySchedule/current`;
    try {
      const snap = await getDoc(doc(db, `users/${user.uid}/weeklySchedule`, 'current'));
      if (!snap.exists()) {
        const pushed = await persistToCloud(scheduleRef.current);
        return pushed ? { ok: true } : { ok: false, errorMessage: 'No se pudo subir el horario.' };
      }
      const d = snap.data() as Partial<WeeklyScheduleData> & { updatedAt?: unknown };
      const cloudUpdatedAtMs = extractFirestoreMillis(d.updatedAt);
      const base = buildDefaultWeeklySchedule({ strengthPlans, runPlans });
      const merged = mergeCloudScheduleWithLocal({
        localSchedule: scheduleRef.current,
        localMeta: metaRef.current,
        cloudData: d,
        cloudUpdatedAtMs,
        defaultSchedule: base,
      });
      if (merged.shouldPushLocalToCloud) {
        const pushed = await persistToCloud(scheduleRef.current);
        return pushed ? { ok: true } : { ok: false, errorMessage: 'No se pudo guardar el horario en Firestore.' };
      }
      if (merged.acceptedCloud) {
        scheduleRef.current = merged.schedule;
        setSchedule(merged.schedule);
        metaRef.current = markScheduleSyncedInMeta(
          metaRef.current,
          cloudUpdatedAtMs || Date.now()
        );
        saveScheduleMeta(metaRef.current);
      }
      return { ok: true };
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.GET, path);
      return { ok: false, errorMessage: alert.message };
    }
  }, [user, persistToCloud, strengthPlans, runPlans]);

  const flushScheduleSync = useCallback(async (): Promise<boolean> => {
    const res = await syncScheduleWithCloud();
    return res.ok;
  }, [syncScheduleWithCloud]);

  return {
    schedule,
    structureEditVersion,
    setBlockStatus,
    toggleBlockDone,
    addBlock,
    updateBlock,
    deleteBlock,
    reorderBlocks,
    resetDayToAuto,
    applyAiWeeklySchedule,
    applyAiDaySchedule,
    flushScheduleSync,
    syncScheduleWithCloud,
  };
}
