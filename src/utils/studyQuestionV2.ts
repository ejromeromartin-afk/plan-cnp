import {
  extractExactTopicNumber,
  getCanonicalTopicBlock,
  getCanonicalTopicName,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData.ts';
import type {
  StudyBlockId,
  StudyQuestion,
  StudyQuestionBlock,
  StudyQuestionOption,
} from '../types/study.ts';

export type AnswerLetter = 'A' | 'B' | 'C';

const LETTERS: readonly AnswerLetter[] = ['A', 'B', 'C'] as const;

/**
 * Strip diacritics and normalize spaces/case so phrase matching catches accented,
 * uppercase, or slightly punctuated variants (e.g. "A) y B)", "ningúna", "TODAS SON").
 */
export function normalizeMatchText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeStudyBlock(
  raw: unknown,
  fallback: StudyQuestionBlock = 'TEORIA'
): StudyQuestionBlock {
  if (typeof raw !== 'string') return fallback;
  const cleaned = normalizeMatchText(raw).toUpperCase();
  if (cleaned === 'INGLES' || cleaned.includes('ENGLISH')) return 'INGLES';
  if (cleaned === 'PSICOTECNICOS' || cleaned.startsWith('PSICO')) return 'PSICOTECNICOS';
  if (cleaned === 'TEORIA' || cleaned.includes('ORTOGRAF') || cleaned.includes('GRAMAT')) {
    return 'TEORIA';
  }
  return fallback;
}

/**
 * Mandatory dependent-option trigger patterns that belong in position c) (index 2).
 */
export const DEPENDENT_OPTION_REGEX =
  /\b(?:ambas|ambos|ayb|anteriores|ninguna|ninguna\s+de\s+las|todas\s+son|las\s+dos)\b|\ba\s*\)?\s*y\s*b\s*\)?(?=$|[\s.,;:!?])|\b(?:nada|ninguna|todo)\s+de\s+lo\s+anterior\b/i;

/**
 * Broad positional reference detector checked BEFORE shuffling options (a/b/c).
 * Matches case- and accent-insensitively: "anterior", "anteriores", "todas son",
 * "ninguna de las", "a y b", "b y c", "a y c", "ambas", "ambos", "ayb", "ninguna", "las dos".
 * Whenever ANY option matches this pattern, option shuffling MUST be disabled
 * so positional options preserve their logical order.
 */
export const POSITIONAL_OPTION_LOCK_REGEX =
  /\b(?:anterior|anteriores|todas\s+son|ninguna\s+de\s+las|ninguna|ambas|ambos|ayb|las\s+dos)\b|(?:\ba\s*\)?\s*y\s*[bc]\s*\)?|\bb\s*\)?\s*y\s*c\s*\)?)(?=$|[\s.,;:!?])/i;

export function hasDependentOptionPhrase(optionText: string): boolean {
  const normalized = normalizeMatchText(optionText);
  if (!normalized) return false;
  return DEPENDENT_OPTION_REGEX.test(normalized);
}

export function hasPositionalShuffleLockPhrase(optionText: string): boolean {
  const normalized = normalizeMatchText(optionText);
  if (!normalized) return false;
  return POSITIONAL_OPTION_LOCK_REGEX.test(normalized);
}

export function shouldLockOptionsOrder(
  opciones: readonly (string | StudyQuestionOption)[]
): boolean {
  return opciones.some((opt) =>
    hasPositionalShuffleLockPhrase(typeof opt === 'string' ? opt : opt?.texto || '')
  );
}

export function findDependentOptionIndex(
  opciones: readonly StudyQuestionOption[]
): number {
  // Search from last to first so if index 2 is already dependent we detect it directly
  for (let i = opciones.length - 1; i >= 0; i -= 1) {
    if (hasDependentOptionPhrase(opciones[i]?.texto || '')) {
      return i;
    }
  }
  return -1;
}

/**
 * Enforces the dependent-option rule:
 * - If any option contains a dependent phrase, sets permitirBarajado = false
 *   and moves that option object intact ({ texto, esCorrecta }) to index 2 (c)),
 *   preserving the relative order of the other two options.
 */
