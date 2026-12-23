import type { StudyExamType, StudyHistoryRecord, StudyQuestion, StudyQuestionBlock } from '../types/study';
import { sanitizeFirestoreDocId } from './cloudSyncPolicy';
import { getCorrectOptionIndex } from './studyQuestionV2';
import { classifyStudyExamType } from './studyStats';

export const COACH_EXAM_REVIEW_LOCAL_PREFIX = 'plan_cnp_exam_review_v1_';
const COACH_EXAM_REVIEW_INDEX_KEY = 'plan_cnp_exam_review_index_v1';
const MAX_LOCAL_EXAM_REVIEWS = 20;
export const MAX_COACH_EXAM_REVIEW_ITEMS = 150;

export type ExamReviewFilter = 'all' | 'wrong' | 'duda' | 'blank' | 'correct';

export type CoachExamReviewLoadState =
  | 'ready'
  | 'historical_summary'
  | 'pending_sync'
  | 'network_error';

export interface HistoricalExamBlockSummary {
  key: 'A' | 'B' | 'C';
  label: string;
  correct: number;
  wrong: number;
  blank: number;
  total: number;
  accuracyPct: number;
}

export interface HistoricalExamSummaryMetrics {
  total: number;
  correct: number;
  wrong: number;
  blank: number;
  correctPct: number;
  wrongPct: number;
  blankPct: number;
  answeredPct: number;
  dudaDelta: number | null;
  avgSecPerQuestion: number | null;
  blocks: HistoricalExamBlockSummary[];
}

export interface CoachExamReviewItem {
  n: number;
  tema: number | null;
  bloque: StudyQuestionBlock;
  enunciado: string;
  optA: string;
  optB: string;
  optC: string;
  correctIdx: 0 | 1 | 2;
  selectedIdx: -1 | 0 | 1 | 2;
  isDuda: boolean;
  retro: string;
}

export interface CoachExamReviewTopicError {
  tema: number | null;
  label: string;
  count: number;
  questionNumbers: number[];
}

export interface CoachExamReviewDoc {
  examId: string;
  ownerId: string;
  shareCode: string;
  date: string;
  label: string;
  examType: StudyExamType;
  total: number;
  correct: number;
  wrong: number;
  blank: number;
  score: number;
  scoreNoDudas: number;
  dudaCount: number;
  dudaRight: number;
  dudaWrong: number;
  timeSpent: number;
  items: CoachExamReviewItem[];
  answerSheetImage?: string;
  errorsByTopic?: CoachExamReviewTopicError[];
  reportId?: string;
  notes?: string;
}

export interface ExamReviewCounts {
  all: number;
  wrong: number;
  duda: number;
  blank: number;
  correct: number;
}

const BLOCK_LABELS: Record<'A' | 'B' | 'C', string> = {
  A: 'Bloque A · Ciencias Jurídicas',
  B: 'Bloque B · Ciencias Sociales',
  C: 'Bloque C · Técnico-Científicas',
};

export function classifyCoachExamReviewLoadResult(params: {
  hasLocalDoc: boolean;
  hasRemoteDoc: boolean;
  testHasFullReview?: boolean;
  fetchFailed: boolean;
}): CoachExamReviewLoadState {
  if (params.hasLocalDoc || params.hasRemoteDoc) return 'ready';
  if (params.testHasFullReview) {
    return params.fetchFailed ? 'network_error' : 'pending_sync';
  }
  return 'historical_summary';
}

