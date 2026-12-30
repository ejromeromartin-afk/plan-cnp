import { TEMARIO } from '../data/studyData.ts';
import type { StudyBlockId } from '../types/study.ts';
import { sanitizeFirestoreDocId } from './cloudSyncPolicy.ts';
import type { CoachExamReviewDoc, CoachExamReviewItem } from './examReviewSnapshot.ts';
import type { PaperSimulacroPack, PaperSimulacroQuestion } from './paperSimulacroBuilder.ts';

export type AnswerChoice = 'A' | 'B' | 'C' | null;

export interface ParsedA9Result {
  answers: AnswerChoice[];
  doubtfulNumbers: number[];
  rawDetectedCount: number;
  modelUsed?: string;
  note?: string;
}

export interface FailedQuestionDetail {
  number: number;
  tema: number | null;
  bloque: StudyBlockId | null;
  stem: string;
  options: [string, string, string];
  userAnswer: 'A' | 'B' | 'C';
  correctAnswer: 'A' | 'B' | 'C';
}

export interface BlankQuestionDetail {
  number: number;
  tema: number | null;
  bloque: StudyBlockId | null;
  stem: string;
  correctAnswer: 'A' | 'B' | 'C';
}

export interface TopicErrorSummary {
  tema: number | null;
  label: string;
  count: number;
  questionNumbers: number[];
}

export interface A9GradingSummary {
  totalQuestions: number;
  aciertos: number;
  fallos: number;
  blancas: number;
  nota: number;
  failedQuestions: FailedQuestionDetail[];
  blankQuestions: BlankQuestionDetail[];
  errorsByTopic: TopicErrorSummary[];
  blockStats: Record<StudyBlockId, { c: number; w: number; b: number; t: number }>;
}

const TEMA_TITLE_MAP = new Map<number, string>(
  TEMARIO.map((t) => [t.num, t.titulo])
);

export function formatTopicShortLabel(tema: number | null): string {
  if (typeof tema === 'number' && Number.isInteger(tema) && tema >= 1 && tema <= 45) {
    const title = TEMA_TITLE_MAP.get(tema);
    if (title) {
      const short = title.length > 36 ? `${title.slice(0, 35).trimEnd()}…` : title;
      return `T${tema} · ${short}`;
    }
    return `Tema ${tema}`;
  }
  return 'Sin tema asignado';
}

export function normalizeAnswerChoice(raw: unknown): AnswerChoice {
  if (raw === null || raw === undefined) return null;
  if (raw === 0) return 'A';
  if (raw === 1) return 'B';
  if (raw === 2) return 'C';
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned === 'A' || cleaned === 'B' || cleaned === 'C') return cleaned;
  return null;
}

export function answerChoiceToIndex(choice: AnswerChoice): -1 | 0 | 1 | 2 {
  if (choice === 'A') return 0;
  if (choice === 'B') return 1;
  if (choice === 'C') return 2;
  return -1;
}

export function cycleA9Answer(current: AnswerChoice): AnswerChoice {
  if (current === null) return 'A';
  if (current === 'A') return 'B';
  if (current === 'B') return 'C';
  return null;
}

export function computeSimulacroScore(
  aciertos: number,
  fallos: number,
  totalQuestions = 100
): number {
  const safeTotal = Math.max(1, Math.round(Number(totalQuestions) || 100));
  const safeA = Math.max(0, Math.min(safeTotal, Math.round(Number(aciertos) || 0)));
  const safeF = Math.max(0, Math.min(safeTotal, Math.round(Number(fallos) || 0)));
  const raw = ((safeA - safeF / 2) * 10) / safeTotal;
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(10, Number(raw.toFixed(2)));
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    return trimmed.slice(firstBracket, lastBracket + 1);
  }
  return trimmed;
}

/**
 * Parses Gemini's JSON output for Hoja A9 ZONA 1 (1..totalQuestions) into a fixed-length
 * AnswerChoice[] array plus a sorted list of doubtful question numbers (1-indexed).
 */
