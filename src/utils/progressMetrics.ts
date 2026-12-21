import type { AthleteProfile, BodyWeightEntry, WorkoutLog } from '../types/training';
import { getTodayISO, project1000mSeconds } from './trainingMath';

export const NUTRITION_DISABLED_STORAGE_KEY = 'plan_cnp_nutrition_disabled_v1';

export function loadNutritionDisabled(): boolean {
  try {
    return window.localStorage.getItem(NUTRITION_DISABLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveNutritionDisabled(disabled: boolean): void {
  try {
    window.localStorage.setItem(NUTRITION_DISABLED_STORAGE_KEY, disabled ? '1' : '0');
  } catch {
    // Ignore storage quota issues
  }
}

export type RunEffortTier = 'direct_1000m' | 'high_effort' | 'easy_run';

export type ProjectionConfidence = 'direct' | 'high_effort' | 'easy_run_conservative' | 'none';

export interface RunProjectionPoint {
  id: string;
  date: string;
  title: string;
  distanceKm: number;
  avgPaceSecPerKm: number;
  effortRpe: number;
  projected1000mSec: number;
  tier: RunEffortTier;
}

export interface WeeklyTrainingLoadBucket {
  key: string;
  label: string;
  runKm: number;
  strengthCount: number;
  recoveryCount: number;
  totalMin: number;
  avgRpe: number;
}

export interface RunningProgressSummary {
  projected1000mSec: number | null;
  confidence: ProjectionConfidence;
  sourceRun: RunProjectionPoint | null;
  latestRun: RunProjectionPoint | null;
  ignoredOutliersCount: number;
  bestPaceSecPerKm: number;
  totalKm: number;
  runCount: number;
  strengthCount: number;
  totalPullupsLogged: number;
  runTrend: RunProjectionPoint[];
  weeklyLoad: WeeklyTrainingLoadBucket[];
  recentCount: number;
  shoulderOk: number;
  lumbarOk: number;
  avgRpeRecent: number;
}

const HIGH_EFFORT_TITLE_RE =
  /\b(test|1000|1\.000|1k|series|pista|interval|fartlek|intensa|tempo|umbral|competi|carrera|simulacro|ritmo)\b/i;

/**
 * Valid realistic running pace window (2'30"/km to 10'00"/km).
 * Rejects GPS glitches or misread screenshot paces (e.g. 1'10"/km -> bogus 2:30 projection).
 */
export const MIN_VALID_RUN_PACE_SEC = 150;
export const MAX_VALID_RUN_PACE_SEC = 600;

export function classifyRunEffortTier(log: Pick<WorkoutLog, 'distanceKm' | 'effortRpe' | 'title'>): RunEffortTier {
  if (log.distanceKm >= 0.95 && log.distanceKm <= 1.05) {
    return 'direct_1000m';
  }
  if (
    log.distanceKm <= 3.5 ||
    (log.effortRpe || 0) >= 8 ||
    HIGH_EFFORT_TITLE_RE.test(log.title || '')
  ) {
    return 'high_effort';
  }
  return 'easy_run';
}

export function isValidQualifyingRun(log: WorkoutLog): boolean {
  if (log.modality !== 'run') return false;
  if (!Number.isFinite(log.distanceKm) || log.distanceKm < 0.8) return false;
  if (
    !Number.isFinite(log.avgPaceSecPerKm) ||
    log.avgPaceSecPerKm < MIN_VALID_RUN_PACE_SEC ||
    log.avgPaceSecPerKm > MAX_VALID_RUN_PACE_SEC
  ) {
    return false;
  }
  return true;
}

/**
 * Computes consistent 1.000m projection, source run transparency, run trend, 6-week load,
 * and joint health summary from WorkoutLog[].
 *
 * Why this prevents the "3:00 last week -> 4:46 today" confusion:
 * 1. Filters out corrupt/outlier paces (< 2'30"/km or > 10'00"/km).
 * 2. Distinguishes direct 1.000m tests & hard efforts from slow aerobic recovery jogs.
 * 3. Always reports WHICH exact run produced the projection so the athlete understands the number.
 */
export function computeRunningProgressSummary(
  logs: WorkoutLog[],
  todayIso: string = getTodayISO()
): RunningProgressSummary {
  const allRunLogs = logs.filter((l) => l.modality === 'run');
  const strengthLogs = logs.filter((l) => l.modality === 'strength');

  let ignoredOutliersCount = 0;
  let totalKm = 0;
  let bestPaceSecPerKm = Infinity;
  const qualifyingPoints: RunProjectionPoint[] = [];

  for (const log of allRunLogs) {
    if (Number.isFinite(log.distanceKm) && log.distanceKm > 0) {
      totalKm += log.distanceKm;
    }
    if (log.distanceKm >= 0.8 && log.avgPaceSecPerKm > 0 && !isValidQualifyingRun(log)) {
      ignoredOutliersCount += 1;
      continue;
    }
    if (!isValidQualifyingRun(log)) continue;

    if (log.avgPaceSecPerKm < bestPaceSecPerKm) {
      bestPaceSecPerKm = log.avgPaceSecPerKm;
    }
    const durSec = log.avgPaceSecPerKm * log.distanceKm;
    const projected = project1000mSeconds(log.distanceKm, durSec);
    if (projected === null) continue;

    qualifyingPoints.push({
      id: log.id,
      date: log.date,
      title: log.title,
      distanceKm: log.distanceKm,
      avgPaceSecPerKm: log.avgPaceSecPerKm,
      effortRpe: log.effortRpe || 7,
      projected1000mSec: projected,
      tier: classifyRunEffortTier(log),
    });
  }

  // Sort newest first for source selection, then chronological for chart
  const newestFirst = [...qualifyingPoints].sort((a, b) => b.date.localeCompare(a.date));
  const latestRun = newestFirst[0] ?? null;

  // Prefer direct 1.000m tests or high-effort runs (best projection among them).
  // Fall back to easy runs ONLY if no direct/high-effort run exists.
  const directRuns = newestFirst.filter((p) => p.tier === 'direct_1000m');
  const highEffortRuns = newestFirst.filter((p) => p.tier === 'high_effort');

  let sourceRun: RunProjectionPoint | null = null;
  let confidence: ProjectionConfidence = 'none';

  const pickBest = (list: RunProjectionPoint[]): RunProjectionPoint | null => {
    if (list.length === 0) return null;
    return list.reduce((best, cur) =>
      cur.projected1000mSec < best.projected1000mSec ? cur : best
    );
  };

  if (directRuns.length > 0) {
    sourceRun = pickBest(directRuns);
    confidence = 'direct';
  } else if (highEffortRuns.length > 0) {
    sourceRun = pickBest(highEffortRuns);
    confidence = 'high_effort';
  } else if (newestFirst.length > 0) {
    sourceRun = pickBest(newestFirst);
    confidence = 'easy_run_conservative';
  }

  const runTrend = newestFirst.slice(0, 12).reverse();

  // Weekly load over last 6 weeks (Monday-based)
  const now = new Date(`${todayIso}T12:00:00Z`);
  const dayOfWeek = (now.getUTCDay() + 6) % 7;
  const currentMon = new Date(now.getTime() - dayOfWeek * 86_400_000);
  const buckets: Array<WeeklyTrainingLoadBucket & { rpeSum: number; rpeCount: number }> = [];

  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date(currentMon.getTime() - i * 7 * 86_400_000);
    const end = new Date(start.getTime() + 6 * 86_400_000);
    const startIso = start.toISOString().slice(0, 10);
    const endIso = end.toISOString().slice(0, 10);
    const label = `${String(start.getUTCDate()).padStart(2, '0')}/${String(
      start.getUTCMonth() + 1
    ).padStart(2, '0')}`;
    buckets.push({
      key: `${startIso}_${endIso}`,
      label,
      runKm: 0,
      strengthCount: 0,
      recoveryCount: 0,
      totalMin: 0,
      avgRpe: 0,
      rpeSum: 0,
      rpeCount: 0,
    });
  }

  for (const log of logs) {
    for (const bucket of buckets) {
      const [s, e] = bucket.key.split('_');
      if (log.date >= s && log.date <= e) {
        if (log.modality === 'run') bucket.runKm += log.distanceKm || 0;
        if (log.modality === 'strength') bucket.strengthCount += 1;
        if (log.modality === 'recovery') bucket.recoveryCount += 1;
        bucket.totalMin += log.durationMin || 0;
        if (log.effortRpe > 0) {
          bucket.rpeSum += log.effortRpe;
          bucket.rpeCount += 1;
        }
        break;
      }
    }
  }

  const weeklyLoad: WeeklyTrainingLoadBucket[] = buckets.map((b) => ({
    key: b.key,
    label: b.label,
    runKm: Number(b.runKm.toFixed(1)),
    strengthCount: b.strengthCount,
    recoveryCount: b.recoveryCount,
    totalMin: b.totalMin,
    avgRpe: b.rpeCount > 0 ? Number((b.rpeSum / b.rpeCount).toFixed(1)) : 0,
  }));

  const recent8 = logs.slice(0, 8);
  const shoulderOk = recent8.filter((l) => l.shoulderStatus === 'ok').length;
  const lumbarOk = recent8.filter((l) => l.lumbarStatus === 'ok').length;
  const avgRpeRecent =
    recent8.length > 0
      ? Number((recent8.reduce((s, l) => s + (l.effortRpe || 7), 0) / recent8.length).toFixed(1))
      : 0;

  return {
    projected1000mSec: sourceRun ? sourceRun.projected1000mSec : null,
    confidence,
    sourceRun,
    latestRun,
    ignoredOutliersCount,
    bestPaceSecPerKm: Number.isFinite(bestPaceSecPerKm) ? bestPaceSecPerKm : 0,
    totalKm: Number(totalKm.toFixed(1)),
    runCount: allRunLogs.length,
    strengthCount: strengthLogs.length,
    totalPullupsLogged: strengthLogs.reduce((s, l) => s + (l.pullupsTotal || 0), 0),
    runTrend,
    weeklyLoad,
    recentCount: recent8.length,
    shoulderOk,
    lumbarOk,
    avgRpeRecent,
  };
}

export interface WeightProgressSummary {
  latestWeight: number;
  startWeight: number;
  targetWeight: number;
  weightLost: number;
  remainingKg: number;
  progressPct: number;
  prevWeightDelta: number | null;
  weeklyKgRate: number | null;
  etaWeeks: number | null;
}

export function computeWeightProgressSummary(
  bodyWeights: BodyWeightEntry[],
  profile: Pick<AthleteProfile, 'currentWeightKg' | 'targetWeightKg'>
): WeightProgressSummary {
  const sortedDesc = [...bodyWeights].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || ''))
  );
  const latestWeight = sortedDesc[0]?.weightKg ?? profile.currentWeightKg;
  const startWeight =
    sortedDesc.length > 0
      ? Math.max(90.5, sortedDesc[sortedDesc.length - 1].weightKg)
      : Math.max(90.5, profile.currentWeightKg);
  const totalToLose = Math.max(0.5, startWeight - profile.targetWeightKg);
  const weightLost = Number((startWeight - latestWeight).toFixed(1));
  const remainingKg = Math.max(0, Number((latestWeight - profile.targetWeightKg).toFixed(1)));
  const progressPct = Math.max(0, Math.min(100, Math.round((weightLost / totalToLose) * 100)));

  let prevWeightDelta: number | null = null;
  let weeklyKgRate: number | null = null;
  let etaWeeks: number | null = null;

  if (sortedDesc.length >= 2) {
    prevWeightDelta = Number((sortedDesc[0].weightKg - sortedDesc[1].weightKg).toFixed(1));
    const newest = sortedDesc[0];
    const oldest = sortedDesc[Math.min(sortedDesc.length - 1, 7)];
    const daysDiff = Math.max(
      1,
      Math.round(
        (new Date(`${newest.date}T12:00:00Z`).getTime() -
          new Date(`${oldest.date}T12:00:00Z`).getTime()) /
          86_400_000
      )
    );
    if (daysDiff >= 3) {
      weeklyKgRate = Number((((newest.weightKg - oldest.weightKg) / daysDiff) * 7).toFixed(2));
      if (remainingKg > 0 && weeklyKgRate < -0.05) {
        etaWeeks = Math.max(1, Math.round(remainingKg / Math.abs(weeklyKgRate)));
      }
    }
  }

  return {
    latestWeight,
    startWeight,
    targetWeight: profile.targetWeightKg,
    weightLost,
    remainingKg,
    progressPct,
    prevWeightDelta,
    weeklyKgRate,
    etaWeeks,
  };
}
