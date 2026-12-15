import { TEMARIO } from '../data/studyData';
import type { WeeklyScheduleData } from '../types/schedule';
import type {
  StudyBlockId,
  StudyHistoryRecord,
  StudyQuestion,
  StudyStateData,
} from '../types/study';
import type { DayKey } from '../types/training';
import { getBlockStatus, getDateIsoForCurrentWeekDay } from './scheduleMetrics';
import { DAY_LABELS_ES, ORDERED_DAY_KEYS } from './scheduleUtils';
import { extractTopicNumbersFromText } from './todayStudyPlan';

export type TopicTouchSource = 'test' | 'pdf' | 'manual' | 'tema_leido' | 'horario';

export interface TopicTouchRecord {
  lastTs: number;
  touches: number;
  /** Last known accuracy 0..1 (defaults to 0.72 when touched via PDF/manual/tema_leido/horario) */
  avgAcc: number;
  lastSource: TopicTouchSource;
}

export type TopicTouchMap = Record<number, TopicTouchRecord>;

const VALID_TOUCH_SOURCES = new Set<TopicTouchSource>([
  'test',
  'pdf',
  'manual',
  'tema_leido',
  'horario',
]);

/**
 * Checks whether two epoch timestamps fall on the same local calendar day (YYYY-MM-DD).
 */
export function isSameLocalDay(tsA: number, tsB: number): boolean {
  if (!Number.isFinite(tsA) || !Number.isFinite(tsB)) return false;
  const a = new Date(tsA);
  const b = new Date(tsB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Sanitizes an unknown persisted topicTouches object (from Firestore or localStorage)
 * into a clean TopicTouchMap keyed by 1..45.
 */
export function sanitizeTopicTouchMap(raw: unknown): TopicTouchMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: TopicTouchMap = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const tema = Number(k);
    if (!Number.isInteger(tema) || tema < 1 || tema > 45) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rec = v as Partial<TopicTouchRecord>;
    const lastTs = typeof rec.lastTs === 'number' && Number.isFinite(rec.lastTs) && rec.lastTs > 0
      ? Math.round(rec.lastTs)
      : 0;
    if (lastTs <= 0) continue;
    const touches =
      typeof rec.touches === 'number' && Number.isFinite(rec.touches)
        ? Math.max(1, Math.min(200, Math.round(rec.touches)))
        : 1;
    const avgAcc =
      typeof rec.avgAcc === 'number' && Number.isFinite(rec.avgAcc)
        ? Math.max(0, Math.min(1, Number(rec.avgAcc.toFixed(2))))
        : 0.72;
    const lastSource: TopicTouchSource =
      typeof rec.lastSource === 'string' && VALID_TOUCH_SOURCES.has(rec.lastSource as TopicTouchSource)
        ? (rec.lastSource as TopicTouchSource)
        : 'manual';
    if (lastSource === 'horario') continue;
    out[tema] = { lastTs, touches, avgAcc, lastSource };
    count += 1;
    if (count >= 45) break;
  }
  return out;
}

/**
 * Serializes a TopicTouchMap into a string-keyed map (max 45 entries) suitable for Firestore studyState.
 */
export function serializeTopicTouchMap(
  map: TopicTouchMap | Record<string, TopicTouchRecord> | undefined
): Record<string, TopicTouchRecord> {
  const sanitized = sanitizeTopicTouchMap(map);
  const out: Record<string, TopicTouchRecord> = {};
  for (const [temaStr, rec] of Object.entries(sanitized)) {
    out[String(temaStr)] = {
      lastTs: rec.lastTs,
      touches: rec.touches,
      avgAcc: rec.avgAcc,
      lastSource: rec.lastSource,
    };
  }
  return out;
}

/**
 * Merges two TopicTouchMaps (e.g., local + Firestore) keeping the freshest review timestamp
 * and highest accumulated review count without dropping history.
 * If `remoteReadTopics` marks a topic as `false` and it is absent from `remote`,
 * treats it as explicitly removed from the curve so it does not resurrect.
 */