export function enforceDependentOptionRule(
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption],
  permitirBarajado: boolean
): {
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  hasDependentOption: boolean;
} {
  const cloned: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: opciones[0].texto, esCorrecta: Boolean(opciones[0].esCorrecta) },
    { texto: opciones[1].texto, esCorrecta: Boolean(opciones[1].esCorrecta) },
    { texto: opciones[2].texto, esCorrecta: Boolean(opciones[2].esCorrecta) },
  ];

  const depIdx = findDependentOptionIndex(cloned);
  if (depIdx === -1) {
    return {
      opciones: cloned,
      permitirBarajado: Boolean(permitirBarajado),
      hasDependentOption: false,
    };
  }

  if (depIdx === 2) {
    return {
      opciones: cloned,
      permitirBarajado: false,
      hasDependentOption: true,
    };
  }

  const dependentOpt = cloned[depIdx];
  const others = cloned.filter((_, idx) => idx !== depIdx);
  return {
    opciones: [others[0], others[1], dependentOpt],
    permitirBarajado: false,
    hasDependentOption: true,
  };
}

/**
 * Returns the exact index (0 | 1 | 2) of the single correct option.
 * Throws if the question does not have strictly 3 options and strictly 1 esCorrecta === true.
 */
export function getCorrectOptionIndex(
  opciones: readonly StudyQuestionOption[]
): 0 | 1 | 2 {
  if (!Array.isArray(opciones) || opciones.length !== 3) {
    throw new Error('Una pregunta v2 debe tener exactamente 3 opciones.');
  }
  const indices: number[] = [];
  opciones.forEach((opt, idx) => {
    if (opt && opt.esCorrecta === true) indices.push(idx);
  });
  if (indices.length !== 1) {
    throw new Error(
      `Una pregunta v2 debe tener estrictamente 1 opción correcta (encontradas: ${indices.length}).`
    );
  }
  return indices[0] as 0 | 1 | 2;
}

/**
 * Returns the exact letter ('A' | 'B' | 'C') derived strictly from the single
 * option with esCorrecta === true.
 */
export function getCorrectOptionLetter(
  opciones: readonly StudyQuestionOption[]
): AnswerLetter {
  return LETTERS[getCorrectOptionIndex(opciones)];
}

/**
 * Resolves the exact integer topic number for a question:
 * - Returns 1..45 for classified TEORIA questions
 * - Returns 0 (UNCLASSIFIED_TOPIC_NUMBER) for unclassified TEORIA questions
 * - Returns -1 for non-TEORIA blocks (INGLES / PSICOTECNICOS)
 * Never uses substring or prefix matching and NEVER defaults invalid values to 1.
 */
export function resolveQuestionTopicNumber(
  q: Pick<StudyQuestion, 'bloque' | 'tema' | 'topicNumber'> & { topic?: unknown }
): number {
  if (q.bloque !== 'TEORIA') return -1;

  const fromTopicNumber = extractExactTopicNumber(q.topicNumber);
  if (fromTopicNumber !== null && fromTopicNumber >= 1 && fromTopicNumber <= 45) {
    return fromTopicNumber;
  }

  const fromTema = extractExactTopicNumber(q.tema);
  if (fromTema !== null && fromTema >= 1 && fromTema <= 45) {
    return fromTema;
  }

  const fromLegacyTopic = extractExactTopicNumber(q.topic);
  if (fromLegacyTopic !== null && fromLegacyTopic >= 1 && fromLegacyTopic <= 45) {
    return fromLegacyTopic;
  }

  return UNCLASSIFIED_TOPIC_NUMBER;
}

/**
 * Derives the official syllabus sub-block (A: Jurídicas T1-T26, B: Sociales T27-T35, C: Técnico-Científicas T36-T45)
 * for TEORIA questions with a valid tema (1..45).
 */
export function getBoeBlockForTema(tema: number): StudyBlockId {
  return getCanonicalTopicBlock(tema) ?? (tema <= 26 ? 'A' : tema <= 35 ? 'B' : 'C');
}

export function getBoeBlockForQuestion(
  q: Pick<StudyQuestion, 'bloque' | 'tema' | 'topicNumber'>
): StudyBlockId | null {
  if (q.bloque !== 'TEORIA') return null;
  const topicNum = resolveQuestionTopicNumber(q);
  return getCanonicalTopicBlock(topicNum);
}

