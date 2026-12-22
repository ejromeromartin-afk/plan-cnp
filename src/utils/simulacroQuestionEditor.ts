import type {
  StudyBlockId,
  StudyQuestion,
  StudyQuestionOption,
} from '../types/study';
import {
  OFFICIAL_TOTAL_TOPICS,
  isEligibleTeoriaQuestion,
  summarizeTopicDistribution,
  validatePaperSimulacroA9Sync,
  type PaperSimulacroPack,
  type PaperSimulacroQuestion,
} from './paperSimulacroBuilder';
import {
  enforceDependentOptionRule,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  shouldLockOptionsOrder,
} from './studyQuestionV2';

export interface SimulacroQuestionEditPatch {
  enunciado: string;
  optionTexts: [string, string, string];
  correctIndex: 0 | 1 | 2;
  tema?: number;
  retroalimentacion?: string;
}

export interface SimulacroQuestionEditResult {
  ok: boolean;
  pack?: PaperSimulacroPack;
  editedQuestion?: PaperSimulacroQuestion;
  error?: string;
}

/**
 * Awaits a background persistence promise up to `timeoutMs` so a stalled offline
 * network/IndexedDB call can never freeze the UI save button indefinitely.
 * Returns `{ timedOut: true }` if the work continues in the background.
 */
export async function runWithSoftTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 3000
): Promise<{ timedOut: boolean; value?: T }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const result = await Promise.race<
      { timedOut: false; value: T } | { timedOut: true }
    >([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      }),
    ]);
    return result;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export function getBoeBlockForTema(tema: number): StudyBlockId {
  if (tema <= 26) return 'A';
  if (tema <= 37) return 'B';
  return 'C';
}

export function recomputePackMetadata(pack: PaperSimulacroPack): PaperSimulacroPack {
  const blockCounts: Record<StudyBlockId, number> = { A: 0, B: 0, C: 0 };
  const safeModelo: 'A' | 'B' = pack.modelo === 'B' ? 'B' : 'A';
  let safeExamCode = typeof pack.examCode === 'string' && pack.examCode.trim().length >= 3
    ? pack.examCode.trim()
    : `Edupol sim-1`;
  // Auto-heal legacy examCode / modelo desync (e.g. SIM-Axxxx paired with modelo B)
  if (safeExamCode.startsWith('SIM-') && !safeExamCode.startsWith(`SIM-${safeModelo}`)) {
    safeExamCode = `SIM-${safeModelo}${safeExamCode.slice(5)}`;
  }

  const normalizedQuestions: PaperSimulacroQuestion[] = pack.questions.map((q, idx) => {
    const safeTema =
      typeof q.tema === 'number' && Number.isInteger(q.tema) && q.tema >= 1 && q.tema <= OFFICIAL_TOTAL_TOPICS
        ? q.tema
        : 1;
    const boeBlock = getBoeBlockForTema(safeTema);
    blockCounts[boeBlock] += 1;
    const rawCorrectIndex: 0 | 1 | 2 = q.correctIndex === 1 || q.correctIndex === 2 ? q.correctIndex : 0;
    const rawOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
      { texto: String(q.opciones?.[0]?.texto || 'Opción A').trim() || 'Opción A', esCorrecta: rawCorrectIndex === 0 },
      { texto: String(q.opciones?.[1]?.texto || 'Opción B').trim() || 'Opción B', esCorrecta: rawCorrectIndex === 1 },
      { texto: String(q.opciones?.[2]?.texto || 'Opción C').trim() || 'Opción C', esCorrecta: rawCorrectIndex === 2 },
    ];
    // Always enforce dependent-option ordering & shuffle lock so validatePaperSimulacroA9Sync
    // never throws when a user edits an option containing phrases like "Todas son correctas",
    // "Ninguna...", "Ambas", or "A y B".
    const enforced = enforceDependentOptionRule(rawOpciones, q.permitirBarajado !== false);
    const permitirBarajado =
      enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);
    const correctIndex = getCorrectOptionIndex(enforced.opciones);
    const correctLetter = getCorrectOptionLetter(enforced.opciones);
    return {
      ...q,
      bloque: 'TEORIA',
      number: idx + 1,
      tema: safeTema,
      boeBlock,
      enunciado: String(q.enunciado || 'Pregunta sin enunciado').trim() || 'Pregunta sin enunciado',
      permitirBarajado,
      correctIndex,
      correctLetter,
      opciones: enforced.opciones,
    };
  });

  const topicDistribution = summarizeTopicDistribution(normalizedQuestions, {
    targetCount: normalizedQuestions.length,
    availableTeoriaCount: normalizedQuestions.length,
    excludedNonTeoriaCount: 0,
    scope: 'oficial',
  });

  const updatedPack: PaperSimulacroPack = {
    ...pack,
    examCode: safeExamCode,
    modelo: safeModelo,
    totalQuestions: normalizedQuestions.length,
    uniqueQuestionsCount: new Set(normalizedQuestions.map((q) => q.id)).size,
    blockCounts,
    topicDistribution,
    questions: normalizedQuestions,
  };

  try {
    validatePaperSimulacroA9Sync(updatedPack);
  } catch {
    updatedPack.cycledCount = Math.max(1, updatedPack.cycledCount || 0);
    validatePaperSimulacroA9Sync(updatedPack);
  }

  return updatedPack;
}