export function mergeTopicTouchMaps(
  local: TopicTouchMap,
  remote: TopicTouchMap,
  remoteReadTopics?: Record<string, boolean>
): TopicTouchMap {
  const merged: TopicTouchMap = { ...sanitizeTopicTouchMap(remote) };
  const cleanLocal = sanitizeTopicTouchMap(local);
  for (const [temaStr, locRec] of Object.entries(cleanLocal)) {
    const tema = Number(temaStr);
    const remRec = merged[tema];
    if (!remRec) {
      if (remoteReadTopics && remoteReadTopics[String(tema)] === false) {
        continue;
      }
      merged[tema] = locRec;
      continue;
    }
    const localNewer = locRec.lastTs >= remRec.lastTs;
    merged[tema] = {
      lastTs: Math.max(locRec.lastTs, remRec.lastTs),
      touches: Math.max(locRec.touches, remRec.touches),
      avgAcc: localNewer ? locRec.avgAcc : remRec.avgAcc,
      lastSource: localNewer ? locRec.lastSource : remRec.lastSource,
    };
  }
  return merged;
}

export type RetentionUrgency = 'urgente' | 'pronto' | 'fresco';

export interface ScheduledTopicEvent {
  tema: number;
  titulo: string;
  dayKey: DayKey;
  dayLabel: string;
  dayShort: string;
  dateIso: string;
  start: string;
  end: string;
  timeRange: string;
  eventTs: number;
  isPastOrToday: boolean;
  isDone: boolean;
  isMissed: boolean;
}

export interface TopicRetentionPoint {
  tema: number;
  titulo: string;
  bloque: StudyBlockId;
  lastTs: number;
  daysElapsed: number;
  touches: number;
  avgAcc: number;
  stabilityDays: number;
  retentionPct: number;
  daysUntilThreshold: number;
  recommendedIntervalDays: number;
  status: RetentionUrgency;
  lastSource: TopicTouchSource;
  /** If this topic is also scheduled later this week in Horarios, e.g. "Vie · 09:30" */
  scheduledNextLabel?: string;
}

export interface CurveSamplePoint {
  day: number;
  retentionPct: number;
}

export interface ForgettingCurveDataset {
  topics: TopicRetentionPoint[];
  scheduledThisWeek: ScheduledTopicEvent[];
  scheduleConnectedCount: number;
  urgentCount: number;
  soonCount: number;
  freshCount: number;
  avgRetentionPct: number;
  averageStabilityDays: number;
  baselineCurve: CurveSamplePoint[];
}

export const RETENTION_REVIEW_THRESHOLD = 70;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const DAY_SHORT_ES: Record<DayKey, string> = {
  lunes: 'Lun',
  martes: 'Mar',
  miercoles: 'Mié',
  jueves: 'Jue',
  viernes: 'Vie',
  sabado: 'Sáb',
  domingo: 'Dom',
};

function parseLocalDateTimeMs(dateIso: string, hhmm: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const [hh, mm] = (hhmm || '09:00').split(':').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return Date.now();
  }
  return new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0).getTime();
}

/**
 * Computes memory stability S (in days) using an Ebbinghaus spaced-repetition model:
 * Each active review/test/scheduled study session multiplies retention half-life, modulated by topic accuracy.
 */
export function computeStabilityDays(touches: number, avgAcc: number): number {
  const safeTouches = Math.max(1, Math.min(12, Math.round(touches || 1)));
  const clampedAcc = Math.max(0.25, Math.min(1, Number.isFinite(avgAcc) ? avgAcc : 0.72));
  const baseGrowth = 3.0 * Math.pow(1.72, safeTouches - 1);
  const accFactor = 0.55 + clampedAcc * 0.75;
  return Math.max(1.5, Math.min(60, Number((baseGrowth * accFactor).toFixed(2))));
}

/**
 * Classical Ebbinghaus exponential decay: R(t) = 100 * exp(-t / S)
 */
export function computeRetentionAtDay(daysElapsed: number, stabilityDays: number): number {
  const t = Math.max(0, daysElapsed);
  const s = Math.max(0.5, stabilityDays);
  const raw = 100 * Math.exp(-t / s);
  return Math.max(5, Math.min(100, Math.round(raw)));
}