export function computeHistoricalExamSummaryMetrics(input: {
  total: number;
  correct: number;
  wrong?: number;
  blank?: number;
  score: number;
  scoreNoDudas?: number;
  dudaCount?: number;
  timeSpent?: number;
  blockStats?: Partial<
    Record<'A' | 'B' | 'C', { c: number; w: number; b: number; t: number }>
  >;
}): HistoricalExamSummaryMetrics {
  const correct = Math.max(0, Math.round(Number(input.correct) || 0));
  const blank = Math.max(0, Math.round(Number(input.blank) || 0));
  const inferredWrong = Math.max(0, Math.round(Number(input.total) || 0) - correct - blank);
  const wrong =
    typeof input.wrong === 'number' && Number.isFinite(input.wrong)
      ? Math.max(0, Math.round(input.wrong))
      : inferredWrong;
  const total = Math.max(1, Math.round(Number(input.total) || correct + wrong + blank || 1));

  const correctPct = Math.round((correct / total) * 100);
  const wrongPct = Math.round((wrong / total) * 100);
  const blankPct = Math.max(0, 100 - correctPct - wrongPct);
  const answeredPct = Math.min(100, Math.round(((correct + wrong) / total) * 100));

  const dudaDelta =
    typeof input.scoreNoDudas === 'number' &&
    Number.isFinite(input.scoreNoDudas) &&
    (input.dudaCount ?? 0) > 0
      ? Number((input.score - input.scoreNoDudas).toFixed(2))
      : null;

  const avgSecPerQuestion =
    typeof input.timeSpent === 'number' && input.timeSpent > 0 && total > 0
      ? Math.round(input.timeSpent / total)
      : null;

  const blocks: HistoricalExamBlockSummary[] = [];
  if (input.blockStats && typeof input.blockStats === 'object') {
    (['A', 'B', 'C'] as const).forEach((key) => {
      const b = input.blockStats?.[key];
      if (!b || typeof b !== 'object') return;
      const bTotal = Math.max(0, Math.round(Number(b.t) || 0));
      if (bTotal <= 0) return;
      const bCorrect = Math.max(0, Math.round(Number(b.c) || 0));
      const bWrong = Math.max(0, Math.round(Number(b.w) || 0));
      const bBlank = Math.max(0, Math.round(Number(b.b) || 0));
      blocks.push({
        key,
        label: BLOCK_LABELS[key],
        correct: bCorrect,
        wrong: bWrong,
        blank: bBlank,
        total: bTotal,
        accuracyPct: Math.round((bCorrect / bTotal) * 100),
      });
    });
  }

  return {
    total,
    correct,
    wrong,
    blank,
    correctPct,
    wrongPct,
    blankPct,
    answeredPct,
    dudaDelta,
    avgSecPerQuestion,
    blocks,
  };
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(Number(val) || 0);
  return Math.max(min, Math.min(max, n));
}

function clampScore(val: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10, Number(n.toFixed(2))));
}

function normalizeSelectedIndex(raw: number | null | undefined): -1 | 0 | 1 | 2 {
  if (raw === 0 || raw === 1 || raw === 2) return raw;
  return -1;
}

function normalizeCorrectIndex(raw: number): 0 | 1 | 2 {
  if (raw === 1 || raw === 2) return raw;
  return 0;
}

