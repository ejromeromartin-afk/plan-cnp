import { TEMARIO } from '../data/studyData';
import type {
  BlockStatEntry,
  StudyBlockId,
  StudyHistoryRecord,
  StudyMode,
  StudyQuestion,
  StudyQuizConfig,
  StudyStateData,
} from '../types/study';

export function getBlockForTema(tema: number): StudyBlockId {
  const n = Math.max(1, Math.min(45, Math.round(tema) || 1));
  if (n <= 26) return 'A';
  if (n <= 37) return 'B';
  return 'C';
}

export function getTemaInfo(tema: number) {
  return TEMARIO.find((t) => t.num === tema) || TEMARIO[0];
}

export function normalizeQuestionText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Official Policía Nacional (DGP) scoring formula for 3-option multiple choice:
 * Each wrong answer subtracts 1/2 of a right answer (1 / (3 - 1)).
 * Score = max(0, round(((correct - wrong / 2) * 10 / total) * 100) / 100)
 */
export function calcDgpScore(correct: number, wrong: number, total: number): number {
  if (!total || total <= 0) return 0;
  const raw = ((correct - wrong / 2) * 10) / total;
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function shuffleArray<T>(list: T[]): T[] {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function buildStudyQuizQuestions(
  allQuestions: StudyQuestion[],
  config: StudyQuizConfig,
  state: Pick<StudyStateData, 'wrongMap' | 'favMap' | 'qStats'>
): { questions: StudyQuestion[]; label: string } {
  let pool: StudyQuestion[] = [];
  let label = 'Simulacro General CNP';

  if (config.scope === 'general') {
    const desired = config.count === 0 ? allQuestions.length : Math.min(config.count, allQuestions.length);
    const aPool = shuffleArray(allQuestions.filter((q) => q.bloque === 'A'));
    const bPool = shuffleArray(allQuestions.filter((q) => q.bloque === 'B'));
    const cPool = shuffleArray(allQuestions.filter((q) => q.bloque === 'C'));

    const targetA = Math.round(desired * 0.6);
    const targetB = Math.round(desired * 0.2);
    const targetC = Math.max(0, desired - targetA - targetB);

    const chosen: StudyQuestion[] = [
      ...aPool.slice(0, targetA),
      ...bPool.slice(0, targetB),
      ...cPool.slice(0, targetC),
    ];

    if (chosen.length < desired) {
      const chosenIds = new Set(chosen.map((q) => q.id));
      const remaining = shuffleArray(allQuestions.filter((q) => !chosenIds.has(q.id)));
      chosen.push(...remaining.slice(0, desired - chosen.length));
    }

    return {
      questions: shuffleArray(chosen),
      label: `Simulacro General (${chosen.length} preg.)`,
    };
  }

  if (config.scope === 'bloque') {
    pool = allQuestions.filter((q) => q.bloque === config.bloque);
    label = `Bloque ${config.bloque}`;
  } else if (config.scope === 'temas') {
    const selectedSet = new Set(config.temas);
    pool = allQuestions.filter((q) => selectedSet.has(q.tema));
    label =
      config.temas.length === 1
        ? `Tema ${config.temas[0]}`
        : `${config.temas.length} temas (${config.temas.slice(0, 3).map((t) => `T${t}`).join(', ')}${config.temas.length > 3 ? '...' : ''})`;
  } else if (config.scope === 'fallos') {
    pool = allQuestions.filter((q) => Boolean(state.wrongMap[q.id]));
    label = 'Repaso de Fallos';
  } else if (config.scope === 'favs') {
    pool = allQuestions.filter((q) => Boolean(state.favMap[q.id]));
    label = 'Preguntas Favoritas';
  } else if (config.scope === 'novistas') {
    pool = allQuestions.filter((q) => !(state.qStats[q.id]?.seen > 0));
    label = 'Preguntas No Vistas';
  }

  const shuffled = shuffleArray(pool);
  const sliced = config.count === 0 ? shuffled : shuffled.slice(0, config.count);
  return { questions: sliced, label };
}

export function evaluateStudyQuiz(params: {
  questions: StudyQuestion[];
  answers: Array<number | null>;
  dudas: boolean[];
  label: string;
  mode: StudyMode;
  timeSpentSec: number;
}): {
  record: StudyHistoryRecord;
  wrongIds: string[];
  correctIds: string[];
} {
  const { questions, answers, dudas, label, mode, timeSpentSec } = params;
  let correct = 0;
  let wrong = 0;
  let blank = 0;
  let dudaCount = 0;
  let dudaRight = 0;
  let dudaWrong = 0;

  const wrongIds: string[] = [];
  const correctIds: string[] = [];

  const blockStats: Record<StudyBlockId, BlockStatEntry> = {
    A: { c: 0, w: 0, b: 0, t: 0 },
    B: { c: 0, w: 0, b: 0, t: 0 },
    C: { c: 0, w: 0, b: 0, t: 0 },
  };

  questions.forEach((q, idx) => {
    const ans = answers[idx];
    const isDuda = Boolean(dudas[idx]);
    const b = blockStats[q.bloque];
    b.t += 1;

    if (ans === null || ans === undefined) {
      blank += 1;
      b.b += 1;
      return;
    }

    if (isDuda) dudaCount += 1;

    if (ans === q.correcta) {
      correct += 1;
      b.c += 1;
      correctIds.push(q.id);
      if (isDuda) dudaRight += 1;
    } else {
      wrong += 1;
      b.w += 1;
      wrongIds.push(q.id);
      if (isDuda) dudaWrong += 1;
    }
  });

  const total = questions.length;
  const score = calcDgpScore(correct, wrong, total);
  const scoreNoDudas = calcDgpScore(correct - dudaRight, wrong - dudaWrong, total);

  const record: StudyHistoryRecord = {
    id: `sh_${Date.now()}`,
    date: new Date().toISOString(),
    label: label.slice(0, 160),
    mode,
    total,
    correct,
    wrong,
    blank,
    score,
    scoreNoDudas,
    dudaCount,
    dudaRight,
    dudaWrong,
    timeSpent: Math.max(0, Math.min(36000, Math.round(timeSpentSec))),
    blockStats,
  };

  return { record, wrongIds, correctIds };
}

export interface ParsedImportPayload {
  questions: StudyQuestion[];
  backupData?: {
    cutoff?: number;
    wrongMap?: Record<string, boolean>;
    favMap?: Record<string, boolean>;
    qStats?: Record<string, { seen: number; ok: number }>;
    deletedQMap?: Record<string, boolean>;
    history?: StudyHistoryRecord[];
  };
  skipped: number;
}

function normalizeRawQuestion(
  raw: Record<string, unknown>,
  defaultSource: string,
  indexOffset: number
): StudyQuestion | null {
  const enunciado = String(
    raw.enunciado ?? raw.pregunta ?? raw.question ?? raw.texto ?? ''
  )
    .trim()
    .slice(0, 1000);
  if (enunciado.length < 5) return null;

  let opciones: string[] = [];
  if (Array.isArray(raw.opciones)) {
    opciones = raw.opciones.map((o) => String(o ?? '').trim());
  } else {
    const a = String(raw.a ?? raw.opcionA ?? raw.opA ?? '').trim();
    const b = String(raw.b ?? raw.opcionB ?? raw.opB ?? '').trim();
    const c = String(raw.c ?? raw.opcionC ?? raw.opC ?? '').trim();
    if (a && b && c) opciones = [a, b, c];
  }
  if (opciones.length < 3 || !opciones[0] || !opciones[1] || !opciones[2]) return null;

  const rawCorr = raw.correcta ?? raw.respuesta ?? raw.answer ?? 0;
  let correcta: 0 | 1 | 2 = 0;
  if (typeof rawCorr === 'number' && (rawCorr === 0 || rawCorr === 1 || rawCorr === 2)) {
    correcta = rawCorr;
  } else {
    const s = String(rawCorr).trim().toLowerCase();
    if (s === '1' || s === 'b') correcta = 1;
    else if (s === '2' || s === 'c') correcta = 2;
    else correcta = 0;
  }

  const temaNum = Math.max(1, Math.min(45, parseInt(String(raw.tema ?? 1), 10) || 1));
  const bloque = getBlockForTema(temaNum);
  const rawId = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(raw.id)
    ? raw.id
    : `imp_${Date.now()}_${indexOffset}_${Math.random().toString(36).slice(2, 6)}`;

  return {
    id: rawId,
    tema: temaNum,
    bloque,
    enunciado,
    opciones: [
      opciones[0].slice(0, 400),
      opciones[1].slice(0, 400),
      opciones[2].slice(0, 400),
    ],
    correcta,
    ref: String(raw.ref ?? raw.referencia ?? '').trim().slice(0, 160),
    exp: String(raw.exp ?? raw.explicacion ?? '').trim().slice(0, 1200),
    fuente: String(raw.fuente ?? defaultSource).trim().slice(0, 80) || defaultSource,
    ts: typeof raw.ts === 'number' && raw.ts > 0 ? raw.ts : Date.now() + indexOffset,
    isBase: false,
  };
}

/**
 * Universal parser supporting:
 * 1. Edupol full backup JSON (`{ tipo: 'cnp_full_backup', customQuestions, history, ... }`)
 * 2. Standard JSON array of questions (`[{ tema, enunciado, opciones, correcta, ref, exp }]`)
 * 3. Semicolon CSV (`tema;enunciado;opcionA;opcionB;opcionC;correcta;ref;exp`)
 */
export function parseUniversalStudyImport(
  rawText: string,
  defaultSource = 'Importación'
): ParsedImportPayload {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { questions: [], skipped: 0 };

  // Try JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;

      // Edupol full backup format
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        ((parsed as Record<string, unknown>).tipo === 'cnp_full_backup' ||
          Array.isArray((parsed as Record<string, unknown>).customQuestions) ||
          Array.isArray((parsed as Record<string, unknown>).preguntas))
      ) {
        const obj = parsed as Record<string, unknown>;
        const arr = (
          Array.isArray(obj.customQuestions)
            ? obj.customQuestions
            : Array.isArray(obj.preguntas)
            ? obj.preguntas
            : []
        ) as Array<Record<string, unknown>>;

        const questions: StudyQuestion[] = [];
        let skipped = 0;
        arr.forEach((item, i) => {
          const q = normalizeRawQuestion(item, defaultSource, i);
          if (q) questions.push(q);
          else skipped += 1;
        });

        const backupData =
          obj.tipo === 'cnp_full_backup'
            ? {
                cutoff: typeof obj.cutoff === 'number' ? obj.cutoff : undefined,
                wrongMap: (obj.wrongMap as Record<string, boolean>) || undefined,
                favMap: (obj.favMap as Record<string, boolean>) || undefined,
                qStats: (obj.qStats as Record<string, { seen: number; ok: number }>) || undefined,
                deletedQMap: (obj.deletedQMap as Record<string, boolean>) || undefined,
                history: Array.isArray(obj.history)
                  ? (obj.history as StudyHistoryRecord[])
                  : undefined,
              }
            : undefined;

        return { questions, backupData, skipped };
      }

      if (Array.isArray(parsed)) {
        const questions: StudyQuestion[] = [];
        let skipped = 0;
        parsed.forEach((item, i) => {
          if (item && typeof item === 'object') {
            const q = normalizeRawQuestion(item as Record<string, unknown>, defaultSource, i);
            if (q) questions.push(q);
            else skipped += 1;
          } else {
            skipped += 1;
          }
        });
        return { questions, skipped };
      }
    } catch {
      // Fall through to CSV parser if JSON parse fails
    }
  }

  // Semicolon-separated CSV format: tema;enunciado;A;B;C;correcta;ref;exp
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const questions: StudyQuestion[] = [];
  let skipped = 0;

  lines.forEach((line, i) => {
    const cols = line.split(';').map((c) => c.trim());
    if (cols.length < 6) {
      skipped += 1;
      return;
    }
    if (i === 0 && isNaN(parseInt(cols[0], 10)) && cols[0].toLowerCase().includes('tema')) {
      return; // Skip CSV header row
    }
    const q = normalizeRawQuestion(
      {
        tema: cols[0],
        enunciado: cols[1],
        opciones: [cols[2], cols[3], cols[4]],
        correcta: cols[5],
        ref: cols[6] || '',
        exp: cols[7] || '',
      },
      defaultSource,
      i
    );
    if (q) questions.push(q);
    else skipped += 1;
  });

  return { questions, skipped };
}

export function deduplicateQuestions(
  existing: StudyQuestion[],
  incoming: StudyQuestion[]
): { added: StudyQuestion[]; duplicates: number } {
  const seen = new Set(existing.map((q) => normalizeQuestionText(q.enunciado)));
  const added: StudyQuestion[] = [];
  let duplicates = 0;

  for (const q of incoming) {
    const norm = normalizeQuestionText(q.enunciado);
    if (!norm || seen.has(norm)) {
      duplicates += 1;
      continue;
    }
    seen.add(norm);
    added.push(q);
  }

  return { added, duplicates };
}