/**
 * Generates smooth curve samples across 0..maxDay for SVG plotting.
 */
export function buildDecayCurveSamples(stabilityDays: number, maxDay = 30): CurveSamplePoint[] {
  const points: CurveSamplePoint[] = [];
  for (let d = 0; d <= maxDay; d += 1) {
    points.push({
      day: d,
      retentionPct: computeRetentionAtDay(d, stabilityDays),
    });
  }
  return points;
}

/**
 * Computes days until retention drops to the target review threshold (70%).
 * Since R(t) = 100 * exp(-t / S) = 70 => t_threshold = -S * ln(0.70) ≈ 0.3567 * S.
 */
export function computeOptimalIntervalDays(
  stabilityDays: number,
  thresholdPct = RETENTION_REVIEW_THRESHOLD
): number {
  const ratio = Math.max(0.1, Math.min(0.95, thresholdPct / 100));
  return Math.max(1, Math.round(-stabilityDays * Math.log(ratio) * 10) / 10);
}

/**
 * Extracts topic numbers mentioned in a StudyHistoryRecord label (e.g. "Tema 14 · ..." or "Temas T1, T4, T22").
 */
export function extractTopicsFromHistoryLabel(label: string): number[] {
  if (!label) return [];
  const found = new Set<number>();
  const matches = label.matchAll(/(?:tema\s*|t[.\-]?)(\d{1,2})\b/gi);
  for (const m of matches) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 45) {
      found.add(n);
    }
  }
  return Array.from(found);
}

/**
 * Reads the current weekly schedule + daily custom topics and extracts every scheduled topic event
 * (day, exact hours, past vs upcoming, done vs missed) so the Forgetting Curve syncs automatically.
 */
export function extractScheduledTopicEvents(params: {
  weeklySchedule?: WeeklyScheduleData;
  customTopics?: Partial<Record<DayKey, number>>;
  todayIso: string;
  nowMs: number;
}): ScheduledTopicEvent[] {
  const { weeklySchedule, customTopics = {}, todayIso, nowMs } = params;
  if (!weeklySchedule && Object.keys(customTopics).length === 0) return [];

  const events: ScheduledTopicEvent[] = [];

  for (const dk of ORDERED_DAY_KEYS) {
    const dateIso = getDateIsoForCurrentWeekDay(dk, todayIso);
    const dayBlocks = weeklySchedule?.days[dk] || [];
    const studyBlocks = dayBlocks.filter((b) => b.category === 'estudio');
    const assignedTopic = customTopics[dk];

    // Map topic -> aggregated schedule metadata for this day (first start, last end, status)
    const perDayTopics = new Map<
      number,
      { start: string; end: string; isDone: boolean; isMissed: boolean; hasAnyNonMissed: boolean }
    >();

    const registerDayTopic = (
      tema: number,
      start: string,
      end: string,
      status: 'pending' | 'done' | 'missed'
    ) => {
      if (!Number.isInteger(tema) || tema < 1 || tema > 45) return;
      const cur = perDayTopics.get(tema);
      if (!cur) {
        perDayTopics.set(tema, {
          start,
          end,
          isDone: status === 'done',
          isMissed: status === 'missed',
          hasAnyNonMissed: status !== 'missed',
        });
      } else {
        cur.start = start < cur.start ? start : cur.start;
        cur.end = end > cur.end ? end : cur.end;
        cur.isDone = cur.isDone || status === 'done';
        cur.hasAnyNonMissed = cur.hasAnyNonMissed || status !== 'missed';
        cur.isMissed = !cur.hasAnyNonMissed;
      }
    };

    let dayHadExplicitTopicInBlocks = false;

    for (const blk of studyBlocks) {
      const status = getBlockStatus(blk);
      const mentioned = Array.from(
        new Set([
          ...extractTopicNumbersFromText(blk.title),
          ...extractTopicNumbersFromText(blk.note),
        ])
      );
      if (mentioned.length > 0) {
        dayHadExplicitTopicInBlocks = true;
        for (const n of mentioned) {
          registerDayTopic(n, blk.start, blk.end, status);
        }
      } else if (typeof assignedTopic === 'number') {
        registerDayTopic(assignedTopic, blk.start, blk.end, status);
      }
    }

    // If the user assigned a topic for this day (e.g. from weekly PDF or selector) and no study block captured it yet
    if (
      typeof assignedTopic === 'number' &&
      !perDayTopics.has(assignedTopic) &&
      !dayHadExplicitTopicInBlocks
    ) {
      const firstBlock = studyBlocks[0];
      registerDayTopic(
        assignedTopic,
        firstBlock?.start || '09:00',
        firstBlock?.end || '11:00',
        firstBlock ? getBlockStatus(firstBlock) : 'pending'
      );
    }

    for (const [tema, info] of perDayTopics.entries()) {
      const meta = TEMARIO.find((t) => t.num === tema);
      if (!meta) continue;
      const eventTs = parseLocalDateTimeMs(dateIso, info.start);
      const isPastOrToday = dateIso <= todayIso && (dateIso < todayIso || eventTs <= nowMs || info.isDone);

      events.push({
        tema,
        titulo: meta.titulo,
        dayKey: dk,
        dayLabel: DAY_LABELS_ES[dk],
        dayShort: DAY_SHORT_ES[dk],
        dateIso,
        start: info.start,
        end: info.end,
        timeRange: `${info.start}–${info.end}`,
        eventTs,
        isPastOrToday,
        isDone: info.isDone,
        isMissed: info.isMissed,
      });
    }
  }

  return events.sort((a, b) => a.eventTs - b.eventTs);
}