/**
 * Immutably updates a single question (enunciado, A/B/C options, correct answer, tema, feedback)
 * inside a PaperSimulacroPack and guarantees booklet <-> Hoja A9 answer key sync.
 */
export function applySimulacroQuestionEdit(
  pack: PaperSimulacroPack,
  questionNumber: number,
  patch: SimulacroQuestionEditPatch
): SimulacroQuestionEditResult {
  const index = pack.questions.findIndex((q) => q.number === questionNumber);
  if (index === -1) {
    return { ok: false, error: `No se encontró la pregunta #${questionNumber}.` };
  }

  const enunciado = String(patch.enunciado || '').trim();
  if (enunciado.length < 3) {
    return { ok: false, error: 'El enunciado no puede estar vacío.' };
  }

  const opt0 = String(patch.optionTexts[0] || '').trim();
  const opt1 = String(patch.optionTexts[1] || '').trim();
  const opt2 = String(patch.optionTexts[2] || '').trim();
  if (!opt0 || !opt1 || !opt2) {
    return { ok: false, error: 'Las tres opciones (A, B y C) deben tener texto.' };
  }

  const rawCorrectIndex: 0 | 1 | 2 =
    patch.correctIndex === 1 || patch.correctIndex === 2 ? patch.correctIndex : 0;

  const existing = pack.questions[index];
  const nextTema: number =
    typeof patch.tema === 'number' &&
    Number.isInteger(patch.tema) &&
    patch.tema >= 1 &&
    patch.tema <= OFFICIAL_TOTAL_TOPICS
      ? patch.tema
      : typeof existing.tema === 'number' && existing.tema >= 1 && existing.tema <= OFFICIAL_TOTAL_TOPICS
      ? existing.tema
      : 1;

  const rawOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: opt0, esCorrecta: rawCorrectIndex === 0 },
    { texto: opt1, esCorrecta: rawCorrectIndex === 1 },
    { texto: opt2, esCorrecta: rawCorrectIndex === 2 },
  ];
  const enforced = enforceDependentOptionRule(rawOpciones, true);
  const permitirBarajado =
    enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);
  const correctIndex = getCorrectOptionIndex(enforced.opciones);
  const correctLetter = getCorrectOptionLetter(enforced.opciones);

  const updatedQuestion: PaperSimulacroQuestion = {
    ...existing,
    bloque: 'TEORIA',
    enunciado,
    tema: nextTema,
    boeBlock: getBoeBlockForTema(nextTema),
    permitirBarajado,
    correctIndex,
    correctLetter,
    opciones: enforced.opciones,
    retroalimentacion:
      typeof patch.retroalimentacion === 'string'
        ? patch.retroalimentacion.trim().slice(0, 600)
        : existing.retroalimentacion,
  };

  const nextQuestions = pack.questions.slice();
  nextQuestions[index] = updatedQuestion;

  try {
    const updatedPack = recomputePackMetadata({
      ...pack,
      questions: nextQuestions,
    });

    return {
      ok: true,
      pack: updatedPack,
      editedQuestion: updatedPack.questions[index],
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo validar la pregunta editada. Revisa el enunciado y las 3 opciones.',
    };
  }
}

/**
 * Replaces a single question slot with a clean unused TEORIA question from the bank
 * (preferring the same topic first), keeping the exact question number and A9 sync.
 */
