import type { WeeklyScheduleData } from '../types/schedule';
import type {
  BlockStatEntry,
  StudyBlockId,
  StudyHistoryRecord,
  StudyQuestionOption,
} from '../types/study';
import type { DayKey } from '../types/training';
import {
  sanitizeA9StoredDetails,
  type BlankQuestionDetail,
  type FailedQuestionDetail,
  type TopicErrorSummary,
} from './answerSheetA9';
import {
  OFFICIAL_TOTAL_TOPICS,
  summarizeTopicDistribution,
  validatePaperSimulacroA9Sync,
  type PaperSimulacroPack,
  type PaperSimulacroQuestion,
} from './paperSimulacroBuilder';
import { sanitizeFirestoreDocId } from './cloudSyncPolicy';
import {
  enforceDependentOptionRule,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  shouldLockOptionsOrder,
} from './studyQuestionV2';
import { getDayKeyFromDate } from './trainingMath';

export const OFFICIAL_PDF_SIMULACROS_LOCAL_KEY = 'plan_cnp_official_pdf_simulacros_v1';
export const SIMULACRO_REPORT_LOCAL_PREFIX = 'plan_cnp_sim_report_local_v1_';
export const SIMULACRO_ALARM_DISMISSED_KEY = 'plan_cnp_sim_alarm_dismissed_date_v1';
export const SIMULACRO_ALARM_NOTIFIED_KEY = 'plan_cnp_sim_alarm_notified_date_v1';
export const MAX_SIMULACRO_REPORT_PHOTOS = 6;
export const DEFAULT_CORRECTION_TIME = '20:00';

export type OfficialPdfSimulacroStatus = 'pendiente' | 'corregido';

export interface SimulacroCoachPrefs {
  raulPhone: string;
  raulEmail: string;
  alarmEnabled: boolean;
  defaultCorrectionTime: string; // HH:MM
}

export const DEFAULT_SIMULACRO_COACH_PREFS: SimulacroCoachPrefs = {
  raulPhone: '',
  raulEmail: '',
  alarmEnabled: false,
  defaultCorrectionTime: DEFAULT_CORRECTION_TIME,
};

export interface OfficialPdfSimulacroRecord {
  id: string;
  userId?: string;
  number: number;
  title: string;
  examCode: string;
  model: 'A' | 'B';
  scopeLabel: string;
  totalQuestions: number;
  status: OfficialPdfSimulacroStatus;
  createdAt: string; // ISO string
  updatedAt?: string;
  questionIds: string[];
  questionsJson: string;
  // Correction fields (populated once corrected)
  aciertos?: number;
  fallos?: number;
  blancas?: number;
  nota?: number;
  correctedAt?: string;
  notes?: string;
  sentToCoachAt?: string;
  reportId?: string;
  historyRecordId?: string;
  // Hoja A9 & per-question failure detail (0 €, compressed client-side)
  answerSheetImage?: string;
  failedQuestions?: FailedQuestionDetail[];
  blankQuestions?: BlankQuestionDetail[];
  errorsByTopic?: TopicErrorSummary[];
}

export interface CoachSimulacroReportDoc {
  reportId: string;
  ownerId: string;
  athleteName: string;
  title: string;
  date: string;
  model: 'A' | 'B' | 'PAPEL';
  totalQuestions: number;
  aciertos: number;
  fallos: number;
  blancas: number;
  nota: number;
  notes: string;
  photos: string[]; // compressed JPEG data URLs (max 6)
  answerSheetImage?: string; // compressed Hoja A9 JPEG (~70-110 KB)
  failedQuestions?: FailedQuestionDetail[];
  blankQuestions?: BlankQuestionDetail[];
  errorsByTopic?: TopicErrorSummary[];
}

interface CompactSimQuestion {
  n: number;
  id: string;
  t: number | null;
  b: StudyBlockId | null;
  e: string;
  o: [string, string, string];
  c: 0 | 1 | 2;
  p?: 0 | 1;
  r?: string;
}

