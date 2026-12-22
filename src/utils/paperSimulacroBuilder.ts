import type {
  StudyBlockId,
  StudyQuestion,
  StudyQuestionBlock,
  StudyQuestionOption,
  StudySourceFilter,
  StudyStateData,
} from '../types/study';
import { isDriveSourceQuestion } from './driveAppsScriptBank';
import {
  deduplicateQuestionsByStem,
  filterAndSanitizeQuestions,
  normalizeForComparison,
  type DeterministicFilterResult,
  type SimulacroVerificationReport,
} from './simulacroQualityFilter';
import {
  enforceDependentOptionRule,
  getBoeBlockForQuestion,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  hasDependentOptionPhrase,
  shouldLockOptionsOrder,
  shuffleQuestionOptionsSafe,
} from './studyQuestionV2';
import { getA9Zona1BubblePosition } from './officialA9Layout';
import {
  createSubconceptTracker,
  hasSubconceptConflict,
  registerSelectedSubconcept,
  type SubconceptTracker,
} from './simulacroSubconcept';
import { formatEdupolSimCode } from './printableSimCounter';

export type PaperSimulacroScope =
  | 'oficial'
  | 'custom'
  | 'fallos'
  | 'bloqueA'
  | 'bloqueB'
  | 'bloqueC';
export type PaperSimulacroLayout = 'two_column' | 'one_column';

export const OFFICIAL_TOTAL_TOPICS = 45;
export const OFFICIAL_MAX_PER_TOPIC = 3;
export const ARMAS_BALISTICA_TEMA = 42;
export const ARMAS_BALISTICA_HARD_MAX = 4;

export interface PaperSimulacroOptions {
  count?: number;
  scope?: PaperSimulacroScope;
  sourceFilter?: StudySourceFilter;
  shuffleOptions?: boolean;
  modelo?: 'A' | 'B';
  simNumber?: number;
  examCode?: string;
  candidateName?: string;
  cutoff?: number;
  seed?: number;
  verificationReport?: SimulacroVerificationReport;
}

export interface TopicDistributionSummary {
  distinctTopicsCount: number;
  totalOfficialTopics: number;
  maxPerTopic: number;
  maxTopicNumber: number | null;
  armasCount: number;
  perTopicCounts: Record<number, number>;
  excludedNonTeoriaCount: number;
  availableTeoriaCount: number;
  exceededOfficialCap: boolean;
  insufficientTeoriaPool: boolean;
  warningMessage: string | null;
}

export interface PaperSimulacroQuestion {
  number: number;
  id: string;
  bloque: StudyQuestionBlock;
  boeBlock: StudyBlockId | null;
  tema: number | null;
  enunciado: string;
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  correctIndex: 0 | 1 | 2;
  correctLetter: 'A' | 'B' | 'C';
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  origen: string;
}

export interface PaperSimulacroPack {
  examCode: string;
  modelo: 'A' | 'B';
  scopeLabel: string;
  totalQuestions: number;
  uniqueQuestionsCount: number;
  cycledCount: number;
  timeMinutes: number;
  cutoff: number;
  candidateName: string;
  blockCounts: Record<StudyBlockId, number>;
  topicDistribution: TopicDistributionSummary;
  questions: PaperSimulacroQuestion[];
  verificationReport?: SimulacroVerificationReport;
}

export interface PaperSimulacroCandidateSelection {
  selected: StudyQuestion[];
  reservePool: StudyQuestion[];
  allCleanQuestions: StudyQuestion[];
  filterResult: DeterministicFilterResult;
  topicDistribution: TopicDistributionSummary;
  targetCount: number;
  scope: PaperSimulacroScope;
  modelo: 'A' | 'B';
}

