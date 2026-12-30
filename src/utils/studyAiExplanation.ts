import type { StudyQuestion } from '../types/study.ts';
import { getCorrectOptionLetter } from './studyQuestionV2.ts';

export type OptionLetter = 'A' | 'B' | 'C';

export const OPTION_LETTERS: readonly OptionLetter[] = ['A', 'B', 'C'] as const;
export const AI_EXPLANATION_CACHE_KEY = 'plan_cnp_ai_explanations_v2';
export const MAX_CACHED_EXPLANATIONS = 250;

export interface CachedQuestionExplanation {
  questionKey: string;
  correctOption: OptionLetter;
  whyCorrect: string;
  whyOptionWrong: Record<OptionLetter, string>;
  reference: string;
  examTip: string;
  blankHint: string;
  fallbackText?: string;
  modelUsed?: string;
  createdAt: string;
}

export interface DiagnosisBlock {
  status: 'correct' | 'wrong' | 'blank';
  heading: string;
  body: string;
}

export function optionIndexToLetter(idx: number | null | undefined): OptionLetter | null {
  if (idx === 0) return 'A';
  if (idx === 1) return 'B';
  if (idx === 2) return 'C';
  return null;
}

export function normalizeOptionLetter(raw: unknown): OptionLetter | null {
  if (typeof raw === 'number') return optionIndexToLetter(raw);
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[).:\s]/g, '');
  if (cleaned === 'A' || cleaned === 'B' || cleaned === 'C') return cleaned;
  return null;
}

/**
 * Deterministic compact FNV-1a hash used when building cache keys from question content.
 */
function fnv1aHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Generates a stable cache key for a question so repeated revisions across
 * Modo Estudio, test corrections, and retries hit localStorage instantaneously.
 */
export function computeQuestionExplanationKey(question: {
  id?: string;
  enunciado: string;
  opciones: Array<{ texto: string; esCorrecta?: boolean }>;
  correctOption?: OptionLetter;
}): string {
  const correctLetter =
    question.correctOption ||
    (question.opciones.length === 3
      ? getCorrectOptionLetter(
          question.opciones as [
            { texto: string; esCorrecta: boolean },
            { texto: string; esCorrecta: boolean },
            { texto: string; esCorrecta: boolean },
          ]
        )
      : 'A');
  const normStem = String(question.enunciado || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  const normOpts = question.opciones
    .slice(0, 3)
    .map((o) => String(o?.texto || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120))
    .join('|');
  const contentSig = fnv1aHash(`${correctLetter}::${normStem}::${normOpts}`);
  const cleanId =
    typeof question.id === 'string' && question.id.trim().length > 0
      ? question.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
      : '';
  return cleanId ? `q_${cleanId}_${contentSig}` : `qh_${contentSig}`;
}

/**
 * Returns the two distractor option letters in alphabetical order.
 */
export function getDistractorLetters(correctOption: OptionLetter): OptionLetter[] {
  return OPTION_LETTERS.filter((letter) => letter !== correctOption);
}

/**
 * Dynamically adapts Block 1 ("Diagnóstico de tu respuesta") to the user's answer
 * on THIS attempt using the cached 3-option analysis (zero extra Gemini calls).
 */
export function buildDiagnosisBlock(
  explanation: CachedQuestionExplanation,
  userAnswer: OptionLetter | null
): DiagnosisBlock {
  const correct = explanation.correctOption;

  if (userAnswer === null) {
    const hint =
      explanation.blankHint.trim() ||
      `Dato clave para no dejarla en blanco: ${explanation.reference || explanation.whyCorrect}`;
    return {
      status: 'blank',
      heading: `La dejaste en blanco · Clave para asegurar la ${correct}`,
      body: hint,
    };
  }

  if (userAnswer === correct) {
    const firstSentence = extractLeadSentence(explanation.whyCorrect);
    return {
      status: 'correct',
      heading: `Acertaste marcando la ${correct}`,
      body: firstSentence
        ? `Elección correcta: ${firstSentence}`
        : `Has elegido correctamente la opción ${correct}.`,
    };
  }

  const wrongReason =
    explanation.whyOptionWrong[userAnswer]?.trim() ||
    `La opción ${userAnswer} no coincide con el criterio oficial del temario; la correcta es la ${correct}.`;

  return {
    status: 'wrong',
    heading: `Fallaste al marcar la ${userAnswer} (la correcta es la ${correct})`,
    body: wrongReason,
  };
}

function extractLeadSentence(text: string): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const match = clean.match(/^.{15,240}?[.!?](?:\s|$)/);
  if (match) return match[0].trim();
  return clean.length > 220 ? `${clean.slice(0, 217).trim()}...` : clean;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function extractCandidateJsonObject(raw: string): string {
  const unfenced = stripJsonCodeFences(raw);
  if (unfenced.startsWith('{') && unfenced.endsWith('}')) return unfenced;
  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return unfenced.slice(firstBrace, lastBrace + 1).trim();
  }
  return unfenced;
}

/**
 * Parses Gemini's structured JSON response into CachedQuestionExplanation,
 * with automatic fallback to formatted plain text if JSON cannot be parsed.
 */