/**
 * Official CNP Escala Básica scoring formula:
 * nota = max(0, (aciertos - fallos / 2) * 10 / total)
 */
export function computeOfficialSimulacroNota(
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

export interface SimulacroCountsValidation {
  valid: boolean;
  aciertos: number;
  fallos: number;
  blancas: number;
  nota: number;
  error: string | null;
}

export function validateAndComputeSimulacroCorrection(input: {
  aciertos: number;
  fallos: number;
  blancas?: number;
  totalQuestions?: number;
}): SimulacroCountsValidation {
  const total = Math.max(1, Math.min(150, Math.round(Number(input.totalQuestions) || 100)));
  const a = Math.round(Number(input.aciertos));
  const f = Math.round(Number(input.fallos));

  if (!Number.isFinite(a) || a < 0 || !Number.isFinite(f) || f < 0) {
    return {
      valid: false,
      aciertos: 0,
      fallos: 0,
      blancas: total,
      nota: 0,
      error: 'Aciertos y fallos deben ser números mayores o iguales a 0.',
    };
  }

  const autoBlancas = Math.max(0, total - a - f);
  const b =
    typeof input.blancas === 'number' && Number.isFinite(input.blancas)
      ? Math.round(input.blancas)
      : autoBlancas;

  if (b < 0) {
    return {
      valid: false,
      aciertos: a,
      fallos: f,
      blancas: 0,
      nota: 0,
      error: 'Las preguntas en blanco no pueden ser negativas.',
    };
  }

  if (a + f + b > total) {
    return {
      valid: false,
      aciertos: a,
      fallos: f,
      blancas: b,
      nota: 0,
      error: `La suma (${a + f + b}) no puede superar las ${total} preguntas del simulacro.`,
    };
  }

  return {
    valid: true,
    aciertos: a,
    fallos: f,
    blancas: b,
    nota: computeOfficialSimulacroNota(a, f, total),
    error: null,
  };
}

/**
 * Compact JSON serialization of a PaperSimulacroPack's 100 questions (~25-45 KB)
 * so the exact same booklet PDF and Hoja A9 answer key can be rebuilt on-demand at 0 €.
 */
export function serializePackQuestionsCompact(questions: PaperSimulacroQuestion[]): string {
  const compact: CompactSimQuestion[] = questions.slice(0, 150).map((q, idx) => ({
    n: idx + 1,
    id: String(q.id || `q_${idx + 1}`).slice(0, 80),
    t: typeof q.tema === 'number' && Number.isInteger(q.tema) ? q.tema : null,
    b: q.boeBlock === 'A' || q.boeBlock === 'B' || q.boeBlock === 'C' ? q.boeBlock : null,
    e: String(q.enunciado || '').trim().slice(0, 700),
    o: [
      String(q.opciones?.[0]?.texto || '').trim().slice(0, 320),
      String(q.opciones?.[1]?.texto || '').trim().slice(0, 320),
      String(q.opciones?.[2]?.texto || '').trim().slice(0, 320),
    ],
    c: q.correctIndex === 1 || q.correctIndex === 2 ? q.correctIndex : 0,
    ...(q.permitirBarajado === false ? { p: 0 } : {}),
    ...(q.retroalimentacion ? { r: String(q.retroalimentacion).trim().slice(0, 320) } : {}),
  }));
  return JSON.stringify(compact);
}

/**
 * Reconstructs a fully validated PaperSimulacroPack from a stored OfficialPdfSimulacroRecord.
 */
export function reconstructPaperSimulacroPack(
  record: OfficialPdfSimulacroRecord,
  candidateName = ''
): PaperSimulacroPack | null {
  try {
    const parsed = JSON.parse(record.questionsJson) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    const blockCounts: Record<StudyBlockId, number> = { A: 0, B: 0, C: 0 };
    const questions: PaperSimulacroQuestion[] = [];

    for (let idx = 0; idx < parsed.length; idx += 1) {
      const raw = parsed[idx] as Partial<CompactSimQuestion>;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.o) || raw.o.length < 3) {
        continue;
      }
      const rawCorrectIndex: 0 | 1 | 2 = raw.c === 1 || raw.c === 2 ? raw.c : 0;
      const tema =
        typeof raw.t === 'number' && Number.isInteger(raw.t) && raw.t >= 1 && raw.t <= OFFICIAL_TOTAL_TOPICS
          ? raw.t
          : 1;
      const boeBlock: StudyBlockId =
        raw.b === 'A' || raw.b === 'B' || raw.b === 'C'
          ? raw.b
          : tema <= 26
            ? 'A'
            : tema <= 37
              ? 'B'
              : 'C';
      blockCounts[boeBlock] += 1;

      const rawOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
        { texto: String(raw.o[0] || 'Opción A'), esCorrecta: rawCorrectIndex === 0 },
        { texto: String(raw.o[1] || 'Opción B'), esCorrecta: rawCorrectIndex === 1 },
        { texto: String(raw.o[2] || 'Opción C'), esCorrecta: rawCorrectIndex === 2 },
      ];
      const enforced = enforceDependentOptionRule(rawOpciones, raw.p !== 0);
      const permitirBarajado =
        enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);
      const correctIndex = getCorrectOptionIndex(enforced.opciones);
      const correctLetter = getCorrectOptionLetter(enforced.opciones);

      questions.push({
        number: questions.length + 1,
        id: String(raw.id || `sim_${record.number}_q${idx + 1}`),
        bloque: 'TEORIA',
        boeBlock,
        tema,
        enunciado: String(raw.e || 'Pregunta sin enunciado'),
        opciones: enforced.opciones,
        permitirBarajado,
        correctIndex,
        correctLetter,
        retroalimentacion: String(raw.r || ''),
        actualizadaBOE: true,
        origen: record.examCode || record.title,
      });
    }

    if (questions.length === 0) return null;

    const topicDistribution = summarizeTopicDistribution(questions, {
      targetCount: questions.length,
      availableTeoriaCount: questions.length,
      excludedNonTeoriaCount: 0,
      scope: 'oficial',
    });

    const pack: PaperSimulacroPack = {
      examCode: record.examCode || `Edupol sim-${record.number}`,
      modelo: record.model === 'B' ? 'B' : 'A',
      scopeLabel: record.scopeLabel || 'Simulacro Oficial CNP (60/20/20 · T1–T45)',
      totalQuestions: questions.length,
      uniqueQuestionsCount: questions.length,
      cycledCount: 0,
      timeMinutes: Math.max(10, Math.round(questions.length * 0.5)),
      cutoff: 5,
      candidateName,
      blockCounts,
      topicDistribution,
      questions,
    };

    // Keep cycledCount=1 fallback if historical pack originally cycled questions so validation passes cleanly
    try {
      validatePaperSimulacroA9Sync(pack);
    } catch {
      pack.cycledCount = 1;
      validatePaperSimulacroA9Sync(pack);
    }
    return pack;
  } catch {
    return null;
  }
}

