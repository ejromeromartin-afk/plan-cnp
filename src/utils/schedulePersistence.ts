import type { ScheduleBlock, WeeklyScheduleData } from '../types/schedule';
import type { DayKey } from '../types/training';
import {
  ORDERED_DAY_KEYS,
  sanitizeDailyHistory,
  sanitizeScheduleBlock,
  sortScheduleBlocks,
} from './scheduleUtils';

export interface SchedulePersistenceMeta {
  localUpdatedAtMs: number;
  editedDays: DayKey[];
  /** True only while local edits have not yet been confirmed written to Firestore. */
  dirtyLocal: boolean;
}

export function createEmptyScheduleMeta(): SchedulePersistenceMeta {
  return {
    localUpdatedAtMs: 0,
    editedDays: [],
    dirtyLocal: false,
  };
}

export function sanitizeScheduleMeta(raw: unknown): SchedulePersistenceMeta {
  if (!raw || typeof raw !== 'object') return createEmptyScheduleMeta();
  const obj = raw as Partial<SchedulePersistenceMeta>;
  const localUpdatedAtMs =
    typeof obj.localUpdatedAtMs === 'number' && Number.isFinite(obj.localUpdatedAtMs) && obj.localUpdatedAtMs > 0
      ? Math.round(obj.localUpdatedAtMs)
      : 0;
  const editedDays = Array.isArray(obj.editedDays)
    ? Array.from(
        new Set(
          obj.editedDays.filter((dk): dk is DayKey =>
            ORDERED_DAY_KEYS.includes(dk as DayKey)
          )
        )
      )
    : [];
  // Backward compatibility: older stored metadata without dirtyLocal defaults to false
  // so fresh remote Firestore data from another device is never blocked by stale local metadata.
  const dirtyLocal = typeof obj.dirtyLocal === 'boolean' ? obj.dirtyLocal : false;
  return { localUpdatedAtMs, editedDays, dirtyLocal };
}

export function markDayEditedInMeta(
  meta: SchedulePersistenceMeta,
  dayKey: DayKey | 'all',
  nowMs: number = Date.now()
): SchedulePersistenceMeta {
  const nextDays =
    dayKey === 'all'
      ? [...ORDERED_DAY_KEYS]
      : Array.from(new Set([...meta.editedDays, dayKey]));
  return {
    localUpdatedAtMs: Math.max(nowMs, meta.localUpdatedAtMs + 1),
    editedDays: nextDays,
    dirtyLocal: true,
  };
}

export function markScheduleSyncedInMeta(
  meta: SchedulePersistenceMeta,
  cloudUpdatedAtMs: number = Date.now()
): SchedulePersistenceMeta {
  return {
    ...meta,
    localUpdatedAtMs: Math.max(meta.localUpdatedAtMs, cloudUpdatedAtMs),
    dirtyLocal: false,
  };
}

export function hydrateScheduleFromParsed(
  parsed: Partial<WeeklyScheduleData> | null | undefined,
  fallback: WeeklyScheduleData,
  editedDays: DayKey[] = []
): WeeklyScheduleData {
  if (!parsed || typeof parsed !== 'object') return fallback;
  const days = { ...fallback.days };
  if (parsed.days && typeof parsed.days === 'object') {
    for (const dk of ORDERED_DAY_KEYS) {
      const list = parsed.days[dk];
      if (Array.isArray(list) && (list.length > 0 || editedDays.includes(dk))) {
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
}

/**
 * Safely merges a remote Firestore schedule snapshot into the current local schedule.
 * - If this device has NO unsaved local changes (`!localMeta.dirtyLocal`), ALWAYS accept
 *   the authoritative remote Firestore document so edits from iPhone <-> Tablet propagate
 *   immediately even if device clocks differ.
 * - If this device DOES have unsaved offline edits (`localMeta.dirtyLocal === true`) and
 *   its timestamp is newer than cloud, keep local and push it to Firestore.
 */
export function mergeCloudScheduleWithLocal(params: {
  localSchedule: WeeklyScheduleData;
  localMeta: SchedulePersistenceMeta;
  cloudData: Partial<WeeklyScheduleData> & { updatedAt?: unknown };
  cloudUpdatedAtMs: number;
  defaultSchedule: WeeklyScheduleData;
}): {
  schedule: WeeklyScheduleData;
  acceptedCloud: boolean;
  shouldPushLocalToCloud: boolean;
} {
  const { localSchedule, localMeta, cloudData, cloudUpdatedAtMs, defaultSchedule } = params;

  // Only block cloud acceptance when THIS device has unsaved offline edits (`dirtyLocal === true`)
  // that are strictly newer than the remote Firestore document.
  if (
    localMeta.dirtyLocal &&
    localMeta.localUpdatedAtMs > 0 &&
    cloudUpdatedAtMs > 0 &&
    localMeta.localUpdatedAtMs > cloudUpdatedAtMs
  ) {
    return {
      schedule: localSchedule,
      acceptedCloud: false,
      shouldPushLocalToCloud: true,
    };
  }

  // If cloud timestamp is unavailable (pending serverTimestamp) and we have unsaved local edits, keep local.
  if (localMeta.dirtyLocal && localMeta.localUpdatedAtMs > 0 && cloudUpdatedAtMs === 0) {
    return {
      schedule: localSchedule,
      acceptedCloud: false,
      shouldPushLocalToCloud: false,
    };
  }

  const nextDays = { ...defaultSchedule.days } as Record<DayKey, ScheduleBlock[]>;
  if (cloudData.days && typeof cloudData.days === 'object') {
    for (const dk of ORDERED_DAY_KEYS) {
      const arr = cloudData.days[dk];
      if (Array.isArray(arr)) {
        nextDays[dk] = sortScheduleBlocks(
          arr.slice(0, 24).map((b, i) => sanitizeScheduleBlock(b, `${dk}_${i + 1}`))
        );
      } else if (localMeta.editedDays.includes(dk)) {
        nextDays[dk] = localSchedule.days[dk] || [];
      }
    }
  } else {
    for (const dk of ORDERED_DAY_KEYS) {
      nextDays[dk] = localSchedule.days[dk] || defaultSchedule.days[dk];
    }
  }

  const mergedHistory = {
    ...sanitizeDailyHistory(localSchedule.dailyHistory),
    ...sanitizeDailyHistory(cloudData.dailyHistory),
  };

  return {
    schedule: {
      days: nextDays,
      aiSummary:
        typeof cloudData.aiSummary === 'string'
          ? cloudData.aiSummary.slice(0, 1450)
          : localSchedule.aiSummary,
      dailyHistory: sanitizeDailyHistory(mergedHistory),
    },
    acceptedCloud: true,
    shouldPushLocalToCloud: false,
  };
}