export function parseAiExplanationPayload(params: {
  rawText: string;
  questionKey: string;
  correctOption: OptionLetter;
  fallbackReference?: string;
  modelUsed?: string;
}): CachedQuestionExplanation {
  const { rawText, questionKey, correctOption, fallbackReference, modelUsed } = params;
  const cleaned = stripJsonCodeFences(rawText || '');
  const jsonCandidate = extractCandidateJsonObject(rawText || '');
  const nowIso = new Date().toISOString();

  try {
    const parsed = JSON.parse(jsonCandidate) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const whyCorrect = String(parsed.whyCorrect || parsed.explicacion || '').trim();
      const rawWrong =
        parsed.whyOptionWrong && typeof parsed.whyOptionWrong === 'object'
          ? (parsed.whyOptionWrong as Record<string, unknown>)
          : {};
      const whyOptionWrong: Record<OptionLetter, string> = {
        A: correctOption === 'A' ? '' : String(rawWrong.A || rawWrong.a || '').trim(),
        B: correctOption === 'B' ? '' : String(rawWrong.B || rawWrong.b || '').trim(),
        C: correctOption === 'C' ? '' : String(rawWrong.C || rawWrong.c || '').trim(),
      };
      const reference = String(
        parsed.reference || parsed.referencia || fallbackReference || 'Temario Oficial CNP'
      )
        .trim()
        .slice(0, 220);
      const examTip = String(parsed.examTip || parsed.regla_memoria || '')
        .trim()
        .slice(0, 360);
      const blankHint = String(parsed.blankHint || parsed.claveBlanco || '')
        .trim()
        .slice(0, 420);

      if (whyCorrect) {
        return {
          questionKey,
          correctOption,
          whyCorrect: whyCorrect.slice(0, 1200),
          whyOptionWrong: {
            A: whyOptionWrong.A.slice(0, 500),
            B: whyOptionWrong.B.slice(0, 500),
            C: whyOptionWrong.C.slice(0, 500),
          },
          reference,
          examTip,
          blankHint,
          modelUsed,
          createdAt: nowIso,
        };
      }
    }
  } catch {
    // Fallback to plain formatted text below
  }

  const safePlain = cleaned.slice(0, 1600) || 'No se pudo estructurar la explicación de esta pregunta.';
  return {
    questionKey,
    correctOption,
    whyCorrect: safePlain,
    whyOptionWrong: { A: '', B: '', C: '' },
    reference: (fallbackReference || 'Temario Oficial CNP').slice(0, 220),
    examTip: '',
    blankHint: '',
    fallbackText: safePlain,
    modelUsed,
    createdAt: nowIso,
  };
}

/**
 * Sanitizes an explanation object returned by the API or stored in localStorage.
 */
export function sanitizeCachedExplanation(
  raw: unknown,
  fallbackKey?: string
): CachedQuestionExplanation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const correctOption = normalizeOptionLetter(obj.correctOption);
  const whyCorrect = String(obj.whyCorrect || obj.explicacion || '').trim();
  if (!correctOption || !whyCorrect) return null;

  const rawWrong =
    obj.whyOptionWrong && typeof obj.whyOptionWrong === 'object'
      ? (obj.whyOptionWrong as Record<string, unknown>)
      : {};

  return {
    questionKey: String(obj.questionKey || fallbackKey || '').trim(),
    correctOption,
    whyCorrect: whyCorrect.slice(0, 1200),
    whyOptionWrong: {
      A: correctOption === 'A' ? '' : String(rawWrong.A || '').trim().slice(0, 500),
      B: correctOption === 'B' ? '' : String(rawWrong.B || '').trim().slice(0, 500),
      C: correctOption === 'C' ? '' : String(rawWrong.C || '').trim().slice(0, 500),
    },
    reference: String(obj.reference || obj.referencia || 'Temario Oficial CNP')
      .trim()
      .slice(0, 220),
    examTip: String(obj.examTip || obj.regla_memoria || '').trim().slice(0, 360),
    blankHint: String(obj.blankHint || '').trim().slice(0, 420),
    ...(typeof obj.fallbackText === 'string' && obj.fallbackText.trim()
      ? { fallbackText: obj.fallbackText.trim().slice(0, 1600) }
      : {}),
    ...(typeof obj.modelUsed === 'string' ? { modelUsed: obj.modelUsed.slice(0, 60) } : {}),
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
  };
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

export function loadAiExplanationCacheMap(
  customStorage?: StorageLike
): Record<string, CachedQuestionExplanation> {
  const storage = resolveStorage(customStorage);
  if (!storage) return {};
  try {
    const raw = storage.getItem(AI_EXPLANATION_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, CachedQuestionExplanation> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = sanitizeCachedExplanation(val, key);
      if (clean && key) {
        out[key] = clean;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadCachedAiExplanation(
  questionKey: string,
  customStorage?: StorageLike
): CachedQuestionExplanation | null {
  if (!questionKey) return null;
  const map = loadAiExplanationCacheMap(customStorage);
  return map[questionKey] ?? null;
}

export function saveCachedAiExplanation(
  entry: CachedQuestionExplanation,
  customStorage?: StorageLike
): void {
  const storage = resolveStorage(customStorage);
  if (!storage || !entry.questionKey) return;
  try {
    const current = loadAiExplanationCacheMap(storage);
    current[entry.questionKey] = entry;
    const keys = Object.keys(current);
    if (keys.length > MAX_CACHED_EXPLANATIONS) {
      const sorted = keys.sort((a, b) =>
        String(current[b]?.createdAt || '').localeCompare(String(current[a]?.createdAt || ''))
      );
      const trimmed: Record<string, CachedQuestionExplanation> = {};
      for (const k of sorted.slice(0, MAX_CACHED_EXPLANATIONS)) {
        trimmed[k] = current[k];
      }
      storage.setItem(AI_EXPLANATION_CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    storage.setItem(AI_EXPLANATION_CACHE_KEY, JSON.stringify(current));
  } catch {
    // Gracefully ignore localStorage quota errors
  }
}

export function getExplanationKeyForStudyQuestion(question: StudyQuestion): string {
  return computeQuestionExplanationKey({
    id: question.id,
    enunciado: question.enunciado,
    opciones: question.opciones,
  });
}