export function buildOfficialPdfSimulacroRecordFromPack(params: {
  pack: PaperSimulacroPack;
  simNumber: number;
  userId?: string;
  createdAtIso?: string;
}): OfficialPdfSimulacroRecord {
  const safeNum = Math.max(1, Math.min(100000, Math.round(params.simNumber)));
  const nowIso = params.createdAtIso || new Date().toISOString();
  const simId = sanitizeFirestoreDocId(`sim_pdf_${safeNum}_${Date.now()}`, 'sim_pdf');
  return {
    id: simId,
    ...(params.userId ? { userId: params.userId } : {}),
    number: safeNum,
    title: `Simulacro Oficial #${safeNum}`,
    examCode: String(params.pack.examCode || `Edupol sim-${safeNum}`).slice(0, 40),
    model: params.pack.modelo === 'B' ? 'B' : 'A',
    scopeLabel: String(params.pack.scopeLabel || 'Simulacro Oficial CNP').slice(0, 140),
    totalQuestions: params.pack.questions.length,
    status: 'pendiente',
    createdAt: nowIso,
    updatedAt: nowIso,
    questionIds: params.pack.questions.slice(0, 150).map((q) => String(q.id).slice(0, 80)),
    questionsJson: serializePackQuestionsCompact(params.pack.questions),
  };
}

