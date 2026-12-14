import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import type { ScheduleBlock, WeeklyScheduleData } from '../types/schedule';
import type { DayKey } from '../types/training';
import { getBlockStatus } from './scheduleMetrics';
import {
  DAY_LABELS_ES,
  getDefaultTopicNumberForDay,
  timeToMinutes,
} from './scheduleUtils';
import { formatTodayDateEs } from './todayTraining';

export type TemaInfo = (typeof TEMARIO)[number];

export interface TodayStudyBlockSummary {
  id: string;
  start: string;
  end: string;
  durationMin: number;
  title: string;
  note: string;
  status: 'pending' | 'done' | 'missed';
}

export interface TodayStudyPlan {
  dayKey: DayKey;
  dayLabel: string;
  formattedDate: string;
  primaryTopic: TemaInfo;
  primaryTopicBlockShort: string;
  topicsForToday: TemaInfo[];
  studyBlocks: TodayStudyBlockSummary[];
  totalStudyMinutes: number;
  doneBlocksCount: number;
}

/**
 * Extracts valid Edupol topic numbers (1..45) mentioned in schedule block titles/notes,
 * such as "Tema 14", "Temas 4 y 5", "T8", or "T10-T12".
 */
export function extractTopicNumbersFromText(text: string): number[] {
  if (!text) return [];
  const found = new Set<number>();

  const UNIT_GUARD =
    '(?!\\s*(?:preg(?:untas?)?\\.?\\b|min(?:utos?)?\\.?\\b|horas?\\b|seg(?:undos?)?\\b|km\\b|kcal\\b|reps?\\b))';

  // Match explicit ranges like "Temas 4-6", "T10-T12", "T.10-T.12", "Tema 4 a 6"
  const rangeRegex = new RegExp(
    `\\b(?:temas?\\s*(?:n[º°.]?\\s*)?|t[.\\-\\s]?)\\s*(\\d{1,2})\\b\\s*(?:[-–—]|a|al)\\s*(?:t[.\\-]?)?(\\d{1,2})\\b${UNIT_GUARD}`,
    'gi'
  );
  let match: RegExpExecArray | null;
  while ((match = rangeRegex.exec(text)) !== null) {
    const start = parseInt(match[1], 10);
    const end = parseInt(match[2], 10);
    if (start >= 1 && start <= 45 && end >= start && end <= 45 && end - start <= 10) {
      for (let n = start; n <= end; n++) found.add(n);
    }
  }

  // Match "Tema 15", "Tema nº 15", "Temas 15, 16 y 17" (but NOT "Test del tema 30 preguntas")
  const temaListRegex = new RegExp(
    `\\btemas?\\s*(?:n[º°.]?\\s*)?((?:\\d{1,2}\\b${UNIT_GUARD}(?:\\s*(?:,|y|&)\\s*)?)+)`,
    'gi'
  );
  while ((match = temaListRegex.exec(text)) !== null) {
    const nums = match[1].match(/\d{1,2}/g) || [];
    for (const raw of nums) {
      const n = parseInt(raw, 10);
      if (n >= 1 && n <= 45) found.add(n);
    }
  }

  // Match "T15", "T.15", "T-15"
  const shortTagRegex = new RegExp(`\\bT[.\\-]?(\\d{1,2})\\b${UNIT_GUARD}`, 'g');
  while ((match = shortTagRegex.exec(text)) !== null) {
    const n = parseInt(match[1], 10);
    if (n >= 1 && n <= 45) found.add(n);
  }

  return Array.from(found).sort((a, b) => a - b);
}