function createRng(seed?: number): () => number {
  if (typeof seed !== 'number') return () => Math.random();
  let state = (seed >>> 0) || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const SCOPE_LABELS: Record<PaperSimulacroScope, string> = {
  oficial: 'Simulacro Oficial CNP (60/20/20 · T1–T45)',
  custom: 'Banco completo aleatorio (sin cuotas 60/20/20)',
  fallos: 'Simulacro de Refuerzo de Fallos activos',
  bloqueA: 'Monográfico Bloque A · Ciencias Jurídicas (T1–T26)',
  bloqueB: 'Monográfico Bloque B · Ciencias Sociales (T27–T37)',
  bloqueC: 'Monográfico Bloque C · Técnico-Científicas (T38–T45)',
};

/**
 * Strict guard: a Conocimientos (Teoría) simulacro MUST only include
 * questions with bloque === "TEORIA" and an official topic 1..45.
 */
export function isEligibleTeoriaQuestion(q: StudyQuestion): boolean {
  return (
    q.bloque === 'TEORIA' &&
    typeof q.tema === 'number' &&
    Number.isInteger(q.tema) &&
    q.tema >= 1 &&
    q.tema <= OFFICIAL_TOTAL_TOPICS
  );
}

/**
 * Checks whether a question belongs to Armas/Balística (Tema 42 in official CNP syllabus).
 */
export function isArmasBalisticaTopic(tema: number | null | undefined): boolean {
  return tema === ARMAS_BALISTICA_TEMA;
}

/**
 * Computes topic coverage, max questions in any single topic, Armas/Balística count,
 * and a concise Spanish pre-export warning whenever the bank cannot reach targetCount
 * respecting the official cap of 3 questions per topic (1..45).
 */
export function summarizeTopicDistribution(
  questions: Array<{ tema: number | null }>,
  options: {
    targetCount: number;
    availableTeoriaCount: number;
    excludedNonTeoriaCount: number;
    scope: PaperSimulacroScope;
  }
): TopicDistributionSummary {
  const perTopicCounts: Record<number, number> = {};
  for (const q of questions) {
    if (typeof q.tema === 'number' && q.tema >= 1 && q.tema <= OFFICIAL_TOTAL_TOPICS) {
      perTopicCounts[q.tema] = (perTopicCounts[q.tema] || 0) + 1;
    }
  }

  const topicKeys = Object.keys(perTopicCounts).map(Number);
  const distinctTopicsCount = topicKeys.length;
  let maxPerTopic = 0;
  let maxTopicNumber: number | null = null;
  for (const t of topicKeys) {
    const c = perTopicCounts[t];
    if (c > maxPerTopic) {
      maxPerTopic = c;
      maxTopicNumber = t;
    }
  }

  const armasCount = perTopicCounts[ARMAS_BALISTICA_TEMA] || 0;
  const insufficientTeoriaPool = options.availableTeoriaCount < options.targetCount;
  const isFullSyllabusScope = options.scope === 'oficial' || options.scope === 'custom';
  const exceededOfficialCap =
    isFullSyllabusScope &&
    (maxPerTopic > OFFICIAL_MAX_PER_TOPIC || insufficientTeoriaPool);

  let warningMessage: string | null = null;
  if (options.availableTeoriaCount === 0) {
    warningMessage =
      'No hay preguntas de Teoría (Temas 1–45) válidas en el banco. Importa preguntas de Teoría antes de generar el PDF.';
  } else if (exceededOfficialCap) {
    const maxTopicTag = maxTopicNumber !== null ? ` (Tema ${maxTopicNumber})` : '';
    const extraPoolNote = insufficientTeoriaPool
      ? ` Solo hay ${options.availableTeoriaCount} preguntas únicas de Teoría disponibles.`
      : '';
    warningMessage =
      `Reparto homogéneo ampliado: el banco aún no cubre ${options.targetCount} preguntas con el tope de ${OFFICIAL_MAX_PER_TOPIC} por tema. ` +
      `Se cubren ${distinctTopicsCount} de ${OFFICIAL_TOTAL_TOPICS} temas distintos con un máximo de ${maxPerTopic} preguntas en un mismo tema${maxTopicTag}.${extraPoolNote}`;
  }

  return {
    distinctTopicsCount,
    totalOfficialTopics: OFFICIAL_TOTAL_TOPICS,
    maxPerTopic,
    maxTopicNumber,
    armasCount,
    perTopicCounts,
    excludedNonTeoriaCount: options.excludedNonTeoriaCount,
    availableTeoriaCount: options.availableTeoriaCount,
    exceededOfficialCap,
    insufficientTeoriaPool,
    warningMessage,
  };
}

/**
 * Balanced round-robin topic selector with conceptual variety:
 * - Pass 1: pulls at most 1 question per topic per round up to `softCapPerTopic` (default 3),
 *   strictly avoiding any question that evaluates the same subconcept as an already-picked one.
 * - Pass 2 (only if `allowRelaxation` is true and target not met): continues round-robin
 *   homogeneously across remaining topics while keeping Armas/Balística (Tema 42) strictly
 *   at <= 4 and avoiding subconcept collisions first; only falls back to colliding questions
 *   if the bank has fewer distinct-subconcept questions than `targetCount`.
 */
export function pickBalancedByTopic(
  pool: StudyQuestion[],
  targetCount: number,
  rng: () => number,
  options: {
    softCapPerTopic?: number;
    allowRelaxation?: boolean;
    existingCounts?: Record<number, number>;
    usedIds?: Set<string>;
    usedStems?: Set<string>;
    subconceptTracker?: SubconceptTracker;
  } = {}
): StudyQuestion[] {
  if (targetCount <= 0 || pool.length === 0) return [];

  const softCap = options.softCapPerTopic ?? OFFICIAL_MAX_PER_TOPIC;
  const allowRelaxation = options.allowRelaxation ?? false;
  const counts: Record<number, number> = { ...(options.existingCounts || {}) };
  const usedIds = new Set<string>(options.usedIds || []);
  const usedStems = options.usedStems ?? new Set<string>();
  const tracker = options.subconceptTracker ?? createSubconceptTracker();

  // Bucket unused pool questions by topic 1..45 with shuffled question order inside each topic
  // Also deduplicate by normalized stem upfront so identical stems with different IDs never enter
  const seenBucketStems = new Set<string>(usedStems);
  const buckets = new Map<number, StudyQuestion[]>();
  for (const q of pool) {
    if (usedIds.has(q.id)) continue;
    if (!isEligibleTeoriaQuestion(q)) continue;
    const normStem = normalizeForComparison(q.enunciado);
    if (normStem.length > 0 && seenBucketStems.has(normStem)) continue;
    if (normStem.length > 0) seenBucketStems.add(normStem);
    const t = q.tema as number;
    const list = buckets.get(t);
    if (list) list.push(q);
    else buckets.set(t, [q]);
  }

  for (const [t, list] of buckets.entries()) {
    buckets.set(t, shuffleWithRng(list, rng));
  }

  const picked: StudyQuestion[] = [];
  const takeFromTopic = (t: number, allowSubconceptCollision: boolean): boolean => {
    const list = buckets.get(t);
    if (!list || list.length === 0) return false;

    let chosenIdx = -1;
    for (let idx = list.length - 1; idx >= 0; idx -= 1) {
      const cand = list[idx];
      const normStem = normalizeForComparison(cand.enunciado);
      if (normStem.length > 0 && usedStems.has(normStem)) continue;
      if (allowSubconceptCollision || !hasSubconceptConflict(cand, tracker)) {
        chosenIdx = idx;
        break;
      }
    }

    if (chosenIdx === -1) return false;

    const [q] = list.splice(chosenIdx, 1);
    picked.push(q);
    usedIds.add(q.id);
    const pickedNormStem = normalizeForComparison(q.enunciado);
    if (pickedNormStem.length > 0) usedStems.add(pickedNormStem);
    registerSelectedSubconcept(tracker, q);
    counts[t] = (counts[t] || 0) + 1;
    if (list.length === 0) buckets.delete(t);
    return true;
  };

  const hasNonConflictingInTopic = (t: number): boolean => {
    const list = buckets.get(t);
    if (!list || list.length === 0) return false;
    return list.some((q) => {
      const norm = normalizeForComparison(q.enunciado);
      if (norm.length > 0 && usedStems.has(norm)) return false;
      return !hasSubconceptConflict(q, tracker);
    });
  };

  // Phase 1: Round-robin up to softCap (3 per topic), strictly distinct subconcepts
  while (picked.length < targetCount) {
    const eligibleTopics = Array.from(buckets.keys()).filter(
      (t) => (counts[t] || 0) < softCap && hasNonConflictingInTopic(t)
    );
    if (eligibleTopics.length === 0) break;

    eligibleTopics.sort((a, b) => (counts[a] || 0) - (counts[b] || 0));
    const minCount = counts[eligibleTopics[0]] || 0;
    const tiedLowest = shuffleWithRng(
      eligibleTopics.filter((t) => (counts[t] || 0) === minCount),
      rng
    );

    let progressed = false;
    for (const t of tiedLowest) {
      if (picked.length >= targetCount) break;
      if (takeFromTopic(t, false)) progressed = true;
    }
    if (!progressed) break;
  }

  // Phase 2A: Homogeneous relaxation still preferring distinct subconcepts (T42 <= 4)
  if (allowRelaxation && picked.length < targetCount) {
    while (picked.length < targetCount && buckets.size > 0) {
      const remainingTopics = Array.from(buckets.keys()).filter(hasNonConflictingInTopic);
      if (remainingTopics.length === 0) break;
      const nonArmasOrUnderHardCap = remainingTopics.filter(
        (t) => !isArmasBalisticaTopic(t) || (counts[t] || 0) < ARMAS_BALISTICA_HARD_MAX
      );
      const candidates =
        nonArmasOrUnderHardCap.length > 0 ? nonArmasOrUnderHardCap : remainingTopics;

      candidates.sort((a, b) => (counts[a] || 0) - (counts[b] || 0));
      const minCount = counts[candidates[0]] || 0;
      const tiedLowest = shuffleWithRng(
        candidates.filter((t) => (counts[t] || 0) === minCount),
        rng
      );

      let progressed = false;
      for (const t of tiedLowest) {
        if (picked.length >= targetCount) break;
        if (takeFromTopic(t, false)) progressed = true;
      }
      if (!progressed) break;
    }
  }

  // Phase 2B: Last-resort fallback ONLY if distinct subconcepts across the entire bank < targetCount
  if (allowRelaxation && picked.length < targetCount) {
    while (picked.length < targetCount && buckets.size > 0) {
      const remainingTopics = Array.from(buckets.keys());
      const nonArmasOrUnderHardCap = remainingTopics.filter(
        (t) => !isArmasBalisticaTopic(t) || (counts[t] || 0) < ARMAS_BALISTICA_HARD_MAX
      );
      const candidates =
        nonArmasOrUnderHardCap.length > 0 ? nonArmasOrUnderHardCap : remainingTopics;

      candidates.sort((a, b) => (counts[a] || 0) - (counts[b] || 0));
      const minCount = counts[candidates[0]] || 0;
      const tiedLowest = shuffleWithRng(
        candidates.filter((t) => (counts[t] || 0) === minCount),
        rng
      );

      let progressed = false;
      for (const t of tiedLowest) {
        if (picked.length >= targetCount) break;
        if (takeFromTopic(t, true)) progressed = true;
      }
      if (!progressed) break;
    }
  }

  return picked;
}

/**
 * Pre-export 1-to-1 sync validator between the finalized question array and the solved Hoja A9.
 * Throws immediately if ANY question violates Schema v2, includes non-TEORIA content in a
 * theory exam, violates dependent-option pinning, mismatches model letter, or has a mismatch
 * between opciones[i].esCorrecta === true and the letter/bubble plotted on Hoja A9.
 */
export function validatePaperSimulacroA9Sync(pack: PaperSimulacroPack): {
  valid: true;
  checkedQuestions: number;
  answerKey: Array<{ number: number; letter: 'A' | 'B' | 'C'; correctText: string }>;
} {
  if (!pack || !Array.isArray(pack.questions) || pack.questions.length === 0) {
    throw new Error('No se puede generar el simulacro: no hay preguntas válidas en el paquete.');
  }

  if (pack.modelo !== 'A' && pack.modelo !== 'B') {
    throw new Error(`Modelo de examen inválido ("${String(pack.modelo)}"). Debe ser A o B.`);
  }

  const trimmedCode = typeof pack.examCode === 'string' ? pack.examCode.trim() : '';
  if (trimmedCode.length < 3) {
    throw new Error('Código de simulacro inválido o vacío.');
  }
  if (trimmedCode.startsWith('SIM-') && !trimmedCode.startsWith(`SIM-${pack.modelo}`)) {
    throw new Error(
      `Desincronización de modelo entre código (${pack.examCode}) y modelo (${pack.modelo}).`
    );
  }

  const answerKey: Array<{ number: number; letter: 'A' | 'B' | 'C'; correctText: string }> = [];
  const seenNormalizedStems = new Set<string>();

  for (let i = 0; i < pack.questions.length; i += 1) {
    const q = pack.questions[i];
    const expectedNum = i + 1;

    if (pack.cycledCount === 0) {
      const normStem = normalizeForComparison(q.enunciado);
      if (normStem.length > 0 && seenNormalizedStems.has(normStem)) {
        throw new Error(
          `Pregunta duplicada detectada en el simulacro (#${expectedNum}, id=${q.id}).`
        );
      }
      if (normStem.length > 0) seenNormalizedStems.add(normStem);
    }

    if (q.number !== expectedNum) {
      throw new Error(
        `Desincronización de numeración en pregunta #${expectedNum} (recibido ${q.number}).`
      );
    }

    if (q.bloque !== 'TEORIA') {
      throw new Error(
        `Pregunta #${q.number} (${q.id}) pertenece al bloque "${q.bloque}" y no puede incluirse en un Simulacro de Conocimientos (TEORIA).`
      );
    }

    if (!Array.isArray(q.opciones) || q.opciones.length !== 3) {
      throw new Error(`Pregunta #${q.number} (${q.id}) no tiene exactamente 3 opciones.`);
    }

    const derivedIndex = getCorrectOptionIndex(q.opciones);
    const derivedLetter = getCorrectOptionLetter(q.opciones);

    if (q.correctIndex !== derivedIndex || q.correctLetter !== derivedLetter) {
      throw new Error(
        `Desincronización Cuadernillo ↔ Hoja A9 en pregunta #${q.number} (${q.id}): ` +
          `correctIndex=${q.correctIndex}/${derivedIndex}, correctLetter=${q.correctLetter}/${derivedLetter}.`
      );
    }

    if (!q.opciones[q.correctIndex]?.esCorrecta) {
      throw new Error(
        `La opción marcada en Hoja A9 (${q.correctLetter}) no coincide con esCorrecta=true en pregunta #${q.number}.`
      );
    }

    // Verify dependent-option rule: any dependent option MUST have permitirBarajado=false AND sit at index 2 (c))
    const dependentIndices = q.opciones
      .map((opt, idx) => (hasDependentOptionPhrase(opt.texto) ? idx : -1))
      .filter((idx) => idx !== -1);

    if (dependentIndices.length > 0) {
      if (q.permitirBarajado !== false) {
        throw new Error(
          `Pregunta #${q.number} (${q.id}) contiene opción dependiente pero permitirBarajado no es false.`
        );
      }
      if (!dependentIndices.includes(2)) {
        throw new Error(
          `Pregunta #${q.number} (${q.id}) contiene opción dependiente fuera de la posición c).`
        );
      }
    }

    // Verify exact Hoja A9 ZONA 1 coordinate for questions 1..100
    if (q.number >= 1 && q.number <= 100) {
      const bubble = getA9Zona1BubblePosition(q.number, derivedLetter);
      if (
        !Number.isFinite(bubble.x) ||
        !Number.isFinite(bubble.y) ||
        !Number.isFinite(bubble.radius) ||
        bubble.radius <= 0
      ) {
        throw new Error(
          `Coordenada de burbuja Hoja A9 inválida para pregunta #${q.number} (${derivedLetter}).`
        );
      }
    }

    answerKey.push({
      number: q.number,
      letter: derivedLetter,
      correctText: q.opciones[derivedIndex].texto,
    });
  }

  return {
    valid: true,
    checkedQuestions: pack.questions.length,
    answerKey,
  };
}

/**
 * Stage 1: Deterministically filters strictly for bloque === "TEORIA" (Temas 1..45),
 * sanitizes, deduplicates, and selects candidate questions with balanced 1..45 topic
 * distribution (max 3 per topic, max 4 Armas/Balística T42) plus an unused TEORIA reserve pool.
 */
export function selectPaperSimulacroCandidates(
  allQuestions: StudyQuestion[],
  studyState: StudyStateData,
  options: PaperSimulacroOptions = {}
): PaperSimulacroCandidateSelection {
  const rng = createRng(options.seed);
  const targetCount = Math.max(10, Math.min(150, Math.round(options.count ?? 100)));
  const scope: PaperSimulacroScope = options.scope ?? 'oficial';
  const sourceFilter: StudySourceFilter = options.sourceFilter ?? 'all';
  const modelo: 'A' | 'B' = options.modelo ?? 'A';

  const sourceScopedQuestions =
    sourceFilter === 'drive'
      ? allQuestions.filter((q) => isDriveSourceQuestion(q))
      : allQuestions;

  const filterResult = filterAndSanitizeQuestions(sourceScopedQuestions);
  const cleanAllRaw = filterResult.cleanQuestions;

  // Strict TEORIA-only filter: NEVER allow INGLES or PSICOTECNICOS in Conocimientos simulacros
  const cleanTeoria = cleanAllRaw.filter(isEligibleTeoriaQuestion);
  const excludedNonTeoriaCount = cleanAllRaw.length - cleanTeoria.length;

  let pool = cleanTeoria.slice();
  if (scope === 'fallos') {
    const wrongs = pool.filter((q) => Boolean(studyState.wrongMap[q.id]));
    if (wrongs.length > 0) pool = wrongs;
  } else if (scope === 'bloqueA') {
    pool = pool.filter((q) => getBoeBlockForQuestion(q) === 'A');
  } else if (scope === 'bloqueB') {
    pool = pool.filter((q) => getBoeBlockForQuestion(q) === 'B');
  } else if (scope === 'bloqueC') {
    pool = pool.filter((q) => getBoeBlockForQuestion(q) === 'C');
  }

  if (pool.length === 0) {
    pool = cleanTeoria.slice();
  }

  let selected: StudyQuestion[] = [];
  const subconceptTracker = createSubconceptTracker();
  const sharedUsedStems = new Set<string>();

  if (scope === 'oficial') {
    const targetA = Math.round(targetCount * 0.6);
    const targetB = Math.round(targetCount * 0.2);
    const targetC = Math.max(0, targetCount - targetA - targetB);

    const poolA = pool.filter((q) => getBoeBlockForQuestion(q) === 'A');
    const poolB = pool.filter((q) => getBoeBlockForQuestion(q) === 'B');
    const poolC = pool.filter((q) => getBoeBlockForQuestion(q) === 'C');

    // Pass 1: Official 60/20/20 balanced across topics 1..45 respecting cap <= 3 per topic & distinct subconcepts
    const chosenA = pickBalancedByTopic(poolA, targetA, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    const chosenB = pickBalancedByTopic(poolB, targetB, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    const chosenC = pickBalancedByTopic(poolC, targetC, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: false,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    selected = [...chosenA, ...chosenB, ...chosenC];

    // Pass 2: If any block fell short of its 60/20/20 target, fill remaining slots across
    // all TEORIA topics first still respecting cap <= 3 & subconcept variety, then relaxing homogeneously (T42 <= 4).
    if (selected.length < targetCount) {
      const existingCounts: Record<number, number> = {};
      const usedIds = new Set<string>();
      for (const q of selected) {
        usedIds.add(q.id);
        if (typeof q.tema === 'number') {
          existingCounts[q.tema] = (existingCounts[q.tema] || 0) + 1;
        }
      }
      const extra = pickBalancedByTopic(pool, targetCount - selected.length, rng, {
        softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
        allowRelaxation: true,
        existingCounts,
        usedIds,
        usedStems: sharedUsedStems,
        subconceptTracker,
      });
      selected = [...selected, ...extra];
    }

    selected = shuffleWithRng(selected, rng);
  } else {
    selected = pickBalancedByTopic(pool, targetCount, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: true,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    selected = shuffleWithRng(selected, rng);
  }

  // If a filtered sub-scope (e.g. fallos or single block) had fewer questions than targetCount,
  // fill remaining unique slots homogeneously from the clean TEORIA pool (never non-TEORIA)
  if (selected.length < targetCount && cleanTeoria.length > selected.length) {
    const existingCounts: Record<number, number> = {};
    const usedIds = new Set<string>();
    for (const q of selected) {
      usedIds.add(q.id);
      if (typeof q.tema === 'number') {
        existingCounts[q.tema] = (existingCounts[q.tema] || 0) + 1;
      }
    }
    const extraUnique = pickBalancedByTopic(cleanTeoria, targetCount - selected.length, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: true,
      existingCounts,
      usedIds,
      usedStems: sharedUsedStems,
      subconceptTracker,
    });
    selected = [...selected, ...extraUnique];
  }

  const selectedIds = new Set(selected.map((q) => q.id));
  const reservePool = shuffleWithRng(
    cleanTeoria.filter((q) => {
      if (selectedIds.has(q.id)) return false;
      const norm = normalizeForComparison(q.enunciado);
      return !(norm.length > 0 && sharedUsedStems.has(norm));
    }),
    rng
  );

  // Predict final padded distribution (including homogeneous cycling if cleanTeoria < targetCount)
  const previewDistributionList = buildPaddedPreviewList(selected, cleanTeoria, targetCount, rng);
  const topicDistribution = summarizeTopicDistribution(previewDistributionList, {
    targetCount,
    availableTeoriaCount: cleanTeoria.length,
    excludedNonTeoriaCount,
    scope,
  });

  return {
    selected,
    reservePool,
    allCleanQuestions: cleanTeoria,
    filterResult,
    topicDistribution,
    targetCount,
    scope,
    modelo,
  };
}

/**
 * Helper to pad homogeneously across topics when unique TEORIA questions < targetCount,
 * keeping Armas/Balística (Tema 42) <= 4 whenever other topics exist.
 */
function buildPaddedPreviewList(
  initial: StudyQuestion[],
  fallbackPool: StudyQuestion[],
  targetCount: number,
  rng: () => number
): StudyQuestion[] {
  const out = initial.filter(isEligibleTeoriaQuestion).slice(0, targetCount);
  if (out.length >= targetCount) return out;

  const cleanFallback = fallbackPool.filter(isEligibleTeoriaQuestion);
  const refillSource = out.length > 0 ? out.slice() : cleanFallback.slice();
  if (refillSource.length === 0) return out;

  const counts: Record<number, number> = {};
  for (const q of out) {
    if (typeof q.tema === 'number') counts[q.tema] = (counts[q.tema] || 0) + 1;
  }

  const byTopic = new Map<number, StudyQuestion[]>();
  for (const q of refillSource) {
    const t = q.tema as number;
    const arr = byTopic.get(t);
    if (arr) arr.push(q);
    else byTopic.set(t, [q]);
  }
  const cursors = new Map<number, number>();
  for (const [t, arr] of byTopic.entries()) {
    byTopic.set(t, shuffleWithRng(arr, rng));
    cursors.set(t, 0);
  }

  while (out.length < targetCount && byTopic.size > 0) {
    const allTopics = Array.from(byTopic.keys());
    const preferred = allTopics.filter(
      (t) => !isArmasBalisticaTopic(t) || (counts[t] || 0) < ARMAS_BALISTICA_HARD_MAX
    );
    const candidates = preferred.length > 0 ? preferred : allTopics;
    candidates.sort((a, b) => (counts[a] || 0) - (counts[b] || 0));
    const minC = counts[candidates[0]] || 0;
    const tied = shuffleWithRng(
      candidates.filter((t) => (counts[t] || 0) === minC),
      rng
    );

    for (const t of tied) {
      if (out.length >= targetCount) break;
      const arr = byTopic.get(t)!;
      const cur = cursors.get(t) || 0;
      const q = arr[cur % arr.length];
      cursors.set(t, cur + 1);
      out.push(q);
      counts[t] = (counts[t] || 0) + 1;
    }
  }

  return out;
}

/**
 * Deterministic preview of the topic distribution before generating the PDF,
 * used by StudyPaperSimulacroCard to display a brief pre-export warning if
 * the bank cannot satisfy 100 questions within the official 3-per-topic cap.
 */
export function previewPaperSimulacroDistribution(
  allQuestions: StudyQuestion[],
  studyState: StudyStateData,
  options: PaperSimulacroOptions = {}
): TopicDistributionSummary {
  const selection = selectPaperSimulacroCandidates(allQuestions, studyState, {
    ...options,
    seed: options.seed ?? 2026045,
  });
  return selection.topicDistribution;
}

/**
 * Ultra-fast O(N) UI preview (<3ms on 10,000+ questions) of topic distribution
 * for StudyPaperSimulacroCard without running full subconcept NLP or deduplication
 * on every React render.
 */
export function estimatePaperSimulacroDistributionFast(
  allQuestions: StudyQuestion[],
  wrongMap: Record<string, boolean> | undefined,
  options: {
    count?: number;
    scope?: PaperSimulacroScope;
    sourceFilter?: StudySourceFilter;
  } = {}
): TopicDistributionSummary {
  const targetCount = Math.max(10, Math.min(150, Math.round(options.count ?? 100)));
  const scope: PaperSimulacroScope = options.scope ?? 'oficial';
  const sourceFilter: StudySourceFilter = options.sourceFilter ?? 'all';

  let availableTeoriaCount = 0;
  let excludedNonTeoriaCount = 0;
  const topicAvailability: Record<number, number> = {};

  for (let i = 0; i < allQuestions.length; i += 1) {
    const q = allQuestions[i];
    if (!q) continue;
    if (sourceFilter === 'drive' && !isDriveSourceQuestion(q)) continue;
    if (!isEligibleTeoriaQuestion(q)) {
      excludedNonTeoriaCount += 1;
      continue;
    }
    availableTeoriaCount += 1;
    if (scope === 'fallos' && wrongMap && !wrongMap[q.id]) continue;
    const t = q.tema as number;
    topicAvailability[t] = (topicAvailability[t] || 0) + 1;
  }

  // If fallos pool is empty, fall back to full TEORIA availability (matching selectPaperSimulacroCandidates)
  let poolTopics = Object.keys(topicAvailability).map(Number);
  if (scope === 'fallos' && poolTopics.length === 0 && availableTeoriaCount > 0) {
    for (let i = 0; i < allQuestions.length; i += 1) {
      const q = allQuestions[i];
      if (!q) continue;
      if (sourceFilter === 'drive' && !isDriveSourceQuestion(q)) continue;
      if (!isEligibleTeoriaQuestion(q)) continue;
      const t = q.tema as number;
      topicAvailability[t] = (topicAvailability[t] || 0) + 1;
    }
    poolTopics = Object.keys(topicAvailability).map(Number);
  }

  // Simulate balanced allocation across available topic counts (max 3/topic soft cap, T42 <= 4 hard cap)
  const countsByTopic: Record<number, number> = {};
  let remainingTarget = targetCount;

  // Phase 1: up to OFFICIAL_MAX_PER_TOPIC (3) per topic round-robin
  for (let round = 1; round <= OFFICIAL_MAX_PER_TOPIC && remainingTarget > 0; round += 1) {
    for (let i = 0; i < poolTopics.length && remainingTarget > 0; i += 1) {
      const t = poolTopics[i];
      if ((countsByTopic[t] || 0) < round && (countsByTopic[t] || 0) < topicAvailability[t]) {
        countsByTopic[t] = (countsByTopic[t] || 0) + 1;
        remainingTarget -= 1;
      }
    }
  }

  // Phase 2: relax cap homogeneously (respecting Armas T42 <= 4 while other topics have capacity)
  while (remainingTarget > 0 && poolTopics.length > 0) {
    const withStock = poolTopics.filter((t) => (countsByTopic[t] || 0) < topicAvailability[t]);
    if (withStock.length === 0) break;
    const preferred = withStock.filter(
      (t) => !isArmasBalisticaTopic(t) || (countsByTopic[t] || 0) < ARMAS_BALISTICA_HARD_MAX
    );
    const candidates = preferred.length > 0 ? preferred : withStock;
    let minCount = Infinity;
    for (const t of candidates) {
      const c = countsByTopic[t] || 0;
      if (c < minCount) minCount = c;
    }
    let progressed = false;
    for (const t of candidates) {
      if (remainingTarget <= 0) break;
      if ((countsByTopic[t] || 0) === minCount && (countsByTopic[t] || 0) < topicAvailability[t]) {
        countsByTopic[t] = (countsByTopic[t] || 0) + 1;
        remainingTarget -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  // Phase 3: if total unique questions < targetCount, pad homogeneously across poolTopics
  if (remainingTarget > 0 && poolTopics.length > 0) {
    while (remainingTarget > 0) {
      const preferred = poolTopics.filter(
        (t) => !isArmasBalisticaTopic(t) || (countsByTopic[t] || 0) < ARMAS_BALISTICA_HARD_MAX
      );
      const candidates = preferred.length > 0 ? preferred : poolTopics;
      let minCount = Infinity;
      for (const t of candidates) {
        const c = countsByTopic[t] || 0;
        if (c < minCount) minCount = c;
      }
      for (const t of candidates) {
        if (remainingTarget <= 0) break;
        if ((countsByTopic[t] || 0) === minCount) {
          countsByTopic[t] = (countsByTopic[t] || 0) + 1;
          remainingTarget -= 1;
        }
      }
    }
  }

  const entries = Object.entries(countsByTopic);
  const distinctTopicsCount = entries.length;
  let maxPerTopic = 0;
  let maxTopicNumber: number | null = null;
  for (const [k, c] of entries) {
    if (c > maxPerTopic) {
      maxPerTopic = c;
      maxTopicNumber = Number(k);
    }
  }
  const armasCount = countsByTopic[ARMAS_BALISTICA_TEMA] || 0;
  const exceededOfficialCap = maxPerTopic > OFFICIAL_MAX_PER_TOPIC;
  const insufficientTeoriaPool = availableTeoriaCount < targetCount;

  let warningMessage: string | null = null;
  if (availableTeoriaCount === 0) {
    warningMessage =
      'No hay preguntas de Teoría (Temas 1–45) disponibles en tu banco para generar el simulacro oficial.';
  } else if (insufficientTeoriaPool) {
    warningMessage =
      `Tu banco actual tiene ${availableTeoriaCount} preguntas de Teoría (${distinctTopicsCount} de ${OFFICIAL_TOTAL_TOPICS} temas). ` +
      `Se completarán las ${targetCount} preguntas repartiendo homogéneamente (máximo ${maxPerTopic} por tema) para cubrir la hoja A9.`;
  } else if (exceededOfficialCap) {
    warningMessage =
      `Tu banco actual solo cubre ${distinctTopicsCount} de ${OFFICIAL_TOTAL_TOPICS} temas oficiales` +
      `${scope === 'fallos' ? ' con fallos registrados' : ''}. ` +
      `Para completar las ${targetCount} preguntas se ha ampliado el cupo a un máximo de ${maxPerTopic} preguntas por tema` +
      `${armasCount > 0 ? ` (Armas/Balística limitado a ${armasCount})` : ''}.`;
  }

  return {
    distinctTopicsCount,
    totalOfficialTopics: OFFICIAL_TOTAL_TOPICS,
    maxPerTopic,
    maxTopicNumber,
    armasCount,
    perTopicCounts: countsByTopic,
    availableTeoriaCount,
    excludedNonTeoriaCount,
    exceededOfficialCap,
    insufficientTeoriaPool,
    warningMessage,
  };
}

/**
 * Stage 2: Finalizes verified Schema v2 TEORIA questions into a single canonical numbered array.
 * Both the PDF Question Booklet AND the Solved Hoja A9 read strictly from this exact array.
 */
export function finalizePaperSimulacroPack(
  verifiedSelected: StudyQuestion[],
  fallbackPool: StudyQuestion[],
  studyState: StudyStateData,
  options: PaperSimulacroOptions = {}
): PaperSimulacroPack {
  const rng = createRng(options.seed);
  const targetCount = Math.max(10, Math.min(150, Math.round(options.count ?? 100)));
  const scope: PaperSimulacroScope = options.scope ?? 'oficial';
  const modelo: 'A' | 'B' = options.modelo ?? 'A';
  const shouldShuffleOpts = options.shuffleOptions !== false;

  // Enforce strict TEORIA-only & unique-normalized-stem invariants even if caller passed mixed/duplicate arrays
  const safeSelectedRaw = verifiedSelected.filter(isEligibleTeoriaQuestion);
  const safeFallbackRaw = fallbackPool.filter(isEligibleTeoriaQuestion);
  const excludedNonTeoriaCount =
    verifiedSelected.length - safeSelectedRaw.length + (fallbackPool.length - safeFallbackRaw.length);

  const safeSelected = deduplicateQuestionsByStem(safeSelectedRaw).unique;
  const safeFallback = deduplicateQuestionsByStem(safeFallbackRaw).unique;

  const finalList = safeSelected.slice(0, targetCount);
  const uniqueBeforePad = finalList.length;
  let cycledCount = 0;

  // First pull any unused unique TEORIA questions from fallbackPool homogeneously (strictly distinct normalized stems)
  if (finalList.length < targetCount && safeFallback.length > 0) {
    const existingCounts: Record<number, number> = {};
    const usedIds = new Set<string>();
    const usedStems = new Set<string>();
    for (const q of finalList) {
      usedIds.add(q.id);
      const norm = normalizeForComparison(q.enunciado);
      if (norm.length > 0) usedStems.add(norm);
      if (typeof q.tema === 'number') {
        existingCounts[q.tema] = (existingCounts[q.tema] || 0) + 1;
      }
    }
    const extraUnique = pickBalancedByTopic(safeFallback, targetCount - finalList.length, rng, {
      softCapPerTopic: OFFICIAL_MAX_PER_TOPIC,
      allowRelaxation: true,
      existingCounts,
      usedIds,
      usedStems,
      subconceptTracker: createSubconceptTracker(finalList),
    });
    for (const q of extraUnique) {
      if (finalList.length >= targetCount) break;
      finalList.push(q);
    }
  }

  // If total unique TEORIA questions < targetCount, cycle homogeneously across topics (T42 <= 4 while other topics exist)
  if (finalList.length < targetCount) {
    const beforeCycleLen = finalList.length;
    const padded = buildPaddedPreviewList(finalList, safeFallback, targetCount, rng);
    cycledCount = Math.max(0, padded.length - beforeCycleLen);
    finalList.length = 0;
    finalList.push(...padded);
  }

  const blockCounts: Record<StudyBlockId, number> = { A: 0, B: 0, C: 0 };
  const formattedQuestions: PaperSimulacroQuestion[] = finalList.map((q, idx) => {
    const boeBlock = getBoeBlockForQuestion(q);
    if (boeBlock) blockCounts[boeBlock] += 1;

    // Shuffle complete { texto, esCorrecta } option objects OR enforce dependent-option lock without shuffling
    const finalizedQ = shouldShuffleOpts
      ? shuffleQuestionOptionsSafe(q, rng)
      : (() => {
          const enforced = enforceDependentOptionRule(q.opciones, q.permitirBarajado);
          return {
            ...q,
            opciones: enforced.opciones,
            permitirBarajado:
              enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones),
          };
        })();

    const correctIndex = getCorrectOptionIndex(finalizedQ.opciones);
    const correctLetter = getCorrectOptionLetter(finalizedQ.opciones);

    return {
      number: idx + 1,
      id: finalizedQ.id,
      bloque: finalizedQ.bloque,
      boeBlock,
      tema: finalizedQ.tema,
      enunciado: finalizedQ.enunciado,
      opciones: finalizedQ.opciones,
      permitirBarajado: finalizedQ.permitirBarajado,
      correctIndex,
      correctLetter,
      retroalimentacion: finalizedQ.retroalimentacion,
      actualizadaBOE: finalizedQ.actualizadaBOE,
      notaActualizacion: finalizedQ.notaActualizacion,
      origen: finalizedQ.origen,
    };
  });

  const uniqueTeoriaPoolCount = new Set([
    ...safeSelected.map((q) => q.id),
    ...safeFallback.map((q) => q.id),
  ]).size;

  const topicDistribution = summarizeTopicDistribution(formattedQuestions, {
    targetCount,
    availableTeoriaCount: uniqueTeoriaPoolCount,
    excludedNonTeoriaCount,
    scope,
  });

  const codeDigits = String(Math.floor(1000 + rng() * 9000));
  const resolvedExamCode =
    typeof options.examCode === 'string' && options.examCode.trim().length > 0
      ? options.examCode.trim()
      : typeof options.simNumber === 'number' && Number.isFinite(options.simNumber) && options.simNumber >= 1
      ? formatEdupolSimCode(options.simNumber)
      : `SIM-${modelo}${codeDigits}`;

  const pack: PaperSimulacroPack = {
    examCode: resolvedExamCode,
    modelo,
    scopeLabel: SCOPE_LABELS[scope],
    totalQuestions: formattedQuestions.length,
    uniqueQuestionsCount: Math.min(
      targetCount,
      Math.max(uniqueBeforePad, targetCount - cycledCount)
    ),
    cycledCount,
    timeMinutes: Math.max(10, Math.round(formattedQuestions.length * 0.5)),
    cutoff: options.cutoff ?? studyState.cutoff ?? 7.05,
    candidateName: (options.candidateName || '').trim(),
    blockCounts,
    topicDistribution,
    questions: formattedQuestions,
    verificationReport: options.verificationReport,
  };

  if (pack.questions.length > 0) {
    validatePaperSimulacroA9Sync(pack);
  }

  return pack;
}

/**
 * Convenience one-shot builder (runs strict TEORIA filter + balanced 1-45 topic distribution + finalization).
 */
export function buildPaperSimulacroPack(
  allQuestions: StudyQuestion[],
  studyState: StudyStateData,
  options: PaperSimulacroOptions = {}
): PaperSimulacroPack {
  const selection = selectPaperSimulacroCandidates(allQuestions, studyState, options);
  const report: SimulacroVerificationReport = options.verificationReport ?? {
    checkedCount: allQuestions.length,
    deterministicRejectedCount: selection.filterResult.rejectedCount,
    deterministicSanitizedCount: selection.filterResult.autoSanitizedCount,
    duplicatesRemovedCount: selection.filterResult.duplicatesRemovedCount,
    aiVerified: false,
    aiFixedCount: 0,
    aiRejectedCount: 0,
    aiReplacedCount: 0,
    notes: [],
  };

  return finalizePaperSimulacroPack(
    selection.selected,
    selection.allCleanQuestions,
    studyState,
    { ...options, verificationReport: report }
  );
}