export function parseHHMMToMinutes(raw: string | undefined | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function sanitizeHHMM(raw: string | undefined | null, fallback = DEFAULT_CORRECTION_TIME): string {
  const m = typeof raw === 'string' ? raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/) : null;
  if (!m) return fallback;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export interface TodayCorrectionSlot {
  timeHHMM: string;
  minutesOfDay: number;
  source: 'schedule_correction' | 'schedule_simulacro_end' | 'default';
  blockTitle: string | null;
}

/**
 * Inspects today's active WeeklySchedule for a block matching "Simulacro" or "Corrección":
 * - Dedicated "Corrección" block (without "Simulacro"): triggers at block.start
 * - Combined "Simulacro + Corrección" or "Simulacro" block: triggers at block.end
 * - No matching block today: falls back to user's editable defaultCorrectionTime (e.g. 20:00)
 */
export function resolveTodayCorrectionTime(
  weeklySchedule: WeeklyScheduleData | null | undefined,
  dateIso: string,
  defaultCorrectionTime = DEFAULT_CORRECTION_TIME
): TodayCorrectionSlot {
  const safeDefault = sanitizeHHMM(defaultCorrectionTime, DEFAULT_CORRECTION_TIME);
  const fallbackMins = parseHHMMToMinutes(safeDefault) ?? 20 * 60;

  if (weeklySchedule && weeklySchedule.days) {
    const dayKey: DayKey = getDayKeyFromDate(dateIso);
    const blocks = Array.isArray(weeklySchedule.days[dayKey]) ? weeklySchedule.days[dayKey] : [];

    // 1. Prefer an explicit dedicated "Corrección" block (e.g. "Corrección simulacro")
    const dedicatedCorrection = blocks.find((b) => {
      const hay = `${b.title || ''} ${b.note || ''}`;
      return /correcci[oó]n/i.test(hay) && !/simulacro\s*\+/i.test(hay);
    });
    if (dedicatedCorrection) {
      const startMins = parseHHMMToMinutes(dedicatedCorrection.start);
      if (startMins !== null) {
        return {
          timeHHMM: sanitizeHHMM(dedicatedCorrection.start, safeDefault),
          minutesOfDay: startMins,
          source: 'schedule_correction',
          blockTitle: dedicatedCorrection.title || null,
        };
      }
    }

    // 2. Otherwise detect "Simulacro + Corrección" or any "Simulacro" block -> fire at its end time
    const simBlock = blocks.find((b) => {
      const hay = `${b.title || ''} ${b.note || ''}`;
      return /simulacro|correcci[oó]n/i.test(hay);
    });
    if (simBlock) {
      const endMins = parseHHMMToMinutes(simBlock.end);
      if (endMins !== null) {
        return {
          timeHHMM: sanitizeHHMM(simBlock.end, safeDefault),
          minutesOfDay: endMins,
          source: 'schedule_simulacro_end',
          blockTitle: simBlock.title || null,
        };
      }
    }
  }

  return {
    timeHHMM: safeDefault,
    minutesOfDay: fallbackMins,
    source: 'default',
    blockTitle: null,
  };
}

export function shouldTriggerCorrectionReminder(params: {
  alarmEnabled: boolean;
  nowMinutesOfDay: number;
  targetMinutesOfDay: number;
  todayIso: string;
  hasPendingSimulacro: boolean;
  lastDismissedDate: string | null;
  hasCorrectedToday?: boolean;
}): boolean {
  if (!params.alarmEnabled) return false;
  if (!params.hasPendingSimulacro) return false;
  if (params.hasCorrectedToday) return false;
  if (params.lastDismissedDate === params.todayIso) return false;
  return params.nowMinutesOfDay >= params.targetMinutesOfDay;
}

export function generateSecureReportId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `rep_${hex}`;
}

