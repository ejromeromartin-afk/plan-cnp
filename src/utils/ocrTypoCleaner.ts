import type { StudyQuestion, StudyQuestionOption } from '../types/study';
import { hasDependentOptionPhrase } from './studyQuestionV2';

export interface TextCleanResult {
  cleaned: string;
  changed: boolean;
  reasons: string[];
}

export interface TypoFieldDiff {
  field: 'enunciado' | 'opcionA' | 'opcionB' | 'opcionC' | 'retroalimentacion';
  label: string;
  before: string;
  after: string;
  reasons: string[];
}

export interface TypoFixCandidate {
  questionId: string;
  original: StudyQuestion;
  updated: StudyQuestion;
  diffs: TypoFieldDiff[];
  reasons: string[];
}

export interface SuspiciousIssue {
  code: 'isolated_letter' | 'missing_open_question' | 'lowercase_option' | 'repeated_punctuation';
  label: string;
  detail: string;
}

export interface SuspiciousQuestionItem {
  questionId: string;
  question: StudyQuestion;
  issues: SuspiciousIssue[];
}

export interface BankTypoAnalysis {
  autoFixes: TypoFixCandidate[];
  suspicious: SuspiciousQuestionItem[];
}

interface InterrogativeRule {
  pattern: RegExp;
  replacement: string | ((...args: string[]) => string);
  label: string;
}

