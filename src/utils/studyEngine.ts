import {
  extractExactTopicNumber,
  extractExplicitTopicTagFromText,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import type {
  BlockStatEntry,
  StudyBlockId,
  StudyHistoryRecord,
  StudyMode,
  StudyQuestion,
  StudyQuestionOption,
  StudyQuizConfig,
  StudyStateData,
} from '../types/study';
import { isDriveSourceQuestion } from './driveAppsScriptBank';
import {
  OFFICIAL_MAX_PER_TOPIC,
  pickBalancedByTopic,
} from './paperSimulacroBuilder';
import { isPendingVisualFormatQuestion } from './questionInlineFormat';
import { normalizeForComparison } from './simulacroQualityFilter';
import {
  createSubconceptTracker,
  hasSubconceptConflict,
  registerSelectedSubconcept,
} from './simulacroSubconcept';
import { classifyStudyExamType } from './studyStats';
import {
  getBoeBlockForQuestion,
  getCorrectOptionIndex,
  normalizeStudyQuestionV2,
  resolveQuestionTopicNumber,
  shuffleQuestionOptionsSafe,
} from './studyQuestionV2';
import {
  classifyQuestionTopicLocally,
  classifyQuestionWithStrictHierarchy,
  isTopicVerified,
} from './topicClassifier';

export function getBlockForTema(tema: number): StudyBlockId {
  const n = Math.max(1, Math.min(45, Math.round(tema) || 1));
  if (n <= 26) return 'A';
  if (n <= 35) return 'B';
  return 'C';
}

export function getTemaInfo(tema: number) {
  if (tema === UNCLASSIFIED_TOPIC_NUMBER) {
    return {
      num: UNCLASSIFIED_TOPIC_NUMBER,
      bloque: 'A' as StudyBlockId,
      titulo: UNCLASSIFIED_TOPIC_NAME,
      norm: 'Pendiente de clasificar',
    };
  }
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
  // Always exclude visual-format-dependent questions missing inline markup,
  // and optionally restrict strictly to real Drive-synced files.
  const sourceFilter = config.sourceFilter ?? 'all';
  const eligibleBase = allQuestions.filter((q) => {
    if (isPendingVisualFormatQuestion(q)) return false;
    if (sourceFilter === 'drive' && !isDriveSourceQuestion(q)) return false;
    return true;
  });

  const driveSuffix = sourceFilter === 'drive' ? ' · Drive' : '';
  let pool: StudyQuestion[] = [];
  let label = `Simulacro General CNP${driveSuffix}`;

  if (config.scope === 'general') {
    const desired =
      config.count === 0 ? eligibleBase.length : Math.min(config.count, eligibleBase.length);

    const aPool = eligibleBase.filter((q) => getBoeBlockForQuestion(q) === 'A');
    const bPool = eligibleBase.filter((q) => getBoeBlockForQuestion(q) === 'B');
    const cPool = eligibleBase.filter((q) => getBoeBlockForQuestion(q) === 'C');

    const targetA = Math.round(desired * 0.6);
    const targetB = Math.round(desired * 0.2);
    const targetC = Math.max(0, desired - targetA - targetB);

    const rng = () => Math.random();
    const sharedUsedStems = new Set<string>();
    const subconceptTracker = createSubconceptTracker();

    // Pass 1: Official 60/20/20 proportions with max 3 per topic and anti-overlap (legal ref + lexical)
    const chosenA = pickBalancedByTopic(aPool, targetA, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    const chosenB = pickBalancedByTopic(bPool, targetB, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    const chosenC = pickBalancedByTopic(cPool, targetC, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });

    const chosen: StudyQuestion[] = [...chosenA, ...chosenB, ...chosenC];

    // Pass 2: If any block fell short, relax cap to 4 per topic while strictly avoiding legal/concept overlap
    if (chosen.length < desired) {
      const existingCounts: Record<number, number> = {};
      const usedIds = new Set<string>();
      for (const q of chosen) {
        usedIds.add(q.id);
        if (typeof q.tema === 'number') {
          existingCounts[q.tema] = (existingCounts[q.tema] || 0) + 1;
        }
      }
      const extraTeoria = pickBalancedByTopic(eligibleBase, desired - chosen.length, rng, {
        softCapPerTopic: 4,
        allowRelaxation: false,
        existingCounts,
        usedIds,
        usedStems: sharedUsedStems,
        subconceptTracker,
      });
      chosen.push(...extraTeoria);
    }

    // Pass 3: Fallback for non-TEORIA entries (if user has INGLES/PSICOTECNICOS and asked for all)
    if (chosen.length < desired) {
      const chosenIds = new Set(chosen.map((q) => q.id));
      const remaining = shuffleArray(eligibleBase.filter((q) => !chosenIds.has(q.id)));
      for (const cand of remaining) {
        if (chosen.length >= desired) break;
        const normStem = normalizeForComparison(cand.enunciado);
        if (normStem.length > 0 && sharedUsedStems.has(normStem)) continue;
        if (!hasSubconceptConflict(cand, subconceptTracker)) {
          chosen.push(cand);
          chosenIds.add(cand.id);
          if (normStem.length > 0) sharedUsedStems.add(normStem);
          registerSelectedSubconcept(subconceptTracker, cand);
        }
      }
    }

    return {
      questions: shuffleArray(chosen).map((q) => shuffleQuestionOptionsSafe(q)),
      label: `Simulacro General (${chosen.length} preg.${driveSuffix})`,
    };
  }

  if (config.scope === 'bloque') {
    pool = eligibleBase.filter((q) => getBoeBlockForQuestion(q) === config.bloque);
    label = `Bloque ${config.bloque}${driveSuffix}`;
  } else if (config.scope === 'temas') {
    const selectedTopicNumbers = config.temas
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 45);
    const selectedSet = new Set<number>(selectedTopicNumbers);
    pool = eligibleBase.filter((q) => {
      if (q.bloque !== 'TEORIA') return false;
      const exactTopicNum = resolveQuestionTopicNumber(q);
      return exactTopicNum >= 1 && exactTopicNum <= 45 && selectedSet.has(exactTopicNum);
    });
    label =
      selectedTopicNumbers.length === 1
        ? `Tema ${selectedTopicNumbers[0]}${driveSuffix}`
        : `${selectedTopicNumbers.length} temas (${selectedTopicNumbers
            .slice(0, 3)
            .map((t) => `T${t}`)
            .join(', ')}${selectedTopicNumbers.length > 3 ? '...' : ''})${driveSuffix}`;
  } else if (config.scope === 'fallos') {
    pool = eligibleBase.filter((q) => Boolean(state.wrongMap[q.id]));
    label = `Repaso de Fallos${driveSuffix}`;
  } else if (config.scope === 'favs') {
    pool = eligibleBase.filter((q) => Boolean(state.favMap[q.id]));
    label = `Preguntas Favoritas${driveSuffix}`;
  } else if (config.scope === 'novistas') {
    pool = eligibleBase.filter((q) => !(state.qStats[q.id]?.seen > 0));
    label = `Preguntas No Vistas${driveSuffix}`;
  }

  let orderedPool: StudyQuestion[];
  if (config.scope === 'temas' || config.scope === 'bloque') {
    const verified: StudyQuestion[] = [];
    const cleanUnverified: StudyQuestion[] = [];
    const suspectUnverified: StudyQuestion[] = [];
    for (const q of pool) {
      if (isTopicVerified(q)) {
        verified.push(q);
      } else if (!classifyQuestionTopicLocally(q).isSuspectForCurrentTema) {
        cleanUnverified.push(q);
      } else {
        suspectUnverified.push(q);
      }
    }
    orderedPool = [
      ...shuffleArray(verified),
      ...shuffleArray(cleanUnverified),
      ...shuffleArray(suspectUnverified),
    ];
  } else {
    orderedPool = shuffleArray(pool);
  }

  const sliced = (config.count === 0 ? orderedPool : orderedPool.slice(0, config.count)).map((q) =>
    shuffleQuestionOptionsSafe(q)
  );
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
    const boeBlock = getBoeBlockForQuestion(q);
    const b = boeBlock ? blockStats[boeBlock] : null;
    if (b) b.t += 1;

    if (ans === null || ans === undefined) {
      blank += 1;
      if (b) b.b += 1;
      return;
    }

    if (isDuda) dudaCount += 1;

    const correctIdx = getCorrectOptionIndex(q.opciones);
    if (ans === correctIdx) {
      correct += 1;
      if (b) b.c += 1;
      correctIds.push(q.id);
      if (isDuda) dudaRight += 1;
    } else {
      wrong += 1;
      if (b) b.w += 1;
      wrongIds.push(q.id);
      if (isDuda) dudaWrong += 1;
    }
  });

  const total = questions.length;
  const score = calcDgpScore(correct, wrong, total);
  const scoreNoDudas = calcDgpScore(correct - dudaRight, wrong - dudaWrong, total);
  const trimmedLabel = label.slice(0, 160);
  const examType = classifyStudyExamType({
    label: trimmedLabel,
    mode,
    total,
    score,
  });

  const record: StudyHistoryRecord = {
    id: `sh_${Date.now()}`,
    date: new Date().toISOString(),
    label: trimmedLabel,
    mode,
    examType,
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
  const enunciado = String(raw.enunciado ?? raw.pregunta ?? raw.question ?? raw.texto ?? '')
    .trim()
    .slice(0, 1000);
  if (enunciado.length < 5) return null;

  let opcionesInput: Array<string | StudyQuestionOption> = [];
  if (Array.isArray(raw.opciones)) {
    opcionesInput = raw.opciones as Array<string | StudyQuestionOption>;
  } else {
    const a = String(raw.a ?? raw.opcionA ?? raw.opA ?? '').trim();
    const b = String(raw.b ?? raw.opcionB ?? raw.opB ?? '').trim();
    const c = String(raw.c ?? raw.opcionC ?? raw.opC ?? '').trim();
    if (a && b && c) opcionesInput = [a, b, c];
  }
  if (opcionesInput.length !== 3) return null;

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

  const rawId =
    typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(raw.id)
      ? raw.id
      : `imp_${Date.now()}_${indexOffset}_${Math.random().toString(36).slice(2, 6)}`;

  const rawBloque = typeof raw.bloque === 'string' ? raw.bloque : 'TEORIA';
  const rawRef = String(raw.ref ?? raw.referencia ?? '').trim();
  const rawExp = String(raw.exp ?? raw.explicacion ?? '').trim();
  const rawRetro =
    typeof raw.retroalimentacion === 'string' ? raw.retroalimentacion : undefined;
  const rawOrigen = String(raw.origen ?? raw.fuente ?? defaultSource).trim() || defaultSource;

  // Priority 1: Explicit topic tag from raw.topicNumber / raw.tema / raw.topic / document header
  const explicitRawTopic =
    extractExactTopicNumber(raw.topicNumber) ??
    extractExactTopicNumber(raw.tema) ??
    extractExactTopicNumber(raw.topic) ??
    extractExplicitTopicTagFromText(`${rawRef} ${rawOrigen}`);

  const initialNormalized = normalizeStudyQuestionV2(
    {
      id: rawId,
      bloque: rawBloque,
      tema:
        raw.tema === null && rawBloque !== 'TEORIA'
          ? null
          : explicitRawTopic !== null && explicitRawTopic >= 1
            ? explicitRawTopic
            : UNCLASSIFIED_TOPIC_NUMBER,
      topicNumber:
        explicitRawTopic !== null && explicitRawTopic >= 1
          ? explicitRawTopic
          : UNCLASSIFIED_TOPIC_NUMBER,
      topicLocked: typeof raw.topicLocked === 'boolean' ? raw.topicLocked : undefined,
      enunciado,
      opciones: opcionesInput,
      correcta,
      permitirBarajado:
        typeof raw.permitirBarajado === 'boolean' ? raw.permitirBarajado : true,
      retroalimentacion: rawRetro,
      ref: rawRef,
      exp: rawExp,
      actualizadaBOE:
        typeof raw.actualizadaBOE === 'boolean' ? raw.actualizadaBOE : true,
      notaActualizacion:
        typeof raw.notaActualizacion === 'string' ? raw.notaActualizacion : undefined,
      origen: rawOrigen,
      ts: typeof raw.ts === 'number' && raw.ts > 0 ? raw.ts : Date.now() + indexOffset,
    },
    { defaultOrigen: defaultSource }
  );

  if (!initialNormalized) return null;

  // If no explicit valid topic tag (1..45) was provided, run Priority 2 deterministic disambiguation
  // (never defaulting to Tema 1 on uncertainty).
  if (
    initialNormalized.bloque === 'TEORIA' &&
    initialNormalized.topicLocked !== true &&
    resolveQuestionTopicNumber(initialNormalized) === UNCLASSIFIED_TOPIC_NUMBER
  ) {
    const strict = classifyQuestionWithStrictHierarchy({
      explicitTopicHint: null,
      question: initialNormalized,
    });
    return {
      ...initialNormalized,
      bloque: strict.bloque,
      tema: strict.bloque === 'TEORIA' ? strict.topicNumber : null,
      topicNumber: strict.topicNumber,
      topicName: strict.topicName,
    };
  }

  return initialNormalized;
}