/**
 * Safely shuffles the complete option objects ({ texto, esCorrecta }) using
 * Fisher-Yates. Never shuffles raw strings with a static correct index.
 *
 * If any option contains a dependent phrase ("ambas", "a y b", "anteriores", etc.)
 * OR if question.permitirBarajado === false, shuffling is blocked and any
 * dependent option is pinned to position c) (index 2).
 */
export function shuffleQuestionOptionsSafe(
  question: StudyQuestion,
  rng: () => number = Math.random
): StudyQuestion {
  // Validate strictly 1 correct option before touching order
  getCorrectOptionIndex(question.opciones);

  const enforced = enforceDependentOptionRule(
    question.opciones,
    question.permitirBarajado
  );

  // Never shuffle if any option contains positional references ("anterior", "anteriores",
  // "todas son", "ninguna de las", "a y b", "b y c", "a y c", "ambas", etc.)
  if (!enforced.permitirBarajado || shouldLockOptionsOrder(enforced.opciones)) {
    return {
      ...question,
      opciones: enforced.opciones,
      permitirBarajado: false,
    };
  }

  const shuffled: StudyQuestionOption[] = [
    { ...enforced.opciones[0] },
    { ...enforced.opciones[1] },
    { ...enforced.opciones[2] },
  ];

  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  const finalOpciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    shuffled[0],
    shuffled[1],
    shuffled[2],
  ];

  // Post-condition integrity check: strictly 1 correct option preserved
  getCorrectOptionIndex(finalOpciones);

  return {
    ...question,
    opciones: finalOpciones,
    permitirBarajado: true,
  };
}

/**
 * Strict runtime validator for Schema v2 StudyQuestion objects.
 */
export function isValidStudyQuestionV2(value: unknown): value is StudyQuestion {
  if (!value || typeof value !== 'object') return false;
  const q = value as Record<string, unknown>;

  if (typeof q.id !== 'string' || q.id.trim().length === 0) return false;
  if (q.bloque !== 'TEORIA' && q.bloque !== 'INGLES' && q.bloque !== 'PSICOTECNICOS') {
    return false;
  }

  if (q.bloque === 'TEORIA') {
    if (
      typeof q.tema !== 'number' ||
      !Number.isInteger(q.tema) ||
      q.tema < 0 ||
      q.tema > 45
    ) {
      return false;
    }
    if (
      q.topicNumber !== undefined &&
      (typeof q.topicNumber !== 'number' ||
        !Number.isInteger(q.topicNumber) ||
        q.topicNumber < 0 ||
        q.topicNumber > 45 ||
        q.topicNumber !== q.tema)
    ) {
      return false;
    }
  } else {
    if (q.tema !== null) return false;
    if (q.topicNumber !== undefined && q.topicNumber !== 0) return false;
  }

  if (
    q.topicName !== undefined &&
    (typeof q.topicName !== 'string' || q.topicName.trim().length > 180)
  ) {
    return false;
  }
  if (q.topicLocked !== undefined && typeof q.topicLocked !== 'boolean') {
    return false;
  }

  if (typeof q.enunciado !== 'string' || q.enunciado.trim().length < 5) return false;
  if (!Array.isArray(q.opciones) || q.opciones.length !== 3) return false;

  let correctCount = 0;
  for (const opt of q.opciones) {
    if (!opt || typeof opt !== 'object') return false;
    const o = opt as Record<string, unknown>;
    if (typeof o.texto !== 'string' || o.texto.trim().length === 0) return false;
    if (typeof o.esCorrecta !== 'boolean') return false;
    if (o.esCorrecta) correctCount += 1;
  }
  if (correctCount !== 1) return false;

  if (typeof q.permitirBarajado !== 'boolean') return false;
  if (typeof q.retroalimentacion !== 'string') return false;
  if (typeof q.actualizadaBOE !== 'boolean') return false;
  if (q.notaActualizacion !== undefined && typeof q.notaActualizacion !== 'string') {
    return false;
  }
  if (
    q.auditVersion !== undefined &&
    (typeof q.auditVersion !== 'string' || q.auditVersion.trim().length > 32)
  ) {
    return false;
  }
  if (
    q.topicVerifiedVersion !== undefined &&
    (typeof q.topicVerifiedVersion !== 'string' || q.topicVerifiedVersion.trim().length > 32)
  ) {
    return false;
  }
  if (typeof q.origen !== 'string' || q.origen.trim().length === 0) return false;
  if (q.fuente !== undefined && typeof q.fuente !== 'string') return false;
  if (q.ref !== undefined && typeof q.ref !== 'string') return false;
  if (q.syncSource !== undefined && q.syncSource !== 'drive_apps_script') return false;

  return true;
}