const INTERROGATIVE_RULES: InterrogativeRule[] = [
  {
    pattern: /¿\s*ué(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: (m) => (m.includes('É') ? '¿QUÉ' : '¿Qué'),
    label: '¿ué → ¿Qué',
  },
  {
    pattern: /¿\s*uál(es)?(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: (_m, plural = '') => `¿Cuál${plural}`,
    label: '¿uál → ¿Cuál',
  },
  {
    pattern: /¿\s*uándo(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: '¿Cuándo',
    label: '¿uándo → ¿Cuándo',
  },
  {
    pattern: /¿\s*uánt([oa]s?)(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: (_m, ending = 'o') => `¿Cuánt${ending}`,
    label: '¿uánto → ¿Cuánto',
  },
  {
    pattern: /¿\s*ómo(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: '¿Cómo',
    label: '¿ómo → ¿Cómo',
  },
  {
    pattern: /¿\s*ónde(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: '¿Dónde',
    label: '¿ónde → ¿Dónde',
  },
  {
    pattern: /¿\s*uién(es)?(?=\b|[.,;:?!)\s]|$)/gi,
    replacement: (_m, plural = '') => `¿Quién${plural}`,
    label: '¿uién → ¿Quién',
  },
];

const VALID_SPANISH_SINGLE_LETTERS = new Set(['a', 'e', 'o', 'u', 'y']);

/**
 * Applies 100% deterministic, safe local OCR text fixes (zero AI/network).
 */
export function cleanOcrText(raw: string): TextCleanResult {
  if (typeof raw !== 'string') {
    return { cleaned: '', changed: false, reasons: [] };
  }

  let text = raw;
  const reasonSet = new Set<string>();

  // 1. Clean corrupted OCR characters, zero-width/control chars, and broken typographic quotes
  const beforeChars = text;
  text = text
    .replace(/\u00AD/g, '') // soft hyphen
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // zero-width / BOM
    .replace(/\u00A0/g, ' ') // non-breaking space
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'");
  if (text !== beforeChars) {
    reasonSet.add('Caracteres OCR corruptos');
  }

  // 2. Fix broken Spanish interrogative OCR prefixes (¿ué, ¿uál, ¿uándo, ¿uánto, ¿ómo, ¿ónde, ¿uién)
  for (const rule of INTERROGATIVE_RULES) {
    const prev = text;
    text =
      typeof rule.replacement === 'string'
        ? text.replace(rule.pattern, rule.replacement)
        : text.replace(rule.pattern, rule.replacement);
    if (text !== prev) {
      reasonSet.add(rule.label);
    }
  }

  // 3. Heal unnecessary mid-sentence line breaks (\n inside sentences)
  if (/[\r\n]/.test(text)) {
    const beforeBreaks = text;
    // Normalize CRLF/CR to LF
    text = text.replace(/\r\n?/g, '\n');
    // Join hyphenated line wraps (e.g. "adminis-\ntración" -> "administración")
    text = text.replace(/([a-záéíóúüñ])-\n([a-záéíóúüñ])/gi, '$1$2');
    // Join line breaks that occur mid-sentence (not preceded by sentence terminator or colon,
    // and not followed by bullet/list marker)
    text = text.replace(
      /([^\n.:;?!])\n+(?![ \t]*(?:[-•*–—]|\d+[.)]|[a-cA-C]\)))/g,
      '$1 '
    );
    // Collapse excess blank lines to single space in single-paragraph fields
    text = text.replace(/[ \t]*\n[ \t]*/g, ' ');
    if (text !== beforeBreaks) {
      reasonSet.add('Salto de línea innecesario');
    }
  }

  // 4. Collapse double/multiple spaces and tabs
  const beforeSpaces = text;
  text = text.replace(/[ \t]{2,}/g, ' ');
  if (text !== beforeSpaces) {
    reasonSet.add('Espacios dobles');
  }

  // 5. Remove stray spaces before punctuation (, . : ; ? !) and right after ¿ / ¡ / (
  const beforePunct = text;
  text = text
    .replace(/\s+([,.:;?!)\]])/g, '$1')
    .replace(/([¿¡(\[])\s+/g, '$1');
  if (text !== beforePunct) {
    reasonSet.add('Espacio antes de signo');
  }

  // 6. Trim outer whitespace
  const trimmed = text.trim();
  if (trimmed !== text) {
    text = trimmed;
    reasonSet.add('Espacios sobrantes');
  }

  return {
    cleaned: text,
    changed: text !== raw,
    reasons: Array.from(reasonSet),
  };
}

/**
 * Checks a single question for suspicious OCR defects that require human review.
 */
export function detectSuspiciousTypoIssues(question: StudyQuestion): SuspiciousIssue[] {
  const issues: SuspiciousIssue[] = [];

  const checkIsolatedLetters = (text: string, fieldLabel: string): string | null => {
    // Match standalone lowercase single letters surrounded by whitespace or punctuation,
    // excluding valid Spanish single-letter words (a, e, o, u, y) and ordinal/abbreviation patterns like "n.º" or "a)".
    const regex = /(?:^|\s)([a-zñ])(?=\s|$|[,;:?!])(?!\s*[.)ºª])/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const letter = match[1];
      if (VALID_SPANISH_SINGLE_LETTERS.has(letter)) continue;
      // Ignore mathematical/algebraic variable patterns like "x = 2" or "n + 1"
      const afterSlice = text.slice(match.index + match[0].length, match.index + match[0].length + 6);
      if (/^\s*[=+\-*/<>×÷]/.test(afterSlice)) continue;
      return `${fieldLabel}: letra aislada "${letter}"`;
    }
    return null;
  };

  // 1. Isolated single-letter words (e.g. " n ") in enunciado or options
  const isolatedHits: string[] = [];
  const enunHit = checkIsolatedLetters(question.enunciado, 'Enunciado');
  if (enunHit) isolatedHits.push(enunHit);
  question.opciones.forEach((opt, idx) => {
    const letter = ['A', 'B', 'C'][idx] ?? String(idx + 1);
    const optHit = checkIsolatedLetters(opt.texto, `Opción ${letter}`);
    if (optHit) isolatedHits.push(optHit);
  });
  if (isolatedHits.length > 0) {
    issues.push({
      code: 'isolated_letter',
      label: 'Letra suelta sospechosa',
      detail: isolatedHits.join(' · '),
    });
  }

  // 2. Question ending in '?' without opening '¿'
  const trimmedEnun = question.enunciado.trim();
  if (trimmedEnun.endsWith('?') && !trimmedEnun.includes('¿')) {
    issues.push({
      code: 'missing_open_question',
      label: 'Falta "¿"',
      detail: 'El enunciado termina en "?" sin signo de apertura "¿".',
    });
  }

  // 3. Option starting with a lowercase letter
  const lowercaseOpts: string[] = [];
  question.opciones.forEach((opt, idx) => {
    const trimmed = opt.texto.trim();
    if (!trimmed) return;
    // Ignore deliberate option-style references or units/formulas (e.g. "km/h", "cm", "kg")
    if (/^(?:mm|cm|dm|km|mg|kg|ml|dl|cl|m\/s|km\/h)\b/.test(trimmed)) return;
    if (/^[a-záéíóúüñ]/.test(trimmed)) {
      const letter = ['A', 'B', 'C'][idx] ?? String(idx + 1);
      lowercaseOpts.push(`Opción ${letter} ("${trimmed.slice(0, 22)}${trimmed.length > 22 ? '…' : ''}")`);
    }
  });
  if (lowercaseOpts.length > 0) {
    issues.push({
      code: 'lowercase_option',
      label: 'Opción en minúscula',
      detail: lowercaseOpts.join(' · '),
    });
  }

  // 4. Repeated punctuation signs (,, ?? :: ;; !! or exactly two dots .. not part of ...)
  const repeatedPattern = /(?:,,|\?\?|::|;;|!!|(?<!\.)\.\.(?!\.))/;
  const repeatedHits: string[] = [];
  if (repeatedPattern.test(question.enunciado)) {
    const m = question.enunciado.match(repeatedPattern);
    repeatedHits.push(`Enunciado ("${m?.[0] ?? ''}")`);
  }
  question.opciones.forEach((opt, idx) => {
    const m = opt.texto.match(repeatedPattern);
    if (m) {
      const letter = ['A', 'B', 'C'][idx] ?? String(idx + 1);
      repeatedHits.push(`Opción ${letter} ("${m[0]}")`);
    }
  });
  if (repeatedPattern.test(question.retroalimentacion)) {
    const m = question.retroalimentacion.match(repeatedPattern);
    repeatedHits.push(`Retroalimentación ("${m?.[0] ?? ''}")`);
  }
  if (repeatedHits.length > 0) {
    issues.push({
      code: 'repeated_punctuation',
      label: 'Signos repetidos',
      detail: repeatedHits.join(' · '),
    });
  }

  return issues;
}

/**
 * Scans the entire question bank 100% locally (0 € / zero AI calls) and returns:
 * - `autoFixes`: questions with safe deterministic OCR fixes and Antes -> Después diffs
 * - `suspicious`: questions requiring manual review via the quick Editor
 */
export function analyzeBankForTypos(questions: StudyQuestion[]): BankTypoAnalysis {
  const autoFixes: TypoFixCandidate[] = [];
  const suspicious: SuspiciousQuestionItem[] = [];

  for (const q of questions) {
    const diffs: TypoFieldDiff[] = [];
    const reasonSet = new Set<string>();

    const enunRes = cleanOcrText(q.enunciado);
    if (enunRes.changed && enunRes.cleaned.length >= 5) {
      diffs.push({
        field: 'enunciado',
        label: 'Enunciado',
        before: q.enunciado,
        after: enunRes.cleaned,
        reasons: enunRes.reasons,
      });
      enunRes.reasons.forEach((r) => reasonSet.add(r));
    }

    const optFields: Array<'opcionA' | 'opcionB' | 'opcionC'> = ['opcionA', 'opcionB', 'opcionC'];
    const optLabels = ['Opción A', 'Opción B', 'Opción C'];
    const nextOptions = q.opciones.map((opt, idx): StudyQuestionOption => {
      const res = cleanOcrText(opt.texto);
      if (res.changed && res.cleaned.length >= 1) {
        diffs.push({
          field: optFields[idx],
          label: optLabels[idx],
          before: opt.texto,
          after: res.cleaned,
          reasons: res.reasons,
        });
        res.reasons.forEach((r) => reasonSet.add(r));
        return { ...opt, texto: res.cleaned };
      }
      return opt;
    }) as [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];

    const retroRes = cleanOcrText(q.retroalimentacion || '');
    if (retroRes.changed) {
      diffs.push({
        field: 'retroalimentacion',
        label: 'Retroalimentación',
        before: q.retroalimentacion || '',
        after: retroRes.cleaned,
        reasons: retroRes.reasons,
      });
      retroRes.reasons.forEach((r) => reasonSet.add(r));
    }

    let candidateQuestion = q;
    if (diffs.length > 0) {
      const nextEnun = enunRes.changed && enunRes.cleaned.length >= 5 ? enunRes.cleaned : q.enunciado;
      const nextRetro = retroRes.changed ? retroRes.cleaned : q.retroalimentacion;
      const hasDependent = nextOptions.some((o) => hasDependentOptionPhrase(o.texto));
      const updated: StudyQuestion = {
        ...q,
        enunciado: nextEnun.slice(0, 1000),
        opciones: [
          { ...nextOptions[0], texto: nextOptions[0].texto.slice(0, 400) },
          { ...nextOptions[1], texto: nextOptions[1].texto.slice(0, 400) },
          { ...nextOptions[2], texto: nextOptions[2].texto.slice(0, 400) },
        ],
        permitirBarajado: !hasDependent,
        retroalimentacion: nextRetro.slice(0, 1500),
      };
      autoFixes.push({
        questionId: q.id,
        original: q,
        updated,
        diffs,
        reasons: Array.from(reasonSet),
      });
      candidateQuestion = updated;
    }

    // Detect suspicious patterns on the question (evaluate current text; if auto-fixed, check remaining issues)
    const suspiciousIssues = detectSuspiciousTypoIssues(candidateQuestion);
    if (suspiciousIssues.length > 0) {
      suspicious.push({
        questionId: q.id,
        question: q,
        issues: suspiciousIssues,
      });
    }
  }

  return { autoFixes, suspicious };
}
