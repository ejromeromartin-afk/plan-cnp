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

function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = (hhmm || '00:00').split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

function getCurrentLocalHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function blockDurationMinutes(blk: Pick<ScheduleBlock, 'start' | 'end'>): number {
  const s = timeToMinutes(blk.start);
  const e = timeToMinutes(blk.end);
  return Math.max(15, e > s ? e - s : 45);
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

export interface ScheduleCategoryAdherence {
  done: number;
  missed: number;
  pending: number;
  total: number;
  evaluated: number;
  pct: number;
  doneMinutes: number;
  plannedMinutes: number;
}

export interface SchedulePeriodMetric {
  done: number;
  missed: number;
  pending: number;
  total: number;
  /** Primary rigorous percentage (evaluated compliance: done / evaluated or done / elapsed). */
  pct: number;
  /** Plan coverage across all scheduled blocks (done / total). */
  planCoveragePct: number;
  /** Number of evaluated blocks (done + missed, or elapsed blocks for today). */
  evaluated: number;
  activeDays: number;
  windowDays: number;
  hasData: boolean;
  /** Executed vs planned hours (precise for today; estimated from history for 7d/30d). */
  completedHours: number;
  plannedHours: number;
}

export interface ScheduleDailyDetail {
  nowHHMM: string;
  elapsedTotal: number;
  elapsedDone: number;
  elapsedMissed: number;
  elapsedPending: number;
  elapsedPct: number;
  futurePending: number;
  fullDayPct: number;
  byCategory: {
    entreno: ScheduleCategoryAdherence;
    estudio: ScheduleCategoryAdherence;
    comida: ScheduleCategoryAdherence;
  };
}

export interface ScheduleDayPoint {
  date: string;
  shortLabel: string;
  done: number;
  missed: number;
  total: number;
  evaluated: number;
  pct: number;
  hasData: boolean;
}

export interface ScheduleAdherenceMetrics {
  daily: SchedulePeriodMetric;
  dailyDetail: ScheduleDailyDetail;
  weekly: SchedulePeriodMetric;
  monthly: SchedulePeriodMetric;
  last7Days: ScheduleDayPoint[];
  last30Days: ScheduleDayPoint[];
  streakDays: number;
}

function emptyCategory(): ScheduleCategoryAdherence {
  return {
    done: 0,
    missed: 0,
    pending: 0,
    total: 0,
    evaluated: 0,
    pct: 0,
    doneMinutes: 0,
    plannedMinutes: 0,
  };
}

export function computeScheduleMetrics(
  schedule: WeeklyScheduleData,
  todayIso: string,
  todayDayKey: DayKey,
  nowHHMM?: string
): ScheduleAdherenceMetrics {
  const effectiveNowHHMM = nowHHMM || getCurrentLocalHHMM();
  const nowMinutes = timeToMinutes(effectiveNowHHMM);

  const todayBlocks = schedule.days[todayDayKey] || [];
  const liveTodayEntry = buildDayHistoryEntry(todayIso, todayBlocks);

  const mergedHistory: Record<string, DailyScheduleHistoryEntry> = {
    ...(schedule.dailyHistory || {}),
    [todayIso]: liveTodayEntry,
  };

  // --- Rigorous Daily Analysis (time-of-day aware + hours + 3 pillars) ---
  let dailyPlannedMin = 0;
  let dailyDoneMin = 0;
  let elapsedTotal = 0;
  let elapsedDone = 0;
  let elapsedMissed = 0;
  let elapsedPending = 0;
  let futurePending = 0;

  const byCategory = {
    entreno: emptyCategory(),
    estudio: emptyCategory(),
    comida: emptyCategory(),
  };

  for (const blk of todayBlocks) {
    const st = getBlockStatus(blk);
    const durMin = blockDurationMinutes(blk);
    const endMin = timeToMinutes(blk.end);
    const isElapsed = endMin <= nowMinutes || st === 'done' || st === 'missed';

    dailyPlannedMin += durMin;
    if (st === 'done') dailyDoneMin += durMin;

    if (isElapsed) {
      elapsedTotal += 1;
      if (st === 'done') elapsedDone += 1;
      else if (st === 'missed') elapsedMissed += 1;
      else elapsedPending += 1;
    } else {
      futurePending += 1;
    }

    if (blk.category === 'entreno' || blk.category === 'estudio' || blk.category === 'comida') {
      const cat = byCategory[blk.category];
      cat.total += 1;
      cat.plannedMinutes += durMin;
      if (st === 'done') {
        cat.done += 1;
        cat.doneMinutes += durMin;
      } else if (st === 'missed') {
        cat.missed += 1;
      } else {
        cat.pending += 1;
      }
      if (isElapsed) cat.evaluated += 1;
    }
  }

  for (const key of ['entreno', 'estudio', 'comida'] as const) {
    const cat = byCategory[key];
    const denom = cat.evaluated > 0 ? cat.evaluated : cat.total;
    cat.pct = denom > 0 ? Math.round((cat.done / denom) * 100) : 0;
  }

  const dailyTotal = liveTodayEntry.total;
  const dailyDone = liveTodayEntry.done;
  const dailyMissed = liveTodayEntry.missed;
  const dailyPending = Math.max(0, dailyTotal - dailyDone - dailyMissed);
  const dailyEvaluated = dailyDone + dailyMissed;
  const fullDayPct = dailyTotal > 0 ? Math.round((dailyDone / dailyTotal) * 100) : 0;
  // Rigorous daily %: if blocks have already elapsed up to nowHHMM, evaluate against elapsed blocks
  // so future evening blocks don't unfairly drag down your morning/midday score.
  const elapsedPct =
    elapsedTotal > 0
      ? Math.round((elapsedDone / elapsedTotal) * 100)
      : dailyEvaluated > 0
      ? Math.round((dailyDone / dailyEvaluated) * 100)
      : 0;

  const avgPlannedHoursPerDay =
    dailyPlannedMin > 0 ? dailyPlannedMin / 60 : 8;

  // --- Rigorous Window Analysis (7d & 30d) ---
  const buildWindow = (
    daysCount: number
  ): {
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
      const evaluated = done + missed;
      const hasData = evaluated > 0;

      if (hasData) {
        activeDays += 1;
        sumDone += done;
        sumMissed += missed;
        sumTotal += Math.max(total, evaluated);
      }

      const denom = Math.max(total, evaluated);
      // Rigorous daily point %: for past days with records, done / total (all scheduled blocks mattered that day);
      // for today (offset === 0), use elapsedPct so unfinished evening blocks aren't penalized prematurely.
      const pct =
        offset === 0
          ? elapsedPct
          : denom > 0
          ? Math.round((done / denom) * 100)
          : 0;

      points.push({
        date,
        shortLabel,
        done,
        missed,
        total: denom,
        evaluated,
        pct,
        hasData,
      });
    }

    const pending = Math.max(0, sumTotal - sumDone - sumMissed);
    const sumEvaluated = sumDone + sumMissed;
    // Rigorous rate: among blocks explicitly resolved (done + missed), what % were actually completed?
    const evaluatedPct =
      sumEvaluated > 0 ? Math.round((sumDone / sumEvaluated) * 100) : 0;
    const planCoveragePct =
      sumTotal > 0 ? Math.round((sumDone / sumTotal) * 100) : 0;

    const plannedHours = Number((activeDays * avgPlannedHoursPerDay).toFixed(1));
    const completedHours =
      sumTotal > 0
        ? Number(((sumDone / sumTotal) * plannedHours).toFixed(1))
        : 0;

    return {
      metric: {
        done: sumDone,
        missed: sumMissed,
        pending,
        total: sumTotal,
        pct: evaluatedPct,
        planCoveragePct,
        evaluated: sumEvaluated,
        activeDays,
        windowDays: daysCount,
        hasData: activeDays > 0,
        completedHours,
        plannedHours,
      },
      points,
    };
  };

  const weekRes = buildWindow(7);
  const monthRes = buildWindow(30);

  // Rigorous adherence streak: consecutive days with >= 75% compliance on evaluated blocks (and >= 2 done blocks)
  let streakDays = 0;
  for (let offset = 0; offset < 90; offset += 1) {
    const date = addDaysIso(todayIso, -offset);
    const entry = mergedHistory[date];
    const done = entry?.done || 0;
    const missed = entry?.missed || 0;
    const evaluated = done + missed;
    const total = Math.max(entry?.total || 0, evaluated);

    if (offset === 0 && evaluated === 0) {
      // Today hasn't been logged yet; keep counting from yesterday
      continue;
    }

    const dayScorePct =
      offset === 0
        ? elapsedTotal > 0
          ? (elapsedDone / elapsedTotal) * 100
          : 0
        : total > 0
        ? (done / total) * 100
        : 0;

    if (done >= 1 && dayScorePct >= 75) {
      streakDays += 1;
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
      pct: elapsedPct,
      planCoveragePct: fullDayPct,
      evaluated: elapsedTotal,
      activeDays: dailyEvaluated > 0 ? 1 : 0,
      windowDays: 1,
      hasData: dailyEvaluated > 0,
      completedHours: Number((dailyDoneMin / 60).toFixed(1)),
      plannedHours: Number((dailyPlannedMin / 60).toFixed(1)),
    },
    dailyDetail: {
      nowHHMM: effectiveNowHHMM,
      elapsedTotal,
      elapsedDone,
      elapsedMissed,
      elapsedPending,
      elapsedPct,
      futurePending,
      fullDayPct,
      byCategory,
    },
    weekly: weekRes.metric,
    monthly: monthRes.metric,
    last7Days: weekRes.points,
    last30Days: monthRes.points,
    streakDays,
  };
}