/**
 * Records a new touch for one or more topics, incrementing touches and updating timestamp/accuracy.
 */
export function applyTopicTouches(
  prev: TopicTouchMap,
  topicNums: number[],
  source: TopicTouchSource,
  nowMs: number,
  accuracy?: number
): TopicTouchMap {
  if (topicNums.length === 0) return prev;
  const next: TopicTouchMap = { ...prev };
  const unique = Array.from(
    new Set(topicNums.filter((n) => Number.isInteger(n) && n >= 1 && n <= 45))
  );

  for (const tema of unique) {
    const existing = next[tema];
    const hasRealHistory = Boolean(existing && existing.lastSource !== 'horario');
    // For read/manual marks, guard by calendar day so unmarking & re-marking the same day never double-increments touches.
    // For tests, keep the 30-minute dedup window so repeated test sessions count cleanly.
    const isSameDayGuard = source === 'tema_leido' || source === 'pdf' || source === 'manual';
    const isNewCycle = !hasRealHistory
      ? true
      : isSameDayGuard
      ? !isSameLocalDay(existing!.lastTs, nowMs)
      : Math.abs(nowMs - existing!.lastTs) >= 30 * 60 * 1000;

    const prevTouches = hasRealHistory ? existing!.touches : 0;
    const nextTouches = isNewCycle ? prevTouches + 1 : Math.max(1, prevTouches);
    const incomingAcc =
      typeof accuracy === 'number' && Number.isFinite(accuracy)
        ? Math.max(0, Math.min(1, accuracy))
        : hasRealHistory
        ? existing!.avgAcc
        : 0.72;
    const blendedAcc =
      hasRealHistory && typeof accuracy === 'number' && isNewCycle
        ? Number((existing!.avgAcc * 0.45 + incomingAcc * 0.55).toFixed(2))
        : hasRealHistory && typeof accuracy === 'number' && source === 'test'
        ? Number((existing!.avgAcc * 0.45 + incomingAcc * 0.55).toFixed(2))
        : incomingAcc;

    next[tema] = {
      lastTs: Math.max(hasRealHistory ? existing!.lastTs : 0, nowMs),
      touches: nextTouches,
      avgAcc: blendedAcc,
      lastSource: nowMs >= (hasRealHistory ? existing!.lastTs : 0) ? source : existing!.lastSource,
    };
  }
  return next;
}

