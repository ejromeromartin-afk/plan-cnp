import type { StudyQuestion, StudyQuestionOption } from '../types/study';
import {
  enforceDependentOptionRule,
  getCorrectOptionIndex,
  shouldLockOptionsOrder,
} from './studyQuestionV2';
import {
  isPendingVisualFormatQuestion,
  stripInlineFormatTags,
} from './questionInlineFormat';
import { isOrthographyOrGrammarQuestion } from './importAuditPipeline';
import {
  createSubconceptTracker,
  hasSubconceptConflict,
  registerSelectedSubconcept,
} from './simulacroSubconcept';

export type QuestionIssueSeverity = 'fixed' | 'rejected';

export interface QuestionAuditIssue {
  questionId: string;
  severity: QuestionIssueSeverity;
  reason: string;
}

export interface DeterministicFilterResult {
  cleanQuestions: StudyQuestion[];
  rejectedCount: number;
  autoSanitizedCount: number;
  duplicatesRemovedCount: number;
  issues: QuestionAuditIssue[];
}

export interface AiVerificationVerdict {
  id: string;
  status: 'ok' | 'fix' | 'reject';
  reason?: string;
  correctedEnunciado?: string;
  correctedOpciones?: [string, string, string];
  correctedCorrecta?: 0 | 1 | 2;
}

export interface SimulacroVerificationReport {
  checkedCount: number;
  deterministicRejectedCount: number;
  deterministicSanitizedCount: number;
  duplicatesRemovedCount: number;
  aiVerified: boolean;
  aiFixedCount: number;
  aiRejectedCount: number;
  aiReplacedCount: number;
  aiWarning?: string;
  notes: Array<{
    questionNumber?: number;
    questionId: string;
    action: 'sanitized' | 'fixed' | 'replaced' | 'rejected';
    reason: string;
  }>;
}

const OPTION_PREFIX_REGEX = /^\s*(?:[a-dA-D]|[1-4])\s*[).:\-–]\s+/;
const STEM_NUMBER_PREFIX_REGEX =
  /^\s*(?:(?:pregunta|preg\.?|n[º°o]\.?|p\.?)\s*)?(?:\(\s*\d{1,3}\s*\)|\[\s*\d{1,3}\s*\]|\d{1,3}\s*[).:\-–ºª]+)\s+/i;

const VISUAL_DEPENDENCY_REGEX =
  /\b(?:en\s+la\s+(?:siguiente\s+)?(?:imagen|figura|gr[aá]fica|ilustraci[oó]n|foto)|seg[uú]n\s+el\s+dibujo|como\s+se\s+observa\s+en\s+la\s+figura)\b/i;

const CORRUPTED_ARTIFACT_REGEX =
  /(?:\[ilegible\]|\[sin\s+texto\]|\bundefined\b|\bnull\b|\bNaN\b|\uFFFD)/i;

/**
 * Normalizes a question stem for strict duplicate detection:
 * - strips invisible/zero-width/soft-hyphen artifacts
 * - strips leading question number prefixes (e.g. "2.", "(63)", "Pregunta 14:")
 * - normalizes fill-in-the-blank underscores/dots
 * - removes accents/diacritics, punctuation, and extra whitespace, lowercased
 */
export function normalizeForComparison(text: string): string {
  const cleaned = stripInlineFormatTags(text || '')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(STEM_NUMBER_PREFIX_REGEX, '')
    .replace(/(?:_\s*){2,}/g, ' ')
    .replace(/\.{3,}/g, ' ');
  return cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deduplicates a list of questions by normalized stem so the exact same question
 * can never appear twice even if stored under different IDs in the bank.
 */
export function deduplicateQuestionsByStem<T extends { enunciado: string }>(
  questions: T[]
): { unique: T[]; removedCount: number } {
  const seen = new Set<string>();
  const unique: T[] = [];
  let removedCount = 0;

  for (const q of questions) {
    const norm = normalizeForComparison(q.enunciado);
    if (norm.length > 0 && seen.has(norm)) {
      removedCount += 1;
      continue;
    }
    if (norm.length > 0) seen.add(norm);
    unique.push(q);
  }

  return { unique, removedCount };
}

/** Cleans PDF OCR artifacts, broken hyphenation, and stray numbering prefixes from a question stem. */
export function sanitizeQuestionStem(raw: string): string {
  return (raw || '')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/([a-záéíóúñ])-\s+([a-záéíóúñ])/gi, '$1$2')
    .replace(/\s+/g, ' ')
    .replace(STEM_NUMBER_PREFIX_REGEX, '')
    .trim();
}

