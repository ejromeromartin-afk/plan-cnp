import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
const LEGACY_SCHEDULE_KEY = 'plan_cnp_weekly_schedule_v1';

function loadLocalSchedule(fallback: WeeklyScheduleData): WeeklyScheduleData {
  try {
    const raw = window.localStorage.getItem(LOCAL_SCHEDULE_KEY);
    if (!raw) {
      // Preserve adherence history from v1 while upgrading blocks to the new 1h/30m default layout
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
    const days = { ...fallback.days };
    if (parsed.days && typeof parsed.days === 'object') {
      for (const dk of ORDERED_DAY_KEYS) {
        const list = parsed.days[dk];
        if (Array.isArray(list) && list.length > 0) {
          days[dk] = sortScheduleBlocks(
            list.slice(0, 24).map((b, i) => sanitizeScheduleBlock(b, `${dk}_${i + 1}`))
          );
        }
      }
    }
    return {
      days,
      aiSummary: typeof parsed.aiSummary === 'string' ? parsed.aiSummary.slice(0, 1450) : '',
      dailyHistory: sanitizeDailyHistory(parsed.dailyHistory),
    };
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
  const [schedule, setSchedule] = useState<WeeklyScheduleData>(() =>
    loadLocalSchedule(buildDefaultWeeklySchedule({ strengthPlans, runPlans }))
  );

  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  // Persist locally
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_SCHEDULE_KEY, JSON.stringify(schedule));
    } catch {
      // Ignore quota issues
    }
  }, [schedule]);

  const persistToCloud = useCallback(
    async (next: WeeklyScheduleData) => {
      if (!user) return;
      const path = `users/${user.uid}/weeklySchedule/current`;
      try {
        const cleanDays: Record<string, ScheduleBlock[]> = {};
        for (const dk of ORDERED_DAY_KEYS) {
          cleanDays[dk] = (next.days[dk] || []).slice(0, 24).map((b, i) =>
            sanitizeScheduleBlock(b, `${dk}_${i + 1}`)
          );
        }
        const cleanHistory = sanitizeDailyHistory(next.dailyHistory);
        await setDoc(doc(db, `users/${user.uid}/weeklySchedule`, 'current'), {
          userId: user.uid,
          days: cleanDays,
          aiSummary: (next.aiSummary || '').slice(0, 1450),
          dailyHistory: cleanHistory,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [user]
  );

  // Real-time cloud listener
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/weeklySchedule/current`;
    const unsub = onSnapshot(
      doc(db, `users/${user.uid}/weeklySchedule`, 'current'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Partial<WeeklyScheduleData>;
        const base = buildDefaultWeeklySchedule({ strengthPlans, runPlans });
        const nextDays = { ...base.days };
        if (d.days && typeof d.days === 'object') {
          for (const dk of ORDERED_DAY_KEYS) {
            const arr = d.days[dk];
            if (Array.isArray(arr) && arr.length > 0) {
              nextDays[dk] = sortScheduleBlocks(
                arr.slice(0, 24).map((b, i) => sanitizeScheduleBlock(b, `${dk}_${i + 1}`))
              );
            }
          }
        }
        setSchedule({
          days: nextDays,
          aiSummary: typeof d.aiSummary === 'string' ? d.aiSummary.slice(0, 1450) : '',
          dailyHistory: sanitizeDailyHistory(d.dailyHistory),
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return () => unsub();
  }, [authReady, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback(
    (updater: (prev: WeeklyScheduleData) => WeeklyScheduleData) => {
      const next = updater(scheduleRef.current);
      scheduleRef.current = next;
      setSchedule(next);
      void persistToCloud(next);
    },
    [persistToCloud]
  );

  const setBlockStatus = useCallback(
    (dayKey: DayKey, blockId: string, nextStatus: ScheduleBlockStatus) => {
      const targetDateIso = getDateIsoForCurrentWeekDay(dayKey, getTodayISO());
      commit((prev) => {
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
      });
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

  const reorderBlocks = useCallback(
    (dayKey: DayKey, fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      commit((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [dayKey]: reorderScheduleBlocks(prev.days[dayKey] || [], fromIndex, toIndex),
        },
      }));
    },
    [commit]
  );

  const flushScheduleSync = useCallback(() => {
    void persistToCloud(scheduleRef.current);
  }, [persistToCloud]);

  return {
    schedule,
    setBlockStatus,
    toggleBlockDone,
    addBlock,
    updateBlock,
    deleteBlock,
    reorderBlocks,
    resetDayToAuto,
    applyAiWeeklySchedule,
    flushScheduleSync,
  };
}