export function resolveTodayStudyPlan(params: {
  dayKey: DayKey;
  todayIso: string;
  weeklySchedule: WeeklyScheduleData;
  customTopics: Partial<Record<DayKey, number>>;
}): TodayStudyPlan {
  const { dayKey, todayIso, weeklySchedule, customTopics } = params;
  const dayLabel = DAY_LABELS_ES[dayKey];
  const formattedDate = formatTodayDateEs(dayKey, todayIso);

  const primaryNum = customTopics[dayKey] ?? getDefaultTopicNumberForDay(dayKey, todayIso);
  const primaryTopic = TEMARIO.find((t) => t.num === primaryNum) || TEMARIO[0];
  const primaryTopicBlockShort = BLOQUE_INFO[primaryTopic.bloque].short;

  const rawBlocks: ScheduleBlock[] = weeklySchedule.days[dayKey] || [];
  const studyBlocks: TodayStudyBlockSummary[] = rawBlocks
    .filter((b) => b.category === 'estudio')
    .map((b) => {
      const diff = timeToMinutes(b.end) - timeToMinutes(b.start);
      return {
        id: b.id,
        start: b.start,
        end: b.end,
        durationMin: diff > 0 ? diff : 60,
        title: b.title,
        note: b.note,
        status: getBlockStatus(b),
      };
    });

  const topicNumSet = new Set<number>([primaryTopic.num]);
  for (const blk of studyBlocks) {
    const mentioned = [
      ...extractTopicNumbersFromText(blk.title),
      ...extractTopicNumbersFromText(blk.note),
    ];
    for (const n of mentioned) {
      topicNumSet.add(n);
    }
  }

  const topicsForToday: TemaInfo[] = [primaryTopic];
  for (const n of Array.from(topicNumSet).sort((a, b) => a - b)) {
    if (n === primaryTopic.num) continue;
    const found = TEMARIO.find((t) => t.num === n);
    if (found) topicsForToday.push(found);
  }

  const totalStudyMinutes = studyBlocks.reduce((acc, b) => acc + b.durationMin, 0);
  const doneBlocksCount = studyBlocks.filter((b) => b.status === 'done').length;

  return {
    dayKey,
    dayLabel,
    formattedDate,
    primaryTopic,
    primaryTopicBlockShort,
    topicsForToday,
    studyBlocks,
    totalStudyMinutes,
    doneBlocksCount,
  };
}

export interface ActiveTodayTopicResolution {
  activeTopic: TemaInfo;
  activeTopicBlockShort: string;
  activeIndex: number;
  totalTopics: number;
  nextUnreadTopic: TemaInfo | null;
  allRead: boolean;
  remainingUnreadCount: number;
}

/**
 * Resolves which topic should be active in Estudio's "Temas de hoy" banner when the daily
 * schedule contains multiple topics:
 * 1. If `holdTopicNum` is set (e.g. while the Raúl WhatsApp share card is still open), keep it active.
 * 2. Else if the user manually picked a topic chip (`manualTopicNum`), show that topic.
 * 3. Else pick the first unread topic in `topicsForToday` (auto-advancing as topics are marked read).
 * 4. If all topics for today are already read, stay on the last topic in today's queue.
 */
export function resolveActiveTodayTopic(params: {
  topicsForToday: TemaInfo[];
  readTopics?: Record<string, boolean>;
  holdTopicNum?: number | null;
  manualTopicNum?: number | null;
}): ActiveTodayTopicResolution {
  const topics = params.topicsForToday.length > 0 ? params.topicsForToday : [TEMARIO[0]];
  const isRead = (num: number) => Boolean(params.readTopics?.[String(num)]);
  const unreadTopics = topics.filter((t) => !isRead(t.num));
  const allRead = unreadTopics.length === 0;

  let activeTopic: TemaInfo | undefined;
  if (typeof params.holdTopicNum === 'number') {
    activeTopic = topics.find((t) => t.num === params.holdTopicNum);
  }
  if (!activeTopic && typeof params.manualTopicNum === 'number') {
    activeTopic = topics.find((t) => t.num === params.manualTopicNum);
  }
  if (!activeTopic) {
    activeTopic = unreadTopics[0] ?? topics[topics.length - 1];
  }

  const activeIndex = Math.max(
    0,
    topics.findIndex((t) => t.num === activeTopic!.num)
  );
  const nextUnreadTopic = unreadTopics.find((t) => t.num !== activeTopic!.num) ?? null;

  return {
    activeTopic,
    activeTopicBlockShort: BLOQUE_INFO[activeTopic.bloque].short,
    activeIndex,
    totalTopics: topics.length,
    nextUnreadTopic,
    allRead,
    remainingUnreadCount: unreadTopics.length,
  };
}