export function parseGeminiA9Json(
  rawText: string,
  totalQuestions = 100,
  modelUsed?: string
): ParsedA9Result {
  const safeTotal = Math.max(1, Math.min(150, Math.round(Number(totalQuestions) || 100)));
  const answers: AnswerChoice[] = Array.from({ length: safeTotal }, () => null);
  const doubtfulSet = new Set<number>();
  let note: string | undefined;

  const cleaned = stripJsonCodeFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      answers,
      doubtfulNumbers: [],
      rawDetectedCount: 0,
      modelUsed,
      note: 'No se pudo interpretar el JSON de lectura óptica. Puedes rellenar la cuadrícula manualmente.',
    };
  }

  const recordDoubtful = (val: unknown) => {
    const n = Math.round(Number(val));
    if (Number.isInteger(n) && n >= 1 && n <= safeTotal) {
      doubtfulSet.add(n);
    }
  };

  const applyAnswerEntry = (entry: unknown, fallbackIndex: number) => {
    if (entry === null || typeof entry === 'string' || typeof entry === 'number') {
      if (fallbackIndex >= 0 && fallbackIndex < safeTotal) {
        answers[fallbackIndex] = normalizeAnswerChoice(entry);
      }
      return;
    }
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const rawNum = obj.n ?? obj.number ?? obj.num ?? obj.q ?? obj.pregunta;
      const idx =
        rawNum !== undefined && Number.isFinite(Number(rawNum))
          ? Math.round(Number(rawNum)) - 1
          : fallbackIndex;
      if (idx >= 0 && idx < safeTotal) {
        const rawAns = obj.answer ?? obj.respuesta ?? obj.choice ?? obj.value ?? obj.marca ?? null;
        answers[idx] = normalizeAnswerChoice(rawAns);
        if (obj.doubtful === true || obj.dudosa === true || obj.uncertain === true) {
          doubtfulSet.add(idx + 1);
        }
      }
    }
  };

  if (Array.isArray(parsed)) {
    parsed.forEach((item, idx) => applyAnswerEntry(item, idx));
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.note === 'string' && obj.note.trim()) {
      note = obj.note.trim().slice(0, 240);
    } else if (typeof obj.observaciones === 'string' && obj.observaciones.trim()) {
      note = obj.observaciones.trim().slice(0, 240);
    }

    const rawAnswers = obj.answers ?? obj.respuestas ?? obj.items ?? obj.zona1;
    if (Array.isArray(rawAnswers)) {
      rawAnswers.forEach((item, idx) => applyAnswerEntry(item, idx));
    } else if (rawAnswers && typeof rawAnswers === 'object') {
      for (const [k, v] of Object.entries(rawAnswers as Record<string, unknown>)) {
        const num = Math.round(Number(k.replace(/[^\d]/g, '')));
        if (Number.isInteger(num) && num >= 1 && num <= safeTotal) {
          answers[num - 1] = normalizeAnswerChoice(v);
        }
      }
    } else {
      // Fallback: top-level numbered keys {"1": "A", "2": "C", ...}
      for (const [k, v] of Object.entries(obj)) {
        if (/^\d{1,3}$/.test(k)) {
          const num = Number(k);
          if (num >= 1 && num <= safeTotal) {
            answers[num - 1] = normalizeAnswerChoice(v);
          }
        }
      }
    }

    const rawDoubtful = obj.doubtful ?? obj.doubtfulNumbers ?? obj.dudosas ?? obj.uncertain;
    if (Array.isArray(rawDoubtful)) {
      rawDoubtful.forEach(recordDoubtful);
    }
  }

  const rawDetectedCount = answers.filter((a) => a !== null).length;
  return {
    answers,
    doubtfulNumbers: Array.from(doubtfulSet).sort((a, b) => a - b),
    rawDetectedCount,
    modelUsed,
    note,
  };
}

/**
 * Grades a 1..N Hoja A9 answers array against the exact PaperSimulacroPack questions.
 */