export function buildSimulacroReportUrl(reportId: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  return `${base}/?report=${encodeURIComponent(reportId)}`;
}

export function formatShortSpanishDate(isoOrDate: string): string {
  const s = String(isoOrDate || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s.slice(0, 10) || 'Hoy';
}

export function formatOfficialSimulacroRaulMessage(params: {
  title: string;
  date: string;
  aciertos: number;
  fallos: number;
  blancas: number;
  nota: number;
  notes?: string;
  errorsByTopic?: TopicErrorSummary[];
  reportUrl: string;
}): string {
  const dateLabel = formatShortSpanishDate(params.date);
  const lines = [
    `📋 Simulacro Oficial CNP — ${params.title} (${dateLabel})`,
    `✅ Aciertos: ${params.aciertos} | ❌ Fallos: ${params.fallos} | ⬜ Blancas: ${params.blancas}`,
    `🎯 Nota: ${params.nota.toFixed(2)} / 10`,
  ];
  if (Array.isArray(params.errorsByTopic) && params.errorsByTopic.length > 0) {
    const topTopics = params.errorsByTopic
      .slice(0, 4)
      .map((t) => `${t.tema !== null ? `T${t.tema}` : 'Sin tema'} (${t.count})`)
      .join(', ');
    lines.push(`📌 Temas con más fallos: ${topTopics}`);
  }
  const trimmedNotes = String(params.notes || '').trim();
  if (trimmedNotes) {
    lines.push(`📝 Observaciones: ${trimmedNotes}`);
  }
  lines.push(`📸 Hoja A9 y detalle de fallos: ${params.reportUrl}`);
  return lines.join('\n');
}

export function sanitizeWhatsAppPhoneDigits(rawPhone: string): string {
  return String(rawPhone || '').replace(/[^\d]/g, '').slice(0, 18);
}

export function buildWhatsAppDirectUrl(phone: string, message: string): string {
  const digits = sanitizeWhatsAppPhoneDigits(phone);
  const encoded = encodeURIComponent(message);
  return digits.length >= 6
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

export function buildMailtoReportUrl(email: string, title: string, message: string): string {
  const cleanEmail = String(email || '').trim();
  const subject = encodeURIComponent(`Simulacro Oficial CNP — ${title}`);
  const body = encodeURIComponent(message);
  return `mailto:${encodeURIComponent(cleanEmail)}?subject=${subject}&body=${body}`;
}

export function buildStudyHistoryRecordFromPaperCorrection(params: {
  recordId?: string;
  title: string;
  dateIso: string;
  totalQuestions: number;
  aciertos: number;
  fallos: number;
  blancas: number;
  nota: number;
  reportId?: string;
  blockStats?: Record<StudyBlockId, BlockStatEntry>;
}): StudyHistoryRecord {
  const id = sanitizeFirestoreDocId(
    params.recordId || `sh_pdfsim_${Date.now()}`,
    'sh'
  );
  return {
    id,
    date: params.dateIso,
    label: `${params.title} (${params.totalQuestions} preg. PDF)`,
    mode: 'simulacro',
    examType: params.totalQuestions >= 80 ? 'SIMULACRO_100' : 'TEST_TEMA',
    total: params.totalQuestions,
    correct: params.aciertos,
    wrong: params.fallos,
    blank: params.blancas,
    score: params.nota,
    scoreNoDudas: params.nota,
    dudaCount: 0,
    dudaRight: 0,
    dudaWrong: 0,
    timeSpent: 0,
    blockStats: params.blockStats ?? {
      A: { c: 0, w: 0, b: 0, t: 0 },
      B: { c: 0, w: 0, b: 0, t: 0 },
      C: { c: 0, w: 0, b: 0, t: 0 },
    },
    ...(params.reportId ? { reportId: params.reportId } : {}),
  };
}

export function sanitizeSimulacroCoachPrefs(raw: unknown): SimulacroCoachPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SIMULACRO_COACH_PREFS };
  const obj = raw as Partial<SimulacroCoachPrefs>;
  return {
    raulPhone: typeof obj.raulPhone === 'string' ? obj.raulPhone.trim().slice(0, 30) : '',
    raulEmail: typeof obj.raulEmail === 'string' ? obj.raulEmail.trim().slice(0, 120) : '',
    alarmEnabled: Boolean(obj.alarmEnabled),
    defaultCorrectionTime: sanitizeHHMM(obj.defaultCorrectionTime, DEFAULT_CORRECTION_TIME),
  };
}