export function buildCoachExamReviewDoc(params: {
  record: StudyHistoryRecord;
  questions: StudyQuestion[];
  answers: Array<number | null>;
  dudas: boolean[];
  ownerId: string;
  shareCode: string;
}): CoachExamReviewDoc {
  const { record, questions, answers, dudas, ownerId, shareCode } = params;
  const safeExamId = sanitizeFirestoreDocId(record.id, 'sh');
  const safeQuestions = questions.slice(0, MAX_COACH_EXAM_REVIEW_ITEMS);

  const items: CoachExamReviewItem[] = safeQuestions.map((q, idx) => {
    const correctIdx = normalizeCorrectIndex(getCorrectOptionIndex(q.opciones));
    const selectedIdx = normalizeSelectedIndex(answers[idx]);
    const isDuda = Boolean(dudas[idx]);
    const safeTema =
      q.bloque === 'TEORIA' && typeof q.tema === 'number' && Number.isInteger(q.tema) && q.tema >= 1 && q.tema <= 45
        ? q.tema
        : null;

    return {
      n: idx + 1,
      tema: safeTema,
      bloque: q.bloque === 'INGLES' || q.bloque === 'PSICOTECNICOS' ? q.bloque : 'TEORIA',
      enunciado: String(q.enunciado || '').trim().slice(0, 600) || 'Pregunta sin enunciado',
      optA: String(q.opciones?.[0]?.texto || '').trim().slice(0, 260) || 'Opción A',
      optB: String(q.opciones?.[1]?.texto || '').trim().slice(0, 260) || 'Opción B',
      optC: String(q.opciones?.[2]?.texto || '').trim().slice(0, 260) || 'Opción C',
      correctIdx,
      selectedIdx,
      isDuda,
      retro: String(q.retroalimentacion || '').trim().slice(0, 400),
    };
  });

  return {
    examId: safeExamId,
    ownerId: String(ownerId || 'local_preview').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'local_preview',
    shareCode: String(shareCode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
    date: String(record.date || new Date().toISOString()).slice(0, 40),
    label: String(record.label || 'Test Plan CNP').trim().slice(0, 140) || 'Test Plan CNP',
    examType: classifyStudyExamType(record),
    total: clampInt(record.total || items.length, 1, 500),
    correct: clampInt(record.correct, 0, 500),
    wrong: clampInt(record.wrong, 0, 500),
    blank: clampInt(record.blank, 0, 500),
    score: clampScore(record.score),
    scoreNoDudas: clampScore(record.scoreNoDudas),
    dudaCount: clampInt(record.dudaCount, 0, 500),
    dudaRight: clampInt(record.dudaRight, 0, 500),
    dudaWrong: clampInt(record.dudaWrong, 0, 500),
    timeSpent: clampInt(record.timeSpent, 0, 36000),
    items,
  };
}

export function getExamReviewItemStatus(
  item: Pick<CoachExamReviewItem, 'selectedIdx' | 'correctIdx'>
): 'correct' | 'wrong' | 'blank' {
  if (item.selectedIdx === -1) return 'blank';
  return item.selectedIdx === item.correctIdx ? 'correct' : 'wrong';
}

export function computeExamReviewCounts(items: CoachExamReviewItem[]): ExamReviewCounts {
  let wrong = 0;
  let duda = 0;
  let blank = 0;
  let correct = 0;
  for (const item of items) {
    if (item.isDuda) duda += 1;
    const status = getExamReviewItemStatus(item);
    if (status === 'wrong') wrong += 1;
    else if (status === 'blank') blank += 1;
    else correct += 1;
  }
  return {
    all: items.length,
    wrong,
    duda,
    blank,
    correct,
  };
}

export function filterExamReviewItems(
  items: CoachExamReviewItem[],
  filter: ExamReviewFilter
): CoachExamReviewItem[] {
  if (filter === 'all') return items;
  if (filter === 'duda') return items.filter((it) => it.isDuda);
  return items.filter((it) => getExamReviewItemStatus(it) === filter);
}

export function sanitizeCoachExamReviewDoc(raw: unknown): CoachExamReviewDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<CoachExamReviewDoc>;
  if (typeof obj.examId !== 'string' || !obj.examId.trim()) return null;
  if (!Array.isArray(obj.items)) return null;

  const items: CoachExamReviewItem[] = [];
  for (let i = 0; i < Math.min(obj.items.length, MAX_COACH_EXAM_REVIEW_ITEMS); i += 1) {
    const it = obj.items[i];
    if (!it || typeof it !== 'object') continue;
    items.push({
      n: typeof it.n === 'number' && it.n > 0 ? Math.round(it.n) : i + 1,
      tema:
        typeof it.tema === 'number' && Number.isInteger(it.tema) && it.tema >= 1 && it.tema <= 45
          ? it.tema
          : null,
      bloque:
        it.bloque === 'INGLES' || it.bloque === 'PSICOTECNICOS' ? it.bloque : 'TEORIA',
      enunciado: String(it.enunciado || '').slice(0, 600),
      optA: String(it.optA || '').slice(0, 260),
      optB: String(it.optB || '').slice(0, 260),
      optC: String(it.optC || '').slice(0, 260),
      correctIdx: normalizeCorrectIndex(Number(it.correctIdx)),
      selectedIdx: normalizeSelectedIndex(
        typeof it.selectedIdx === 'number' ? it.selectedIdx : -1
      ),
      isDuda: Boolean(it.isDuda),
      retro: String(it.retro || '').slice(0, 400),
    });
  }

  const cleanAnswerSheetImage =
    typeof obj.answerSheetImage === 'string' &&
    obj.answerSheetImage.startsWith('data:image/') &&
    obj.answerSheetImage.length <= 320_000
      ? obj.answerSheetImage
      : undefined;

  const cleanErrorsByTopic: CoachExamReviewTopicError[] | undefined = Array.isArray(obj.errorsByTopic)
    ? obj.errorsByTopic
        .filter((t): t is CoachExamReviewTopicError => Boolean(t) && typeof t === 'object')
        .slice(0, 45)
        .map((t) => ({
          tema:
            typeof t.tema === 'number' && Number.isInteger(t.tema) && t.tema >= 1 && t.tema <= 45
              ? t.tema
              : null,
          label: String(t.label || (t.tema ? `Tema ${t.tema}` : 'Sin tema')).slice(0, 80),
          count: clampInt(Number(t.count) || 1, 1, 150),
          questionNumbers: Array.isArray(t.questionNumbers)
            ? t.questionNumbers
                .map((n) => Math.round(Number(n)))
                .filter((n) => Number.isInteger(n) && n >= 1 && n <= 150)
                .slice(0, 100)
            : [],
        }))
    : undefined;

  const cleanReportId =
    typeof obj.reportId === 'string' && obj.reportId.trim().length > 0
      ? obj.reportId.trim().slice(0, 80)
      : undefined;

  const cleanNotes =
    typeof obj.notes === 'string' && obj.notes.trim().length > 0
      ? obj.notes.trim().slice(0, 1000)
      : undefined;

  return {
    examId: obj.examId,
    ownerId: String(obj.ownerId || 'local_preview'),
    shareCode: String(obj.shareCode || ''),
    date: String(obj.date || ''),
    label: String(obj.label || 'Examen Plan CNP'),
    examType: obj.examType === 'SIMULACRO_100' ? 'SIMULACRO_100' : 'TEST_TEMA',
    total: clampInt(Number(obj.total) || items.length || 1, 1, 500),
    correct: clampInt(Number(obj.correct) || 0, 0, 500),
    wrong: clampInt(Number(obj.wrong) || 0, 0, 500),
    blank: clampInt(Number(obj.blank) || 0, 0, 500),
    score: clampScore(Number(obj.score) || 0),
    scoreNoDudas: clampScore(Number(obj.scoreNoDudas) || 0),
    dudaCount: clampInt(Number(obj.dudaCount) || 0, 0, 500),
    dudaRight: clampInt(Number(obj.dudaRight) || 0, 0, 500),
    dudaWrong: clampInt(Number(obj.dudaWrong) || 0, 0, 500),
    timeSpent: clampInt(Number(obj.timeSpent) || 0, 0, 36000),
    items,
    ...(cleanAnswerSheetImage ? { answerSheetImage: cleanAnswerSheetImage } : {}),
    ...(cleanErrorsByTopic && cleanErrorsByTopic.length > 0 ? { errorsByTopic: cleanErrorsByTopic } : {}),
    ...(cleanReportId ? { reportId: cleanReportId } : {}),
    ...(cleanNotes ? { notes: cleanNotes } : {}),
  };
}