/**
 * Universal parser supporting:
 * 1. Edupol full backup JSON (`{ tipo: 'cnp_full_backup', customQuestions, history, ... }`)
 * 2. Schema v2 or legacy JSON array of questions
 * 3. Semicolon CSV (`tema;enunciado;opcionA;opcionB;opcionC;correcta;ref;exp`)
 */
export function parseUniversalStudyImport(
  rawText: string,
  defaultSource = 'Importación'
): ParsedImportPayload {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { questions: [], skipped: 0 };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;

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
      return;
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

export function removeQuestionFromActiveQuiz<
  T extends {
    questions: StudyQuestion[];
    answers: Array<number | null>;
    dudas: boolean[];
    idx: number;
  }
>(quiz: T, questionId: string): T | null {
  const removeIdx = quiz.questions.findIndex((q) => q.id === questionId);
  if (removeIdx === -1) return quiz;

  const nextQuestions = quiz.questions.filter((_, i) => i !== removeIdx);
  if (nextQuestions.length === 0) return null;

  const nextAnswers = quiz.answers.filter((_, i) => i !== removeIdx);
  const nextDudas = quiz.dudas.filter((_, i) => i !== removeIdx);
  const nextIdx =
    quiz.idx > removeIdx
      ? quiz.idx - 1
      : Math.min(quiz.idx, nextQuestions.length - 1);

  return {
    ...quiz,
    questions: nextQuestions,
    answers: nextAnswers,
    dudas: nextDudas,
    idx: Math.max(0, nextIdx),
  };
}
