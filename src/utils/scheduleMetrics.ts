import type {
  DailyScheduleHistoryEntry,
  ScheduleBlock,
  ScheduleBlockStatus,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey } from '../types/training';

const DAY_INDEX_MON0: Record<DayKey, number> = {
  lunes: 0,
  martes: 1,
  miercoles: 2,
  jueves: 3,
  viernes: 4,
  sabado: 5,
  domingo: 6,
};

const SHORT_ES_BY_JS_DAY = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export function getBlockStatus(block: Pick<ScheduleBlock, 'done' | 'status'>): ScheduleBlockStatus {
  if (block.status === 'done' || block.status === 'missed' || block.status === 'pending') {
    return block.status;
  }
  return block.done ? 'done' : 'pending';
}

function parseIsoUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
}

function formatUtcIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(dateIso: string, deltaDays: number): string {
  const dt = parseIsoUtc(dateIso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatUtcIso(dt);
}

/**
 * Resolves a DayKey (lunes..domingo) to its YYYY-MM-DD date within the
 * current Monday-Sunday week containing referenceDateIso.
 */
export function getDateIsoForCurrentWeekDay(dayKey: DayKey, referenceDateIso: string): string {
  const dt = parseIsoUtc(referenceDateIso);
  const jsDay = dt.getUTCDay(); // 0=Sun..6=Sat
  const refMon0 = jsDay === 0 ? 6 : jsDay - 1;
  const targetMon0 = DAY_INDEX_MON0[dayKey] ?? refMon0;
  return addDaysIso(referenceDateIso, targetMon0 - refMon0);
}

export function buildDayHistoryEntry(
  dateIso: string,
  blocks: ScheduleBlock[]
): DailyScheduleHistoryEntry {
  const blockMap: Record<string, 'done' | 'missed'> = {};
  let done = 0;
  let missed = 0;

  for (const blk of blocks) {
    const st = getBlockStatus(blk);
    if (st === 'done') {
      done += 1;
      blockMap[blk.id] = 'done';
    } else if (st === 'missed') {
      missed += 1;
      blockMap[blk.id] = 'missed';
    }
  }

  return {
    date: dateIso,
    total: blocks.length,
    done,
    missed,
    blocks: blockMap,
  };
}

export function trimDailyHistory(
  history: Record<string, DailyScheduleHistoryEntry>,
  maxEntries = 90
): Record<string, DailyScheduleHistoryEntry> {
  const keys = Object.keys(history)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-maxEntries);
  const out: Record<string, DailyScheduleHistoryEntry> = {};
  for (const k of keys) {
    out[k] = history[k];
  }
  return out;
}

export interface SchedulePeriodMetric {
  done: number;
  missed: number;
  pending: number;
  total: number;
  pct: number;
  activeDays: number;
}

export interface ScheduleDayPoint {
  date: string;
  shortLabel: string;
  done: number;
  missed: number;
  total: number;
  pct: number;
}

export interface ScheduleAdherenceMetrics {
  daily: SchedulePeriodMetric;
  weekly: SchedulePeriodMetric;
  monthly: SchedulePeriodMetric;
  last7Days: ScheduleDayPoint[];
  last30Days: ScheduleDayPoint[];
  streakDays: number;
}

export function computeScheduleMetrics(
  schedule: WeeklyScheduleData,
  todayIso: string,
  todayDayKey: DayKey
): ScheduleAdherenceMetrics {
  const todayBlocks = schedule.days[todayDayKey] || [];
  const liveTodayEntry = buildDayHistoryEntry(todayIso, todayBlocks);

  const mergedHistory: Record<string, DailyScheduleHistoryEntry> = {
    ...(schedule.dailyHistory || {}),
    [todayIso]: liveTodayEntry,
  };

  const dailyTotal = liveTodayEntry.total;
  const dailyDone = liveTodayEntry.done;
  const dailyMissed = liveTodayEntry.missed;
  const dailyPending = Math.max(0, dailyTotal - dailyDone - dailyMissed);
  const dailyPct = dailyTotal > 0 ? Math.round((dailyDone / dailyTotal) * 100) : 0;

  const buildWindow = (daysCount: number): {
    metric: SchedulePeriodMetric;
    points: ScheduleDayPoint[];
  } => {
    const points: ScheduleDayPoint[] = [];
    let sumDone = 0;
    let sumMissed = 0;
    let sumTotal = 0;
    let activeDays = 0;

    for (let offset = daysCount - 1; offset >= 0; offset -= 1) {
      const date = addDaysIso(todayIso, -offset);
      const entry = mergedHistory[date];
      const dt = parseIsoUtc(date);
      const shortLabel = SHORT_ES_BY_JS_DAY[dt.getUTCDay()] || date.slice(8);

      const done = entry?.done || 0;
      const missed = entry?.missed || 0;
      const total = entry?.total || 0;
      const hasActivity = done > 0 || missed > 0;
      if (hasActivity) {
        activeDays += 1;
        sumDone += done;
        sumMissed += missed;
        sumTotal += Math.max(total, done + missed);
      }

      const denom = Math.max(total, done + missed);
      const pct = denom > 0 ? Math.round((done / denom) * 100) : 0;
      points.push({ date, shortLabel, done, missed, total: denom, pct });
    }

    const pending = Math.max(0, sumTotal - sumDone - sumMissed);
    const pct = sumTotal > 0 ? Math.round((sumDone / sumTotal) * 100) : 0;

    return {
      metric: {
        done: sumDone,
        missed: sumMissed,
        pending,
        total: sumTotal,
        pct,
        activeDays,
      },
      points,
    };
  };

  const weekRes = buildWindow(7);
  const monthRes = buildWindow(30);

  // Compute current adherence streak (>= 50% completed days)
  let streakDays = 0;
  for (let offset = 0; offset < 90; offset += 1) {
    const date = addDaysIso(todayIso, -offset);
    const entry = mergedHistory[date];
    const done = entry?.done || 0;
    const total = Math.max(entry?.total || 0, done + (entry?.missed || 0));
    const pct = total > 0 ? (done / total) * 100 : 0;

    if (done > 0 && pct >= 50) {
      streakDays += 1;
    } else if (offset === 0 && done === 0 && (entry?.missed || 0) === 0) {
      // Today hasn't started yet; allow streak from yesterday
      continue;
    } else {
      break;
    }
  }

  return {
    daily: {
      done: dailyDone,
      missed: dailyMissed,
      pending: dailyPending,
      total: dailyTotal,
      pct: dailyPct,
      activeDays: dailyDone > 0 || dailyMissed > 0 ? 1 : 0,
    },
    weekly: weekRes.metric,
    monthly: monthRes.metric,
    last7Days: weekRes.points,
    last30Days: monthRes.points,
    streakDays,
  };
}