export interface HistoricalTopicStudyInput {
  prev: TopicTouchMap;
  topicNums: number[];
  /** Local calendar date YYYY-MM-DD when the topic(s) were last studied */
  studiedDateIso: string;
  /** Number of passes / reviews completed so far (1..6, default 1) */
  reviewsCount?: number;
  /** Estimated retention/mastery accuracy (0.25..1, default 0.85) */
  accuracy?: number;
  source?: TopicTouchSource;
  nowMs?: number;
}

/**
 * Resolves a YYYY-MM-DD date string to a safe local timestamp (clamped to <= nowMs).
 * If the date is today, uses nowMs so daysElapsed starts at 0.
 */
export function resolveHistoricalStudyTimestamp(studiedDateIso: string, nowMs = Date.now()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((studiedDateIso || '').trim());
  if (!match) return nowMs;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return nowMs;
  const nowDate = new Date(nowMs);
  if (
    nowDate.getFullYear() === y &&
    nowDate.getMonth() + 1 === m &&
    nowDate.getDate() === d
  ) {
    return nowMs;
  }
  const middayTs = new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
  if (!Number.isFinite(middayTs)) return nowMs;
  return Math.min(middayTs, nowMs);
}

/**
 * Computes a live preview of elapsed days, retention %, and urgency for a historical study entry
 * before saving it into the Forgetting Curve.
 */
export function previewHistoricalRetention(params: {
  studiedDateIso: string;
  reviewsCount?: number;
  accuracy?: number;
  nowMs?: number;
}): {
  daysElapsed: number;
  stabilityDays: number;
  retentionPct: number;
  status: RetentionUrgency;
} {
  const nowMs = params.nowMs ?? Date.now();
  const touches = Math.max(1, Math.min(6, Math.round(params.reviewsCount ?? 1)));
  const acc = Math.max(0.25, Math.min(1, params.accuracy ?? 0.85));
  const targetTs = resolveHistoricalStudyTimestamp(params.studiedDateIso, nowMs);
  const daysElapsed = Math.max(0, Number(((nowMs - targetTs) / MS_PER_DAY).toFixed(1)));
  const stabilityDays = computeStabilityDays(touches, acc);
  const retentionPct = computeRetentionAtDay(daysElapsed, stabilityDays);
  const status: RetentionUrgency =
    retentionPct < 65 ? 'urgente' : retentionPct < 82 ? 'pronto' : 'fresco';
  return { daysElapsed, stabilityDays, retentionPct, status };
}

/**
 * Registers one or more topics studied previously (on today or a past date) directly into the
 * Forgetting Curve so their real elapsed decay and review priority are tracked immediately.
 */
export function registerHistoricalTopicStudy(input: HistoricalTopicStudyInput): TopicTouchMap {
  const unique = Array.from(
    new Set(input.topicNums.filter((n) => Number.isInteger(n) && n >= 1 && n <= 45))
  );
  if (unique.length === 0) return input.prev;

  const nowMs = input.nowMs ?? Date.now();
  const targetTs = resolveHistoricalStudyTimestamp(input.studiedDateIso, nowMs);
  const safeReviews = Math.max(1, Math.min(6, Math.round(input.reviewsCount ?? 1)));
  const safeAcc = Math.max(
    0.25,
    Math.min(1, Number((input.accuracy ?? 0.85).toFixed(2)))
  );
  const source: TopicTouchSource = input.source ?? 'tema_leido';

  const next: TopicTouchMap = { ...input.prev };
  for (const tema of unique) {
    const existing = next[tema];
    const hasRealHistory = Boolean(existing && existing.lastSource !== 'horario');
    if (hasRealHistory && existing && targetTs >= existing.lastTs) {
      const nextTouches = isSameLocalDay(existing.lastTs, targetTs)
        ? Math.max(existing.touches, safeReviews)
        : Math.max(existing.touches + 1, safeReviews);
      next[tema] = {
        lastTs: targetTs,
        touches: Math.min(200, nextTouches),
        avgAcc: safeAcc,
        lastSource: source,
      };
    } else {
      next[tema] = {
        lastTs: targetTs,
        touches: safeReviews,
        avgAcc: safeAcc,
        lastSource: source,
      };
    }
  }
  return next;
}