export function gradeA9AgainstSimulacro(
  answers: AnswerChoice[],
  pack: PaperSimulacroPack
): A9GradingSummary {
  const questions = pack.questions || [];
  const totalQuestions = Math.max(1, questions.length);
  let aciertos = 0;
  let fallos = 0;
  let blancas = 0;

  const failedQuestions: FailedQuestionDetail[] = [];
  const blankQuestions: BlankQuestionDetail[] = [];
  const topicBuckets = new Map<number | 'none', TopicErrorSummary>();
  const blockStats: Record<StudyBlockId, { c: number; w: number; b: number; t: number }> = {
    A: { c: 0, w: 0, b: 0, t: 0 },
    B: { c: 0, w: 0, b: 0, t: 0 },
    C: { c: 0, w: 0, b: 0, t: 0 },
  };

  for (let i = 0; i < questions.length; i += 1) {
    const q: PaperSimulacroQuestion = questions[i];
    const userAnswer = normalizeAnswerChoice(answers[i] ?? null);
    const correctAnswer: 'A' | 'B' | 'C' =
      q.correctLetter === 'B' || q.correctLetter === 'C' ? q.correctLetter : 'A';
    const bloque: StudyBlockId | null =
      q.boeBlock === 'A' || q.boeBlock === 'B' || q.boeBlock === 'C' ? q.boeBlock : null;
    const tema =
      typeof q.tema === 'number' && Number.isInteger(q.tema) && q.tema >= 1 && q.tema <= 45
        ? q.tema
        : null;

    if (bloque) {
      blockStats[bloque].t += 1;
    }

    if (userAnswer === null) {
      blancas += 1;
      if (bloque) blockStats[bloque].b += 1;
      blankQuestions.push({
        number: q.number || i + 1,
        tema,
        bloque,
        stem: String(q.enunciado || '').trim().slice(0, 320),
        correctAnswer,
      });
    } else if (userAnswer === correctAnswer) {
      aciertos += 1;
      if (bloque) blockStats[bloque].c += 1;
    } else {
      fallos += 1;
      if (bloque) blockStats[bloque].w += 1;
      const qNum = q.number || i + 1;
      failedQuestions.push({
        number: qNum,
        tema,
        bloque,
        stem: String(q.enunciado || '').trim().slice(0, 420),
        options: [
          String(q.opciones?.[0]?.texto || '').trim().slice(0, 220),
          String(q.opciones?.[1]?.texto || '').trim().slice(0, 220),
          String(q.opciones?.[2]?.texto || '').trim().slice(0, 220),
        ],
        userAnswer,
        correctAnswer,
      });

      const key: number | 'none' = tema ?? 'none';
      const existing = topicBuckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.questionNumbers.push(qNum);
      } else {
        topicBuckets.set(key, {
          tema,
          label: formatTopicShortLabel(tema),
          count: 1,
          questionNumbers: [qNum],
        });
      }
    }
  }

  const errorsByTopic = Array.from(topicBuckets.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return (a.tema ?? 999) - (b.tema ?? 999);
  });

  return {
    totalQuestions,
    aciertos,
    fallos,
    blancas,
    nota: computeSimulacroScore(aciertos, fallos, totalQuestions),
    failedQuestions,
    blankQuestions,
    errorsByTopic,
    blockStats,
  };
}

/**
 * Parses manual question number strings like "4, 12, 18-20, 65" into unique sorted numbers 1..maxNumber.
 */
export function parseQuestionNumberList(raw: string, maxNumber = 100): number[] {
  const safeMax = Math.max(1, Math.min(150, Math.round(Number(maxNumber) || 100)));
  const out = new Set<number>();
  const tokens = String(raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d{1,3})-(\d{1,3})$/);
    if (rangeMatch) {
      const start = Math.max(1, Math.min(safeMax, Number(rangeMatch[1])));
      const end = Math.max(1, Math.min(safeMax, Number(rangeMatch[2])));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let n = lo; n <= hi; n += 1) {
        out.add(n);
      }
      continue;
    }
    if (/^\d{1,3}$/.test(token)) {
      const n = Number(token);
      if (n >= 1 && n <= safeMax) {
        out.add(n);
      }
    }
  }

  return Array.from(out).sort((a, b) => a - b);
}