export function saveLocalExamReview(review: CoachExamReviewDoc): void {
  try {
    const key = `${COACH_EXAM_REVIEW_LOCAL_PREFIX}${review.examId}`;
    window.localStorage.setItem(key, JSON.stringify(review));

    const rawIdx = window.localStorage.getItem(COACH_EXAM_REVIEW_INDEX_KEY);
    const parsedIdx = rawIdx ? (JSON.parse(rawIdx) as unknown) : [];
    const existingIds = Array.isArray(parsedIdx)
      ? parsedIdx.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
    const nextIds = [review.examId, ...existingIds.filter((id) => id !== review.examId)];

    while (nextIds.length > MAX_LOCAL_EXAM_REVIEWS) {
      const removed = nextIds.pop();
      if (removed) {
        window.localStorage.removeItem(`${COACH_EXAM_REVIEW_LOCAL_PREFIX}${removed}`);
      }
    }
    window.localStorage.setItem(COACH_EXAM_REVIEW_INDEX_KEY, JSON.stringify(nextIds));
  } catch {
    // Ignore localStorage quota limits gracefully
  }
}

export function loadLocalExamReview(examId: string): CoachExamReviewDoc | null {
  if (!examId) return null;
  try {
    const raw = window.localStorage.getItem(`${COACH_EXAM_REVIEW_LOCAL_PREFIX}${examId}`);
    if (!raw) return null;
    return sanitizeCoachExamReviewDoc(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function listLocalExamReviewIds(): string[] {
  try {
    const rawIdx = window.localStorage.getItem(COACH_EXAM_REVIEW_INDEX_KEY);
    if (!rawIdx) return [];
    const parsed = JSON.parse(rawIdx);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function hasLocalExamReview(examId: string): boolean {
  if (!examId) return false;
  try {
    return window.localStorage.getItem(`${COACH_EXAM_REVIEW_LOCAL_PREFIX}${examId}`) !== null;
  } catch {
    return false;
  }
}