export function saveLocalOfficialSimulacros(list: OfficialPdfSimulacroRecord[]): void {
  try {
    window.localStorage.setItem(OFFICIAL_PDF_SIMULACROS_LOCAL_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    // Ignore localStorage quota limits gracefully
  }
}

export function loadLocalOfficialSimulacros(): OfficialPdfSimulacroRecord[] {
  try {
    const raw = window.localStorage.getItem(OFFICIAL_PDF_SIMULACROS_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfficialPdfSimulacroRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.number === 'number' &&
        typeof item.questionsJson === 'string'
    );
  } catch {
    return [];
  }
}

export function saveLocalSimulacroReport(report: CoachSimulacroReportDoc): void {
  try {
    window.localStorage.setItem(
      `${SIMULACRO_REPORT_LOCAL_PREFIX}${report.reportId}`,
      JSON.stringify(report)
    );
  } catch {
    // Ignore quota limits
  }
}

export function loadLocalSimulacroReport(reportId: string): CoachSimulacroReportDoc | null {
  if (!reportId) return null;
  try {
    const raw = window.localStorage.getItem(`${SIMULACRO_REPORT_LOCAL_PREFIX}${reportId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CoachSimulacroReportDoc>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.reportId !== 'string') return null;
    const a9Details = sanitizeA9StoredDetails({
      answerSheetImage: typeof parsed.answerSheetImage === 'string' ? parsed.answerSheetImage : undefined,
      failedQuestions: parsed.failedQuestions,
      blankQuestions: parsed.blankQuestions,
      errorsByTopic: parsed.errorsByTopic,
    });
    return {
      reportId: parsed.reportId,
      ownerId: String(parsed.ownerId || 'local_preview'),
      athleteName: String(parsed.athleteName || 'Opositor CNP'),
      title: String(parsed.title || 'Simulacro Oficial CNP'),
      date: String(parsed.date || ''),
      model: parsed.model === 'B' || parsed.model === 'PAPEL' ? parsed.model : 'A',
      totalQuestions: Math.max(1, Math.round(Number(parsed.totalQuestions) || 100)),
      aciertos: Math.max(0, Math.round(Number(parsed.aciertos) || 0)),
      fallos: Math.max(0, Math.round(Number(parsed.fallos) || 0)),
      blancas: Math.max(0, Math.round(Number(parsed.blancas) || 0)),
      nota: Math.max(0, Math.min(10, Number(parsed.nota) || 0)),
      notes: String(parsed.notes || ''),
      photos: Array.isArray(parsed.photos)
        ? parsed.photos.filter((p): p is string => typeof p === 'string').slice(0, MAX_SIMULACRO_REPORT_PHOTOS)
        : [],
      ...(a9Details.answerSheetImage ? { answerSheetImage: a9Details.answerSheetImage } : {}),
      ...(a9Details.failedQuestions.length > 0 ? { failedQuestions: a9Details.failedQuestions } : {}),
      ...(a9Details.blankQuestions.length > 0 ? { blankQuestions: a9Details.blankQuestions } : {}),
      ...(a9Details.errorsByTopic.length > 0 ? { errorsByTopic: a9Details.errorsByTopic } : {}),
    };
  } catch {
    return null;
  }
}