/**
 * Builds an AnswerChoice[] array from manually entered failed and blank question numbers
 * (every other question is set to the official correct letter). Useful when the user skips OCR.
 */
export function buildAnswersFromManualFailedAndBlank(
  failedNumbers: number[],
  blankNumbers: number[],
  pack: PaperSimulacroPack
): AnswerChoice[] {
  const failedSet = new Set(failedNumbers);
  const blankSet = new Set(blankNumbers);
  return (pack.questions || []).map((q, idx) => {
    const qNum = q.number || idx + 1;
    if (blankSet.has(qNum)) return null;
    const correct: 'A' | 'B' | 'C' =
      q.correctLetter === 'B' || q.correctLetter === 'C' ? q.correctLetter : 'A';
    if (failedSet.has(qNum)) {
      if (correct === 'A') return 'B';
      if (correct === 'B') return 'C';
      return 'A';
    }
    return correct;
  });
}

/**
 * Builds a complete CoachExamReviewDoc for Vista Preparador (?coach=) from a graded paper simulacro,
 * including the compressed Hoja A9 photo and topic error breakdown.
 */
export function buildPaperSimulacroExamReviewDoc(params: {
  examId: string;
  ownerId: string;
  shareCode: string;
  date: string;
  label: string;
  pack: PaperSimulacroPack;
  answers: AnswerChoice[];
  summary: A9GradingSummary;
  answerSheetImage?: string;
  reportId?: string;
  notes?: string;
}): CoachExamReviewDoc {
  const safeExamId = sanitizeFirestoreDocId(params.examId, 'sh');
  const items: CoachExamReviewItem[] = (params.pack.questions || [])
    .slice(0, 150)
    .map((q, idx) => {
      const correctIdx: 0 | 1 | 2 =
        q.correctIndex === 1 || q.correctIndex === 2 ? q.correctIndex : 0;
      const selectedIdx = answerChoiceToIndex(normalizeAnswerChoice(params.answers[idx] ?? null));
      return {
        n: q.number || idx + 1,
        tema:
          typeof q.tema === 'number' && Number.isInteger(q.tema) && q.tema >= 1 && q.tema <= 45
            ? q.tema
            : null,
        bloque: 'TEORIA',
        enunciado: String(q.enunciado || '').trim().slice(0, 420) || 'Pregunta sin enunciado',
        optA: String(q.opciones?.[0]?.texto || '').trim().slice(0, 200) || 'Opción A',
        optB: String(q.opciones?.[1]?.texto || '').trim().slice(0, 200) || 'Opción B',
        optC: String(q.opciones?.[2]?.texto || '').trim().slice(0, 200) || 'Opción C',
        correctIdx,
        selectedIdx,
        isDuda: false,
        retro: String(q.retroalimentacion || '').trim().slice(0, 240),
      };
    });

  return {
    examId: safeExamId,
    ownerId:
      String(params.ownerId || 'local_preview').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) ||
      'local_preview',
    shareCode: String(params.shareCode || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
    date: String(params.date || new Date().toISOString()).slice(0, 40),
    label: String(params.label || 'Simulacro Oficial CNP').trim().slice(0, 140),
    examType: params.summary.totalQuestions >= 80 ? 'SIMULACRO_100' : 'TEST_TEMA',
    total: params.summary.totalQuestions,
    correct: params.summary.aciertos,
    wrong: params.summary.fallos,
    blank: params.summary.blancas,
    score: params.summary.nota,
    scoreNoDudas: params.summary.nota,
    dudaCount: 0,
    dudaRight: 0,
    dudaWrong: 0,
    timeSpent: 0,
    items,
    ...(params.answerSheetImage ? { answerSheetImage: params.answerSheetImage } : {}),
    ...(params.summary.errorsByTopic.length > 0
      ? { errorsByTopic: params.summary.errorsByTopic.slice(0, 45) }
      : {}),
    ...(params.reportId ? { reportId: params.reportId.slice(0, 64) } : {}),
    ...(params.notes ? { notes: params.notes.trim().slice(0, 600) } : {}),
  };
}