/** Cleans stray "a)", "b)", "c)" prefixes and OCR artifacts from an individual answer option. */
export function sanitizeOptionText(raw: string): string {
  return (raw || '')
    .replace(/\u00A0/g, ' ')
    .replace(/([a-záéíóúñ])-\s+([a-záéíóúñ])/gi, '$1$2')
    .replace(/\s+/g, ' ')
    .replace(OPTION_PREFIX_REGEX, '')
    .trim();
}

/**
 * Returns true if any option refers positionally to other options ("ambas", "ambos",
 * "a y b", "a) y b)", "ayb", "anteriores", "ninguna", "todas son", "las dos").
 */
export function hasPositionalOptionReference(
  opciones: readonly (string | StudyQuestionOption)[]
): boolean {
  return shouldLockOptionsOrder(opciones);
}

/**
 * Audits and sanitizes Schema v2 study questions deterministically before exam generation:
 * - Verifies exactly 3 option objects with strictly ONE esCorrecta === true
 * - Cleans stray "a) / b) / c)" prefixes, stem numbering, and OCR hyphenation
 * - Enforces dependent-option pinning to c) and permitirBarajado = false
 * - Rejects malformed, duplicate-option, corrupted, or figure-dependent questions
 * - Deduplicates identical stems
 */
export function filterAndSanitizeQuestions(
  questions: StudyQuestion[]
): DeterministicFilterResult {
  const cleanQuestions: StudyQuestion[] = [];
  const issues: QuestionAuditIssue[] = [];
  const seenStems = new Set<string>();

  let rejectedCount = 0;
  let autoSanitizedCount = 0;
  let duplicatesRemovedCount = 0;

  for (const q of questions) {
    if (!q || !Array.isArray(q.opciones) || q.opciones.length !== 3) {
      rejectedCount += 1;
      issues.push({
        questionId: q?.id || 'unknown',
        severity: 'rejected',
        reason: 'Estructura inválida (no contiene exactamente 3 opciones).',
      });
      continue;
    }

    try {
      getCorrectOptionIndex(q.opciones);
    } catch {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Debe existir estrictamente una opción marcada como correcta (esCorrecta: true).',
      });
      continue;
    }

    const cleanStem = sanitizeQuestionStem(q.enunciado);
    const cleanOptObjs: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
      { texto: sanitizeOptionText(q.opciones[0].texto), esCorrecta: Boolean(q.opciones[0].esCorrecta) },
      { texto: sanitizeOptionText(q.opciones[1].texto), esCorrecta: Boolean(q.opciones[1].esCorrecta) },
      { texto: sanitizeOptionText(q.opciones[2].texto), esCorrecta: Boolean(q.opciones[2].esCorrecta) },
    ];

    if (cleanStem.length < 12) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Enunciado demasiado corto o incompleto.',
      });
      continue;
    }

    if (cleanOptObjs.some((opt) => opt.texto.length < 1)) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Contiene al menos una opción de respuesta vacía.',
      });
      continue;
    }

    if (
      CORRUPTED_ARTIFACT_REGEX.test(cleanStem) ||
      cleanOptObjs.some((opt) => CORRUPTED_ARTIFACT_REGEX.test(opt.texto))
    ) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Contiene texto corrupto o caracteres ilegibles de OCR.',
      });
      continue;
    }

    if (VISUAL_DEPENDENCY_REGEX.test(cleanStem)) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Hace referencia a una imagen o figura no disponible en el cuadernillo.',
      });
      continue;
    }

    if (isPendingVisualFormatQuestion({ enunciado: cleanStem, opciones: cleanOptObjs })) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Formato visual pendiente (menciona subrayado/negrita/cursiva sin etiquetas de formato).',
      });
      continue;
    }

    const normOpts = cleanOptObjs.map((o) =>
      o.texto
        .trim()
        .replace(/\.+$/, '')
        .replace(/\s+/g, ' ')
        .toLowerCase()
    );
    if (new Set(normOpts).size < 3) {
      rejectedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Opciones de respuesta duplicadas o idénticas.',
      });
      continue;
    }

    const normStem = normalizeForComparison(cleanStem);
    if (normStem.length > 0 && seenStems.has(normStem)) {
      duplicatesRemovedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'rejected',
        reason: 'Pregunta duplicada en el banco.',
      });
      continue;
    }
    seenStems.add(normStem);

    const enforced = enforceDependentOptionRule(cleanOptObjs, q.permitirBarajado);
    const finalPermitirBarajado =
      enforced.permitirBarajado && !shouldLockOptionsOrder(enforced.opciones);

    const wasSanitized =
      cleanStem !== q.enunciado.trim() ||
      enforced.opciones[0].texto !== q.opciones[0].texto.trim() ||
      enforced.opciones[1].texto !== q.opciones[1].texto.trim() ||
      enforced.opciones[2].texto !== q.opciones[2].texto.trim() ||
      finalPermitirBarajado !== q.permitirBarajado;

    if (wasSanitized) {
      autoSanitizedCount += 1;
      issues.push({
        questionId: q.id,
        severity: 'fixed',
        reason: 'Limpieza automática de prefijos/espacios de OCR o bloqueo de opción dependiente.',
      });
    }

    cleanQuestions.push({
      ...q,
      enunciado: cleanStem,
      opciones: enforced.opciones,
      permitirBarajado: finalPermitirBarajado,
    });
  }

  return {
    cleanQuestions,
    rejectedCount,
    autoSanitizedCount,
    duplicatesRemovedCount,
    issues,
  };
}