export interface StudyQuestionNormalizeInput {
  id?: string;
  bloque?: StudyQuestionBlock | StudyBlockId | string;
  tema?: number | string | null;
  topicNumber?: number | string | null;
  topic?: string | null;
  topicName?: string;
  topicLocked?: boolean;
  enunciado: string;
  opciones:
    | [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption]
    | [string, string, string]
    | Array<string | StudyQuestionOption>;
  correcta?: number;
  permitirBarajado?: boolean;
  retroalimentacion?: string;
  ref?: string;
  exp?: string;
  actualizadaBOE?: boolean;
  notaActualizacion?: string;
  auditVersion?: string;
  topicVerifiedVersion?: string;
  origen?: string;
  fuente?: string;
  syncSource?: 'drive_apps_script';
  ts?: number;
}

function resolveQuestionBlock(rawBlock: unknown): StudyQuestionBlock {
  const upper = String(rawBlock || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
  if (upper === 'INGLES' || upper === 'ENGLISH') return 'INGLES';
  if (upper === 'PSICOTECNICOS' || upper === 'PSICO' || upper === 'PSICOTECNICO') {
    return 'PSICOTECNICOS';
  }
  return 'TEORIA';
}

/**
 * Normalizes either a v2 question object or a legacy/importer draft
 * ({ tema, enunciado, opciones: string[], correcta, ref, exp, fuente })
 * into a strict Schema v2 StudyQuestion, enforcing:
 * - bloque in ['TEORIA', 'INGLES', 'PSICOTECNICOS']
 * - tema integer 1..45 ONLY for TEORIA, null otherwise
 * - opciones as 3 { texto, esCorrecta } objects with strictly 1 esCorrecta: true
 * - dependent-option rule (permitirBarajado = false + pinned to c))
 */
export function normalizeStudyQuestionV2(
  raw: StudyQuestionNormalizeInput,
  defaults?: {
    idPrefix?: string;
    defaultOrigen?: string;
    defaultActualizadaBOE?: boolean;
    ts?: number;
  }
): StudyQuestion | null {
  if (!raw || typeof raw !== 'object') return null;

  const enunciado = String(raw.enunciado || '').trim().slice(0, 1000);
  if (enunciado.length < 5) return null;

  if (!Array.isArray(raw.opciones) || raw.opciones.length !== 3) return null;

  let opcionesObj: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];

  const allObjects = raw.opciones.every(
    (item) => item && typeof item === 'object' && typeof (item as StudyQuestionOption).texto === 'string'
  );

  if (allObjects) {
    const mapped = (raw.opciones as StudyQuestionOption[]).map((item) => ({
      texto: String(item.texto || '').trim().slice(0, 400),
      esCorrecta: Boolean(item.esCorrecta),
    }));
    if (mapped.some((o) => o.texto.length === 0)) return null;
    const correctCount = mapped.filter((o) => o.esCorrecta).length;
    if (correctCount !== 1) return null;
    opcionesObj = [mapped[0], mapped[1], mapped[2]];
  } else {
    const texts = raw.opciones.map((item) =>
      typeof item === 'string' ? item.trim().slice(0, 400) : ''
    );
    if (texts.some((t) => t.length === 0)) return null;
    const corrIdx = raw.correcta === 1 ? 1 : raw.correcta === 2 ? 2 : 0;
    opcionesObj = [
      { texto: texts[0], esCorrecta: corrIdx === 0 },
      { texto: texts[1], esCorrecta: corrIdx === 1 },
      { texto: texts[2], esCorrecta: corrIdx === 2 },
    ];
  }

  const bloque = resolveQuestionBlock(raw.bloque);
  let tema: number | null = null;
  let topicNumber = UNCLASSIFIED_TOPIC_NUMBER;
  let topicName = bloque === 'INGLES' ? 'Inglés' : bloque === 'PSICOTECNICOS' ? 'Psicotécnicos' : UNCLASSIFIED_TOPIC_NAME;

  if (bloque === 'TEORIA') {
    const parsedFromTopicNum = extractExactTopicNumber(raw.topicNumber);
    const parsedFromTema = extractExactTopicNumber(raw.tema);
    const parsedFromTopic = extractExactTopicNumber(raw.topic);
    const resolved =
      parsedFromTopicNum !== null && parsedFromTopicNum >= 1
        ? parsedFromTopicNum
        : parsedFromTema !== null && parsedFromTema >= 1
          ? parsedFromTema
          : parsedFromTopic !== null && parsedFromTopic >= 1
            ? parsedFromTopic
            : UNCLASSIFIED_TOPIC_NUMBER;
    tema = resolved;
    topicNumber = resolved;
    topicName = getCanonicalTopicName(resolved);
  }

  const enforced = enforceDependentOptionRule(
    opcionesObj,
    raw.permitirBarajado !== undefined ? Boolean(raw.permitirBarajado) : true
  );
  const finalPermitirBarajado =
    enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);

  const explicitRetro = String(raw.retroalimentacion || '').trim();
  const legacyRef = String(raw.ref || '').trim();
  const legacyExp = String(raw.exp || '').trim();
  const combinedRetro =
    explicitRetro ||
    [legacyRef, legacyExp].filter(Boolean).join(' — ') ||
    '';

  const fuenteClean =
    typeof raw.fuente === 'string' && raw.fuente.trim().length > 0
      ? raw.fuente.trim().slice(0, 160)
      : undefined;

  const origen =
    String(raw.origen || raw.fuente || defaults?.defaultOrigen || 'Manual')
      .trim()
      .slice(0, 160) || 'Manual';

  const rawSanitizedId =
    typeof raw.id === 'string'
      ? raw.id
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .replace(/_+/g, '_')
          .slice(0, 100)
      : '';
  const id =
    rawSanitizedId.length > 0
      ? rawSanitizedId
      : `${defaults?.idPrefix || 'qv2'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const nota =
    typeof raw.notaActualizacion === 'string' && raw.notaActualizacion.trim().length > 0
      ? raw.notaActualizacion.trim().slice(0, 500)
      : undefined;

  const result: StudyQuestion = {
    id,
    bloque,
    tema,
    topicNumber,
    topicName,
    ...(raw.topicLocked === true ? { topicLocked: true } : {}),
    enunciado,
    opciones: enforced.opciones,
    permitirBarajado: finalPermitirBarajado,
    retroalimentacion: combinedRetro.slice(0, 1500),
    actualizadaBOE:
      typeof raw.actualizadaBOE === 'boolean'
        ? raw.actualizadaBOE
        : Boolean(defaults?.defaultActualizadaBOE ?? true),
    origen,
    ts:
      typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts >= 0
        ? raw.ts
        : defaults?.ts ?? Date.now(),
  };

  if (fuenteClean) {
    result.fuente = fuenteClean;
  }
  if (legacyRef) {
    result.ref = legacyRef.slice(0, 240);
  }
  if (raw.syncSource === 'drive_apps_script') {
    result.syncSource = 'drive_apps_script';
  }

  const auditVersion =
    typeof raw.auditVersion === 'string' && raw.auditVersion.trim().length > 0
      ? raw.auditVersion
          .trim()
          .replace(/[^a-zA-Z0-9._-]/g, '')
          .slice(0, 32)
      : undefined;

  const topicVerifiedVersion =
    typeof raw.topicVerifiedVersion === 'string' && raw.topicVerifiedVersion.trim().length > 0
      ? raw.topicVerifiedVersion
          .trim()
          .replace(/[^a-zA-Z0-9._-]/g, '')
          .slice(0, 32)
      : undefined;

  if (nota) {
    result.notaActualizacion = nota;
  }
  if (auditVersion) {
    result.auditVersion = auditVersion;
  }
  if (topicVerifiedVersion) {
    result.topicVerifiedVersion = topicVerifiedVersion;
  }

  return result;
}