/**
 * Sanitizes and bounds failedQuestions / blankQuestions / errorsByTopic so Firestore writes
 * always stay safely under the 1 MB document size limit even when combined with photos.
 */
export function sanitizeA9StoredDetails(input: {
  failedQuestions?: FailedQuestionDetail[];
  blankQuestions?: BlankQuestionDetail[];
  errorsByTopic?: TopicErrorSummary[];
  answerSheetImage?: string;
}): {
  failedQuestions: FailedQuestionDetail[];
  blankQuestions: BlankQuestionDetail[];
  errorsByTopic: TopicErrorSummary[];
  answerSheetImage?: string;
} {
  const failedQuestions: FailedQuestionDetail[] = Array.isArray(input.failedQuestions)
    ? input.failedQuestions
        .filter((f): f is FailedQuestionDetail => Boolean(f) && typeof f === 'object')
        .slice(0, 100)
        .map((f) => ({
          number: Math.max(1, Math.min(150, Math.round(Number(f.number) || 1))),
          tema:
            typeof f.tema === 'number' && Number.isInteger(f.tema) && f.tema >= 1 && f.tema <= 45
              ? f.tema
              : null,
          bloque:
            f.bloque === 'A' || f.bloque === 'B' || f.bloque === 'C' ? f.bloque : null,
          stem: String(f.stem || '').trim().slice(0, 380),
          options: [
            String(f.options?.[0] || '').trim().slice(0, 200),
            String(f.options?.[1] || '').trim().slice(0, 200),
            String(f.options?.[2] || '').trim().slice(0, 200),
          ],
          userAnswer:
            f.userAnswer === 'B' || f.userAnswer === 'C' ? f.userAnswer : 'A',
          correctAnswer:
            f.correctAnswer === 'B' || f.correctAnswer === 'C' ? f.correctAnswer : 'A',
        }))
    : [];

  const blankQuestions: BlankQuestionDetail[] = Array.isArray(input.blankQuestions)
    ? input.blankQuestions
        .filter((b): b is BlankQuestionDetail => Boolean(b) && typeof b === 'object')
        .slice(0, 100)
        .map((b) => ({
          number: Math.max(1, Math.min(150, Math.round(Number(b.number) || 1))),
          tema:
            typeof b.tema === 'number' && Number.isInteger(b.tema) && b.tema >= 1 && b.tema <= 45
              ? b.tema
              : null,
          bloque:
            b.bloque === 'A' || b.bloque === 'B' || b.bloque === 'C' ? b.bloque : null,
          stem: String(b.stem || '').trim().slice(0, 240),
          correctAnswer:
            b.correctAnswer === 'B' || b.correctAnswer === 'C' ? b.correctAnswer : 'A',
        }))
    : [];

  const errorsByTopic: TopicErrorSummary[] = Array.isArray(input.errorsByTopic)
    ? input.errorsByTopic
        .filter((t): t is TopicErrorSummary => Boolean(t) && typeof t === 'object')
        .slice(0, 45)
        .map((t) => ({
          tema:
            typeof t.tema === 'number' && Number.isInteger(t.tema) && t.tema >= 1 && t.tema <= 45
              ? t.tema
              : null,
          label: String(t.label || formatTopicShortLabel(t.tema ?? null)).trim().slice(0, 80),
          count: Math.max(1, Math.min(150, Math.round(Number(t.count) || 1))),
          questionNumbers: Array.isArray(t.questionNumbers)
            ? t.questionNumbers
                .map((n) => Math.round(Number(n)))
                .filter((n) => Number.isInteger(n) && n >= 1 && n <= 150)
                .slice(0, 100)
            : [],
        }))
    : [];

  const cleanImage =
    typeof input.answerSheetImage === 'string' &&
    input.answerSheetImage.startsWith('data:image/') &&
    input.answerSheetImage.length <= 320_000
      ? input.answerSheetImage
      : undefined;

  return {
    failedQuestions,
    blankQuestions,
    errorsByTopic,
    ...(cleanImage ? { answerSheetImage: cleanImage } : {}),
  };
}