/**
 * Commits elapsed/completed scheduled topics from the current weekly schedule into persisted TopicTouchMap
 * so when a brand-new weekly PDF is uploaded next weekend, past weeks' studied topics remain tracked and decay naturally.
 */
export function syncTopicTouchesFromSchedule(params: {
  prev: TopicTouchMap;
  weeklySchedule: WeeklyScheduleData;
  customTopics: Partial<Record<DayKey, number>>;
  todayIso: string;
  nowMs: number;
}): { next: TopicTouchMap; changed: boolean } {
  const events = extractScheduledTopicEvents({
    weeklySchedule: params.weeklySchedule,
    customTopics: params.customTopics,
    todayIso: params.todayIso,
    nowMs: params.nowMs,
  });

  let next = params.prev;
  let changed = false;

  for (const ev of events) {
    if (ev.isMissed) continue;
    if (!ev.isDone && !ev.isPastOrToday) continue;

    const existing = next[ev.tema];
    // Only record if this scheduled occurrence is genuinely newer (at least 6 hours after previous touch)
    const isNewerScheduledSession = !existing || ev.eventTs > existing.lastTs + 6 * 60 * 60 * 1000;
    if (isNewerScheduledSession) {
      const effectiveTs = ev.isDone && ev.eventTs > params.nowMs ? params.nowMs : ev.eventTs;
      next = applyTopicTouches(next, [ev.tema], 'horario', effectiveTs);
      changed = true;
    }
  }

  return { next, changed };
}

/**
 * Removes an explicit topic touch record when the user unmarks a topic as read,
 * immediately updating the Forgetting Curve counter and read status.
 */
export function removeTopicTouch(prev: TopicTouchMap, tema: number): TopicTouchMap {
  if (!Number.isInteger(tema) || tema < 1 || tema > 45) return prev;
  if (!Object.prototype.hasOwnProperty.call(prev, tema)) return prev;
  const next: TopicTouchMap = { ...prev };
  delete next[tema];
  return next;
}

/**
 * Synchronizes Forgetting Curve touches with the persisted Firestore/local `readTopics` map:
 * - Auto-rescues any topic previously marked `true` in `readTopics` that does not yet exist
 *   in `topicTouchMap`, registering it with origin `'tema_leido'` (using optional stored read timestamp or `nowMs`).
 * - NEVER deletes prior Forgetting Curve history when `readTopics[tema] === false` so unmarking
 *   "Leído" only removes the read badge without erasing past spaced-repetition progress.
 */
export function reconcileTopicTouchMapWithReadTopics(
  prev: TopicTouchMap,
  readTopics: Record<string, boolean> | undefined,
  nowMs = Date.now(),
  readTimestamps?: Record<string, number>
): { next: TopicTouchMap; changed: boolean } {
  if (!readTopics || typeof readTopics !== 'object') {
    return { next: prev, changed: false };
  }

  let next = prev;
  let changed = false;

  for (const [temaStr, isRead] of Object.entries(readTopics)) {
    const tema = Number(temaStr);
    if (!Number.isInteger(tema) || tema < 1 || tema > 45) continue;

    if (isRead === true) {
      if (!next[tema] || next[tema].lastSource === 'horario') {
        const storedTs = readTimestamps?.[temaStr];
        const effectiveTs =
          typeof storedTs === 'number' && Number.isFinite(storedTs) && storedTs > 0
            ? storedTs
            : nowMs;
        next = applyTopicTouches(next, [tema], 'tema_leido', effectiveTs, 0.85);
        changed = true;
      }
    }
  }

  return { next, changed };
}

/**
 * Aggregates explicit topic touches + current weekly schedule topics + historical quiz records + seen qStats
 * into a unified Forgetting Curve dataset sorted by urgency (lowest retention first).
 */