/**
 * Applies AI verification verdicts to a list of selected Schema v2 questions:
 * - 'ok': kept verbatim
 * - 'fix': applies validated corrected stem/options/correcta into Schema v2 option objects
 * - 'reject': replaces with an unused reserve question if available, otherwise drops it
 */
export function applyAiVerificationVerdicts(
  selected: StudyQuestion[],
  verdicts: AiVerificationVerdict[],
  reservePool: StudyQuestion[]
): {
  verifiedQuestions: StudyQuestion[];
  fixedCount: number;
  rejectedCount: number;
  replacedCount: number;
  notes: SimulacroVerificationReport['notes'];
} {
  const verdictMap = new Map<string, AiVerificationVerdict>();
  for (const v of verdicts) {
    if (v && typeof v.id === 'string') {
      verdictMap.set(v.id, v);
    }
  }

  const usedIds = new Set(selected.map((q) => q.id));
  const usedStems = new Set(selected.map((q) => normalizeForComparison(q.enunciado)));
  const availableReserve = reservePool.filter((q) => {
    const norm = normalizeForComparison(q.enunciado);
    return !usedIds.has(q.id) && !usedStems.has(norm);
  });
  const usedReserveIndices = new Set<number>();

  // Track subconcepts of all non-rejected selected questions so replacements maintain conceptual variety
  const keptForTracker = selected.filter((q) => verdictMap.get(q.id)?.status !== 'reject');
  const subconceptTracker = createSubconceptTracker(keptForTracker);

  const pickReplacementFromReserve = (): StudyQuestion | null => {
    // Pass 1: prefer reserve question without subconcept or stem conflict
    for (let idx = 0; idx < availableReserve.length; idx += 1) {
      if (usedReserveIndices.has(idx)) continue;
      const cand = availableReserve[idx];
      const norm = normalizeForComparison(cand.enunciado);
      if (norm.length > 0 && usedStems.has(norm)) continue;
      if (!hasSubconceptConflict(cand, subconceptTracker)) {
        usedReserveIndices.add(idx);
        if (norm.length > 0) usedStems.add(norm);
        registerSelectedSubconcept(subconceptTracker, cand);
        return cand;
      }
    }
    // Pass 2: fallback if every remaining reserve item shares a subconcept (still strictly unique stem)
    for (let idx = 0; idx < availableReserve.length; idx += 1) {
      if (usedReserveIndices.has(idx)) continue;
      const cand = availableReserve[idx];
      const norm = normalizeForComparison(cand.enunciado);
      if (norm.length > 0 && usedStems.has(norm)) continue;
      usedReserveIndices.add(idx);
      if (norm.length > 0) usedStems.add(norm);
      registerSelectedSubconcept(subconceptTracker, cand);
      return cand;
    }
    return null;
  };

  let fixedCount = 0;
  let rejectedCount = 0;
  let replacedCount = 0;
  const notes: SimulacroVerificationReport['notes'] = [];
  const verifiedQuestions: StudyQuestion[] = [];

  for (let i = 0; i < selected.length; i++) {
    const q = selected[i];
    const verdict = verdictMap.get(q.id);

    if (!verdict || verdict.status === 'ok') {
      verifiedQuestions.push(q);
      continue;
    }

    if (verdict.status === 'fix') {
      const nextStem = verdict.correctedEnunciado
        ? sanitizeQuestionStem(verdict.correctedEnunciado)
        : q.enunciado;
      const currentCorrectIdx = getCorrectOptionIndex(q.opciones);
      const nextCorrectIdx: 0 | 1 | 2 =
        verdict.correctedCorrecta === 0 ||
        verdict.correctedCorrecta === 1 ||
        verdict.correctedCorrecta === 2
          ? verdict.correctedCorrecta
          : currentCorrectIdx;

      // Never allow AI verifier to rewrite intentional misspellings/tildes in orthography questions
      const protectOrtho = isOrthographyOrGrammarQuestion(q.enunciado, q.tema);
      const nextTexts: [string, string, string] =
        !protectOrtho && verdict.correctedOpciones && verdict.correctedOpciones.length === 3
          ? [
              sanitizeOptionText(verdict.correctedOpciones[0]),
              sanitizeOptionText(verdict.correctedOpciones[1]),
              sanitizeOptionText(verdict.correctedOpciones[2]),
            ]
          : [q.opciones[0].texto, q.opciones[1].texto, q.opciones[2].texto];

      const normOpts = nextTexts.map((o) =>
        o
          .trim()
          .replace(/\.+$/, '')
          .replace(/\s+/g, ' ')
          .toLowerCase()
      );
      const origNormStem = normalizeForComparison(q.enunciado);
      const nextNormStem = normalizeForComparison(nextStem);
      const collidesWithAnotherStem =
        nextNormStem.length > 0 && nextNormStem !== origNormStem && usedStems.has(nextNormStem);

      const fixIsValid =
        nextStem.length >= 12 &&
        nextTexts.every((o) => o.length >= 1) &&
        new Set(normOpts).size === 3 &&
        !collidesWithAnotherStem;

      if (fixIsValid) {
        if (nextNormStem.length > 0) usedStems.add(nextNormStem);
        const nextOpcionesRaw: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
          { texto: nextTexts[0], esCorrecta: nextCorrectIdx === 0 },
          { texto: nextTexts[1], esCorrecta: nextCorrectIdx === 1 },
          { texto: nextTexts[2], esCorrecta: nextCorrectIdx === 2 },
        ];
        const enforced = enforceDependentOptionRule(nextOpcionesRaw, q.permitirBarajado);

        fixedCount += 1;
        notes.push({
          questionNumber: verifiedQuestions.length + 1,
          questionId: q.id,
          action: 'fixed',
          reason: verdict.reason || 'Corrección jurídica/técnica aplicada por el filtro.',
        });
        verifiedQuestions.push({
          ...q,
          enunciado: nextStem,
          opciones: enforced.opciones,
          permitirBarajado: enforced.permitirBarajado,
        });
        continue;
      }
    }

    rejectedCount += 1;
    const replacement = pickReplacementFromReserve();
    if (replacement) {
      replacedCount += 1;
      notes.push({
        questionNumber: verifiedQuestions.length + 1,
        questionId: q.id,
        action: 'replaced',
        reason:
          verdict.reason || 'Pregunta descartada por incorrección o ambigüedad y sustituida.',
      });
      verifiedQuestions.push(replacement);
    } else {
      notes.push({
        questionId: q.id,
        action: 'rejected',
        reason: verdict.reason || 'Pregunta descartada por incorrección o ambigüedad.',
      });
    }
  }

  return {
    verifiedQuestions,
    fixedCount,
    rejectedCount,
    replacedCount,
    notes,
  };
}