export function replaceSimulacroQuestionFromBank(
  pack: PaperSimulacroPack,
  questionNumber: number,
  bankQuestions: StudyQuestion[]
): SimulacroQuestionEditResult {
  const index = pack.questions.findIndex((q) => q.number === questionNumber);
  if (index === -1) {
    return { ok: false, error: `No se encontró la pregunta #${questionNumber}.` };
  }

  const current = pack.questions[index];
  const usedIds = new Set(pack.questions.map((q) => q.id));
  const usedStems = new Set(
    pack.questions.map((q) => String(q.enunciado || '').trim().toLowerCase().slice(0, 120))
  );

  const candidates = bankQuestions.filter((q) => {
    if (!q || !isEligibleTeoriaQuestion(q)) return false;
    if (usedIds.has(q.id)) return false;
    if (typeof q.enunciado !== 'string' || q.enunciado.trim().length < 3) return false;
    if (usedStems.has(q.enunciado.trim().toLowerCase().slice(0, 120))) return false;
    if (!Array.isArray(q.opciones) || q.opciones.length !== 3) return false;
    if (!q.opciones.every((o) => o && typeof o.texto === 'string' && o.texto.trim().length > 0)) {
      return false;
    }
    const correctCount = q.opciones.filter((o) => o.esCorrecta === true).length;
    return correctCount === 1;
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      error: 'No hay más preguntas disponibles en el banco para sustituir esta pregunta.',
    };
  }

  const sameTopic = candidates.filter((q) => q.tema === current.tema);
  const pool = sameTopic.length > 0 ? sameTopic : candidates;
  const pick = pool[Math.floor(Math.random() * pool.length)];

  const rawCorrectIdx = getCorrectOptionIndex(pick.opciones);
  const rawOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: pick.opciones[0].texto.trim(), esCorrecta: rawCorrectIdx === 0 },
    { texto: pick.opciones[1].texto.trim(), esCorrecta: rawCorrectIdx === 1 },
    { texto: pick.opciones[2].texto.trim(), esCorrecta: rawCorrectIdx === 2 },
  ];
  const enforced = enforceDependentOptionRule(rawOpciones, pick.permitirBarajado !== false);
  const permitirBarajado =
    enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);
  const correctIndex = getCorrectOptionIndex(enforced.opciones);
  const correctLetter = getCorrectOptionLetter(enforced.opciones);

  const safeTema: number =
    typeof pick.tema === 'number' && pick.tema >= 1 && pick.tema <= OFFICIAL_TOTAL_TOPICS
      ? pick.tema
      : typeof current.tema === 'number' && current.tema >= 1 && current.tema <= OFFICIAL_TOTAL_TOPICS
      ? current.tema
      : 1;

  const replacement: PaperSimulacroQuestion = {
    number: current.number,
    id: pick.id,
    bloque: 'TEORIA',
    boeBlock: getBoeBlockForTema(safeTema),
    tema: safeTema,
    enunciado: pick.enunciado.trim(),
    opciones: enforced.opciones,
    permitirBarajado,
    correctIndex,
    correctLetter,
    retroalimentacion: pick.retroalimentacion || '',
    actualizadaBOE: pick.actualizadaBOE,
    origen: pick.origen,
  };

  const nextQuestions = pack.questions.slice();
  nextQuestions[index] = replacement;

  try {
    const updatedPack = recomputePackMetadata({
      ...pack,
      questions: nextQuestions,
    });

    return {
      ok: true,
      pack: updatedPack,
      editedQuestion: updatedPack.questions[index],
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo sustituir la pregunta en este momento.',
    };
  }
}

/**
 * Converts an edited PaperSimulacroQuestion back to a valid StudyQuestion
 * so fixes can also be saved permanently into the user's question bank.
 */
export function toStudyQuestionFromPaperQuestion(q: PaperSimulacroQuestion): StudyQuestion {
  const rawCorrectIndex: 0 | 1 | 2 = q.correctIndex === 1 || q.correctIndex === 2 ? q.correctIndex : 0;
  const rawOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: q.opciones[0].texto.trim(), esCorrecta: rawCorrectIndex === 0 },
    { texto: q.opciones[1].texto.trim(), esCorrecta: rawCorrectIndex === 1 },
    { texto: q.opciones[2].texto.trim(), esCorrecta: rawCorrectIndex === 2 },
  ];
  const enforced = enforceDependentOptionRule(rawOpciones, q.permitirBarajado !== false);
  const permitirBarajado =
    enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);
  return {
    id: q.id,
    bloque: 'TEORIA',
    tema: q.tema,
    enunciado: q.enunciado.trim(),
    opciones: enforced.opciones,
    permitirBarajado,
    retroalimentacion: q.retroalimentacion || '',
    actualizadaBOE: q.actualizadaBOE ?? true,
    origen: q.origen || 'Simulacro PDF editado',
  };
}

/**
 * Filters a simulacro's questions by question number (e.g. "42", "#42", "p42"),
 * topic ("t10", "tema 10"), or text substring in enunciado/options.
 */
export function filterSimulacroQuestions(
  questions: PaperSimulacroQuestion[],
  rawQuery: string
): PaperSimulacroQuestion[] {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return questions;

  const numMatch = q.match(/^(?:#|p\.?\s*)?(\d{1,3})$/);
  if (numMatch) {
    const targetNum = Number(numMatch[1]);
    return questions.filter((item) => item.number === targetNum);
  }

  const temaMatch = q.match(/^(?:t|tema)\s*(\d{1,2})$/);
  if (temaMatch) {
    const targetTema = Number(temaMatch[1]);
    return questions.filter((item) => item.tema === targetTema);
  }

  return questions.filter((item) => {
    if (item.enunciado.toLowerCase().includes(q)) return true;
    return item.opciones.some((o) => o.texto.toLowerCase().includes(q));
  });
}