export function buildForgettingCurveDataset(params: {
  topicTouchMap: TopicTouchMap;
  history: StudyHistoryRecord[];
  allQuestions: StudyQuestion[];
  studyState: StudyStateData;
  weeklySchedule?: WeeklyScheduleData;
  customTopics?: Partial<Record<DayKey, number>>;
  todayIso?: string;
  nowMs?: number;
}): ForgettingCurveDataset {
  const {
    topicTouchMap,
    weeklySchedule,
    customTopics,
    todayIso,
  } = params;
  const nowMs = params.nowMs ?? Date.now();
  const resolvedTodayIso = todayIso || new Date(nowMs).toISOString().slice(0, 10);

  // Strict read/test-only tracking: starts at 0/45 until topics are explicitly marked as read
  // (manual / pdf) or practiced in a quiz (test). Ignore legacy automatic 'horario' entries.
  const merged: TopicTouchMap = {};
  for (const [temaStr, rec] of Object.entries(topicTouchMap)) {
    const tema = Number(temaStr);
    if (!Number.isInteger(tema) || tema < 1 || tema > 45) continue;
    if (!rec || rec.lastSource === 'horario') continue;
    merged[tema] = rec;
  }

  // Optional upcoming review badges from the weekly schedule (NEVER auto-adds unstudied topics)
  const scheduledThisWeek = extractScheduledTopicEvents({
    weeklySchedule,
    customTopics,
    todayIso: resolvedTodayIso,
    nowMs,
  });

  const upcomingScheduleLabelByTema = new Map<number, string>();
  for (const ev of scheduledThisWeek) {
    if (ev.isMissed || ev.isDone || ev.isPastOrToday) continue;
    if (!upcomingScheduleLabelByTema.has(ev.tema)) {
      upcomingScheduleLabelByTema.set(ev.tema, `${ev.dayShort} · ${ev.start}`);
    }
  }

  // Build retention points strictly for explicitly read/tested topics
  const points: TopicRetentionPoint[] = [];
  for (const [temaStr, rec] of Object.entries(merged)) {
    const tema = Number(temaStr);
    const meta = TEMARIO.find((t) => t.num === tema);
    if (!meta) continue;

    const daysElapsed = Math.max(0, Number(((nowMs - rec.lastTs) / MS_PER_DAY).toFixed(1)));
    const stabilityDays = computeStabilityDays(rec.touches, rec.avgAcc);
    const retentionPct = computeRetentionAtDay(daysElapsed, stabilityDays);
    const recommendedIntervalDays = computeOptimalIntervalDays(stabilityDays);
    const daysUntilThreshold = Number((recommendedIntervalDays - daysElapsed).toFixed(1));

    const status: RetentionUrgency =
      retentionPct < 65 ? 'urgente' : retentionPct < 82 ? 'pronto' : 'fresco';

    points.push({
      tema,
      titulo: meta.titulo,
      bloque: meta.bloque,
      lastTs: rec.lastTs,
      daysElapsed,
      touches: rec.touches,
      avgAcc: rec.avgAcc,
      stabilityDays,
      retentionPct,
      daysUntilThreshold,
      recommendedIntervalDays,
      status,
      lastSource: rec.lastSource,
      scheduledNextLabel: upcomingScheduleLabelByTema.get(tema),
    });
  }

  // Sort most urgent (lowest retention, then longest elapsed) first
  points.sort((a, b) => {
    if (a.retentionPct !== b.retentionPct) return a.retentionPct - b.retentionPct;
    return b.daysElapsed - a.daysElapsed;
  });

  const urgentCount = points.filter((p) => p.status === 'urgente').length;
  const soonCount = points.filter((p) => p.status === 'pronto').length;
  const freshCount = points.filter((p) => p.status === 'fresco').length;
  const avgRetentionPct =
    points.length > 0
      ? Math.round(points.reduce((sum, p) => sum + p.retentionPct, 0) / points.length)
      : 0;
  const averageStabilityDays =
    points.length > 0
      ? Number(
          (points.reduce((sum, p) => sum + p.stabilityDays, 0) / points.length).toFixed(1)
        )
      : 4.5;

  return {
    topics: points,
    scheduledThisWeek,
    scheduleConnectedCount: 0,
    urgentCount,
    soonCount,
    freshCount,
    avgRetentionPct,
    averageStabilityDays,
    baselineCurve: buildDecayCurveSamples(averageStabilityDays, 30),
  };
}
