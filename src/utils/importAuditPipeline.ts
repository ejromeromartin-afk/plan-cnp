import type {
  StudyQuestion,
  StudyQuestionBlock,
  StudyQuestionOption,
} from '../types/study';
import {
  enforceDependentOptionRule,
  getCorrectOptionIndex,
  normalizeStudyQuestionV2,
} from './studyQuestionV2.ts';

export type StagingAuditFlag =
  | 'ANULABLE'
  | 'DUPLICADA'
  | 'ACTUALIZADA_BOE'
  | 'RESPUESTA_CORREGIDA';

export type StagingStatus = 'verde' | 'amarilla' | 'roja';

export interface PreCleanedCandidate {
  tempId: string;
  enunciado: string;
  opciones: [string, string, string];
  pdfOriginalCorrecta: 0 | 1 | 2 | null;
  temaHint: number | null;
  bloqueHint?: StudyQuestionBlock;
  refHint?: string;
  expHint?: string;
  origen: string;
  preCleanApplied: string[];
}

export interface AuditedImportItemPayload {
  tempId?: string;
  bloque: StudyQuestionBlock | string;
  tema: number | null;
  enunciado: string;
  opciones:
    | [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption]
    | [string, string, string];
  correcta?: 0 | 1 | 2;
  permitirBarajado?: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  anulable?: boolean;
  motivoAnulable?: string;
  cumpleEnunciadoA?: boolean;
  cumpleEnunciadoB?: boolean;
  cumpleEnunciadoC?: boolean;
  analisisOpciones?: string;
  respuestaCorregida?: boolean;
  motivoCambioRespuesta?: string;
  pdfOriginalCorrecta?: 0 | 1 | 2 | null;
  origen?: string;
  preCleanApplied?: string[];
}

export interface StagedImportQuestion {
  tempId: string;
  question: StudyQuestion;
  originalPdfCorrectIndex: 0 | 1 | 2 | null;
  status: StagingStatus;
  flags: StagingAuditFlag[];
  selected: boolean;
  anulable: boolean;
  motivoAnulable?: string;
  respuestaCorregida: boolean;
  motivoCambioRespuesta?: string;
  duplicateMatchId?: string;
  preCleanApplied: string[];
  sourceFileName: string;
}

export interface StagingCounts {
  total: number;
  verdes: number;
  amarillas: number;
  rojas: number;
  selected: number;
  anulables: number;
  duplicadas: number;
  actualizadasBOE: number;
  respuestasCorregidas: number;
}

// ============================================================================
// PHASE 1: DETERMINISTIC PRE-CLEANING (REGEX)
// ============================================================================

const ANSWER_MARK_PATTERNS: RegExp[] = [
  /(?:^|\s)[\[(]\s*[xX✓✔]\s*[\])](?=\s|$|[.,;:])/g,
  /(?:^|\s)[*✓✔☑✅](?=\s|$|[.,;:])/g,
  /\s*\*+\s*$/g,
  /^\s*\*+\s*/g,
  /\s*[\[(]\s*(?:correcta|ok|soluci[oó]n|v[aá]lida)\s*[\])]\s*$/gi,
];

const ACADEMY_WATERMARK_PATTERNS: RegExp[] = [
  /\b(?:DEPOL|GEOPOL|JURISPOL|EBPOL|ZETAPOL|ACOPOL|PROVANCE|EDUPOL|OFIPOL|INOPOL|CORPOREPOL|SESPOL)\b(?:\s*[-–—|·:]\s*[\wÁÉÍÓÚÑáéíóúñ0-9./]+)?/gi,
  /(?:©|\(c\))?\s*RESERVADOS\s+TODOS\s+LOS\s+DERECHOS\.?/gi,
  /TODOS\s+LOS\s+DERECHOS\s+RESERVADOS\.?/gi,
  /PROHIBIDA\s+SU\s+REPRODUCCI[OÓ]N(?:\s+TOTAL\s+O\s+PARCIAL)?\.?/gi,
  /\bSIMULACRO(?:\s+(?:INTENSIVO|GENERAL|OFICIAL|PARCIAL|ESCALA\s+B[ÁA]SICA|DE\s+EXAMEN|N[º°.]?\s*\d+|[A-Z0-9_-]{1,12})){1,4}\b/gi,
  /\bCONOCIMIENTOS\s+ESCALA\s+B[ÁA]SICA\b/gi,
  /\bNOTA\s+DE\s+CORTE?\b[^\n.;]*/gi,
  /\b(?:https?:\/\/|www\.)[^\s]+/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  /\b(?:VALENCIA|MADRID|LEGAN[ÉE]S|M[ÁA]LAGA|[ÁA]VILA)(?:\s*[-·|,/]?\s*(?:VALENCIA|MADRID|LEGAN[ÉE]S|M[ÁA]LAGA|[ÁA]VILA)){1,4}\b/gi,
  /\b(?:P[áa]g\.?|P[áa]gina|Page)\s*\d{1,3}(?:\s*(?:de|\/)\s*\d{1,3})?\b/gi,
  /\bRETRO(?:ALIMENTACI[ÓO]N)?\s*:\s*.*$/gi,
  /\bLa\s+respuesta\s+correcta\s+es\s*:\s*.*$/gi,
  /\bexamen\s+20\d{2}\b/gi,
];

const TRAILING_PAGE_NUM_RE = /\s+(?:[-–—|]\s*\d{1,3}\s*[-–—|]?|\d{1,3}\s*\/\s*\d{1,3})\s*$/;
const OPTION_LEAD_PREFIX_RE = /^\s*(?:\([a-dA-D]\)|[a-dA-D]\s*(?:\.\s*[-–—]|[).:\-–]))\s+/;
const STEM_LEAD_NUM_DASH_RE = /^\s*(?:pregunta\s*)?\d{1,3}\s*(?:\.\s*[-–—]+\s*|[).:\-–ºª]+\s*)/i;

// ============================================================================
// ORTHOGRAPHY / GRAMMAR PROTECTION + STRICT SINGLE-ANSWER + 2026 EXPIRY GUARDS
// ============================================================================

const ORTHOGRAPHY_LEXICON_STEM_RE =
  /\b(?:(?:in)?correctamente\s+escrit[ao]s?|(?:mal|bien)\s+escrit[ao]s?|error(?:es)?\s+ortogr[aá]fic[oa]s?|falta(?:s)?\s+de\s+ortograf[ií]a|ortogr[aá]ficamente|ortograf[ií]a|acentuad[ao]s?|acentuaci[oó]n|(?:lleva|llevar|sin|con)\s+tilde|tilde\s+diacr[ií]tica|palabra(?:s)?\s+(?:llana|aguda|esdr[uú]jula|sobresdr[uú]jula|grave|hom[oó]fona|par[oó]nima|sin[oó]nima|ant[oó]nima)s?|graf[ií]a|diptongo|hiato|triptongo|extranjerismo|l[eé]xico|may[uú]scula|min[uú]scula|diccionario\s+de\s+la\s+(?:lengua|rae)|seg[uú]n\s+la\s+rae)\b/i;

const GRAMMAR_TOPIC_ORTHO_HINT_RE =
  /\b(?:escrit[ao]s?|palabra|t[eé]rmino|vocablo|ortograf|acentu|tilde|significado|raya|guion|comillas|puntuaci[oó]n|plural|femenino|conjugaci[oó]n|participio|gerundio)\b/i;

/**
 * Returns true when a question tests Spanish orthography, accentuation, spelling,
 * or lexicon (where deliberate misspellings/tildes in options MUST be preserved verbatim).
 */
export function isOrthographyOrGrammarQuestion(
  enunciado: string,
  tema?: number | null
): boolean {
  const stem = String(enunciado || '').trim();
  if (!stem) return false;
  if (ORTHOGRAPHY_LEXICON_STEM_RE.test(stem)) return true;
  if ((tema === 36 || tema === 37) && GRAMMAR_TOPIC_ORTHO_HINT_RE.test(stem)) {
    return true;
  }
  return false;
}

/**
 * Restores original PDF option spellings verbatim for orthography/grammar questions
 * whenever an AI audit pass attempted to silently "correct" an intentional misspelling
 * or accent error in the options.
 */
export function preserveOriginalOrthographyOptions(params: {
  enunciado: string;
  tema?: number | null;
  originalOptions: readonly [string, string, string];
  auditedOptions: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
}): {
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  restored: boolean;
} {
  if (!isOrthographyOrGrammarQuestion(params.enunciado, params.tema)) {
    return { opciones: params.auditedOptions, restored: false };
  }

  let restored = false;
  const next = params.auditedOptions.map((opt, idx) => {
    const orig = preCleanOption(params.originalOptions[idx], { preserveOrthography: true }).text;
    if (!orig) return opt;
    if (opt.texto !== orig) {
      restored = true;
      return { ...opt, texto: orig };
    }
    return opt;
  }) as [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];

  return { opciones: next, restored };
}

/**
 * Evaluates independent per-option truthiness verdicts (a, b, c) returned by Gemini.
 * If 0 options satisfy the stem or >1 options satisfy the stem simultaneously,
 * enforces anulable = true with an explicit Spanish reason.
 */
export function evaluateSingleValidOptionRule(params: {
  cumpleA?: boolean;
  cumpleB?: boolean;
  cumpleC?: boolean;
  analisisOpciones?: string;
  currentAnulable: boolean;
  currentMotivo?: string;
  currentCorrecta: 0 | 1 | 2;
}): {
  anulable: boolean;
  motivoAnulable?: string;
  correcta: 0 | 1 | 2;
} {
  const hasAllVerdicts =
    typeof params.cumpleA === 'boolean' &&
    typeof params.cumpleB === 'boolean' &&
    typeof params.cumpleC === 'boolean';

  if (!hasAllVerdicts) {
    return {
      anulable: params.currentAnulable,
      motivoAnulable: params.currentMotivo,
      correcta: params.currentCorrecta,
    };
  }

  const flags = [params.cumpleA!, params.cumpleB!, params.cumpleC!];
  const letters = ['a)', 'b)', 'c)'] as const;
  const validIndices: Array<0 | 1 | 2> = [];
  flags.forEach((ok, idx) => {
    if (ok) validIndices.push(idx as 0 | 1 | 2);
  });

  const detail = params.analisisOpciones ? ` ${params.analisisOpciones.trim()}` : '';

  if (validIndices.length === 0) {
    const baseReason =
      params.currentMotivo?.trim() ||
      `Ninguna de las tres opciones (a, b, c) cumple jurídicamente lo que exige el enunciado.${detail}`.trim();
    return {
      anulable: true,
      motivoAnulable: baseReason,
      correcta: params.currentCorrecta,
    };
  }

  if (validIndices.length > 1) {
    const validLabel = validIndices.map((i) => letters[i]).join(' y ');
    const baseReason =
      params.currentMotivo?.trim() ||
      `Más de una opción cumple lo exigido por el enunciado (${validLabel} son válidas simultáneamente).${detail}`.trim();
    return {
      anulable: true,
      motivoAnulable: baseReason,
      correcta: validIndices[0],
    };
  }

  return {
    anulable: params.currentAnulable,
    motivoAnulable: params.currentMotivo,
    correcta: validIndices[0],
  };
}

const EXPIRED_LMD_DA8_RE =
  /(?:disposici[oó]n\s+adicional\s+(?:octava|8[ªa.]?)|d\.?\s*a\.?\s*8[ªa.]?).{0,120}(?:memoria\s+democr[aá]tica|20\/2022)|(?:memoria\s+democr[aá]tica|ley\s+20\/2022).{0,120}(?:disposici[oó]n\s+adicional\s+(?:octava|8[ªa.]?)|d\.?\s*a\.?\s*8[ªa.]?|plazo\s+(?:para\s+)?(?:optar|solicitar)\s+(?:a\s+la\s+)?nacionalidad)/i;

/**
 * Deterministic 2026 temporal validity guard:
 * Catches questions based on legal deadlines already closed in 2026 (such as DA 8ª
 * of Ley 20/2022 de Memoria Democrática, closed in October 2025).
 */
export function detectExpired2026Provision(
  enunciado: string,
  opciones: readonly string[]
): string | null {
  const combined = `${enunciado || ''} ${(opciones || []).join(' ')}`;
  if (EXPIRED_LMD_DA8_RE.test(combined)) {
    // Allow purely historical questions explicitly stating it expired/ended in October 2025
    if (/(?:finaliz[oó]|vencid[oa]|expir[oó]|cerr[oó])\s+(?:en\s+)?(?:octubre\s+de\s+)?2025/i.test(combined)) {
      return null;
    }
    return 'Plazo legal vencido en 2026: la DA 8ª de la Ley 20/2022 de Memoria Democrática cerró definitivamente su plazo de solicitud en octubre de 2025.';
  }
  return null;
}

/**
 * Strips stray answer marks such as (X), (x), [X], *, ✓, ✔ from an option string.
 * Reports whether an inline answer marker was detected.
 */
export function stripAnswerMarksFromOption(raw: string): {
  text: string;
  hadAnswerMark: boolean;
} {
  let current = String(raw || '');
  let hadAnswerMark = false;

  for (const re of ANSWER_MARK_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(current)) {
      hadAnswerMark = true;
      re.lastIndex = 0;
      current = current.replace(re, ' ');
    }
  }

  return {
    text: current.replace(/\s+/g, ' ').trim(),
    hadAnswerMark,
  };
}

/**
 * Removes academy names, watermarks, copyright footers, URLs, and loose page numbers.
 */
export function stripAcademyArtifacts(raw: string): {
  text: string;
  cleaned: boolean;
} {
  let current = String(raw || '');
  const original = current;

  for (const re of ACADEMY_WATERMARK_PATTERNS) {
    re.lastIndex = 0;
    current = current.replace(re, ' ');
  }

  // Trailing standalone page counters like "- 14 -" or "12/20"
  current = current.replace(TRAILING_PAGE_NUM_RE, '');

  // Clean stray separators left behind after watermark removal
  current = current
    .replace(/\s*[|·•]\s*(?=[|·•]|$)/g, ' ')
    .replace(/^\s*[-–—|·•:]+\s*/, '')
    .replace(/\s+[-–—|·•]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    text: current,
    cleaned: current !== original.trim(),
  };
}

/**
 * Normalizes typography:
 * - Fixes "2. - " / "2.- " -> "2. " inside text
 * - Fixes broken OCR hyphenation ("Constitu- ción" -> "Constitución")
 * - Normalizes inline blanks/gaps ("___", ".....", "( ___ )", "[...]") to "______"
 */
export function normalizeImportTypography(raw: string): string {
  return String(raw || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    // Broken Spanish OCR hyphenation
    .replace(/([a-záéíóúñ])-\s+([a-záéíóúñ])/gi, '$1$2')
    // Numbering dash cleanup: "2. - " or "2.- " -> "2. "
    .replace(/\b(\d{1,3})\.\s*[-–—]+\s+/g, '$1. ')
    // Normalize fill-in-the-blank gaps to inline "______"
    .replace(/(?:\[\s*(?:\.{2,}|_{2,})\s*\]|\(\s*(?:\.{3,}|_{2,})\s*\)|_{3,}|\.{4,})/g, '______')
    // Ensure clean spacing around normalized gap when attached to words
    .replace(/([A-Za-zÁÉÍÓÚÑáéíóúñ0-9])______/g, '$1 ______')
    .replace(/______([A-Za-zÁÉÍÓÚÑáéíóúñ0-9])/g, '______ $1')
    .replace(/\s+([,.;:?!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cleans a question stem: removes academy artifacts, leading numbering ("2. - " / "15) "),
 * and normalizes typography and blanks.
 */
export function preCleanStem(raw: string): { text: string; notes: string[] } {
  const notes: string[] = [];
  let text = String(raw || '').trim();

  const noArtifacts = stripAcademyArtifacts(text);
  if (noArtifacts.cleaned) notes.push('Marcas/pies de academia eliminados del enunciado');
  text = noArtifacts.text;

  const beforeNum = text;
  text = text.replace(STEM_LEAD_NUM_DASH_RE, '').trim();
  if (text !== beforeNum) notes.push('Numeración/guion inicial normalizado');

  const typo = normalizeImportTypography(text);
  if (typo !== text) notes.push('Tipografía/huecos normalizados');
  text = typo;

  return { text, notes };
}

/**
 * Cleans a single option string: removes "(X)" / "[X]" / "*", academy artifacts,
 * leading option letter ("a) ", "b.- "), and normalizes typography.
 * When `preserveOrthography` is true, keeps literal spelling/hyphens/accents untouched.
 */
export function preCleanOption(
  raw: string,
  options: { preserveOrthography?: boolean } = {}
): {
  text: string;
  hadAnswerMark: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  let text = String(raw || '').trim();

  const strippedMark = stripAnswerMarksFromOption(text);
  if (strippedMark.hadAnswerMark) notes.push('Marca de respuesta (X)/[*] eliminada');
  text = strippedMark.text;

  const noArtifacts = stripAcademyArtifacts(text);
  if (noArtifacts.cleaned) notes.push('Resto de academia eliminado en opción');
  text = noArtifacts.text;

  text = text.replace(OPTION_LEAD_PREFIX_RE, '').trim();
  if (options.preserveOrthography) {
    text = text
      .replace(/\u00a0/g, ' ')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  } else {
    text = normalizeImportTypography(text);
  }

  return {
    text,
    hadAnswerMark: strippedMark.hadAnswerMark,
    notes,
  };
}

/**
 * Runs deterministic Phase 1 cleaning on a raw extracted question draft before AI auditing.
 */
export function preCleanCandidateQuestion(params: {
  tempId: string;
  enunciado: string;
  opciones: [string, string, string];
  correcta?: number | string | null;
  temaHint?: number | null;
  bloqueHint?: StudyQuestionBlock;
  refHint?: string;
  expHint?: string;
  origen: string;
}): PreCleanedCandidate {
  const stemClean = preCleanStem(params.enunciado);
  const preserveOrthography = isOrthographyOrGrammarQuestion(
    stemClean.text,
    params.temaHint ?? null
  );
  const optCleans = params.opciones.map((o) =>
    preCleanOption(o, { preserveOrthography })
  );

  const noteSet = new Set<string>(stemClean.notes);
  let markedIdx: 0 | 1 | 2 | null = null;
  optCleans.forEach((oc, idx) => {
    oc.notes.forEach((n) => noteSet.add(n));
    if (oc.hadAnswerMark && markedIdx === null) {
      markedIdx = idx as 0 | 1 | 2;
    }
  });

  let pdfOriginalCorrecta: 0 | 1 | 2 | null = markedIdx;
  if (pdfOriginalCorrecta === null && params.correcta !== undefined && params.correcta !== null) {
    if (params.correcta === 0 || params.correcta === '0' || String(params.correcta).trim().toUpperCase() === 'A') {
      pdfOriginalCorrecta = 0;
    } else if (params.correcta === 1 || params.correcta === '1' || String(params.correcta).trim().toUpperCase() === 'B') {
      pdfOriginalCorrecta = 1;
    } else if (params.correcta === 2 || params.correcta === '2' || String(params.correcta).trim().toUpperCase() === 'C') {
      pdfOriginalCorrecta = 2;
    }
  }

  return {
    tempId: params.tempId,
    enunciado: stemClean.text,
    opciones: [optCleans[0].text, optCleans[1].text, optCleans[2].text],
    pdfOriginalCorrecta,
    temaHint:
      typeof params.temaHint === 'number' && params.temaHint >= 1 && params.temaHint <= 45
        ? Math.round(params.temaHint)
        : null,
    bloqueHint: params.bloqueHint,
    refHint: params.refHint ? normalizeImportTypography(params.refHint) : undefined,
    expHint: params.expHint ? normalizeImportTypography(params.expHint) : undefined,
    origen: params.origen.trim().slice(0, 160) || 'PDF Banco',
    preCleanApplied: Array.from(noteSet),
  };
}

// ============================================================================
// PHASE 2 & 3: DUPLICATE DETECTION + STAGING CLASSIFICATION
// ============================================================================

/**
 * Exact normalized stem comparator: lowercase, no accents/diacritics, no punctuation.
 */
export function normalizeStemForDuplicateCheck(enunciado: string): string {
  return String(enunciado || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeStagingStatusAndFlags(params: {
  anulable: boolean;
  duplicada: boolean;
  actualizadaBOE: boolean;
  respuestaCorregida: boolean;
}): { status: StagingStatus; flags: StagingAuditFlag[] } {
  const flags: StagingAuditFlag[] = [];
  if (params.anulable) flags.push('ANULABLE');
  if (params.duplicada) flags.push('DUPLICADA');
  if (params.actualizadaBOE) flags.push('ACTUALIZADA_BOE');
  if (params.respuestaCorregida) flags.push('RESPUESTA_CORREGIDA');

  if (params.anulable || params.duplicada) {
    return { status: 'roja', flags };
  }
  if (params.actualizadaBOE || params.respuestaCorregida) {
    return { status: 'amarilla', flags };
  }
  return { status: 'verde', flags };
}

/**
 * Converts audited server/AI items into Staging review items, enforcing:
 * - Phase 1 regex cleanup as final safety net
 * - Strict Schema v2 shape + dependent-option pinning to c)
 * - Exact duplicate check against current bank AND within the same batch
 * - Automatic color status (verde / amarilla / roja) & default selection
 */
export function buildStagedImportItems(params: {
  auditedItems: AuditedImportItemPayload[];
  existingBank: StudyQuestion[];
  sourceFileName: string;
  defaultOrigen?: string;
}): StagedImportQuestion[] {
  const { auditedItems, existingBank, sourceFileName } = params;
  const fallbackOrigen =
    params.defaultOrigen?.trim().slice(0, 160) ||
    `PDF · ${sourceFileName.replace(/\.pdf$/i, '').slice(0, 60)}`;

  // Build normalized stem index of existing bank
  const existingStemMap = new Map<string, string>();
  for (const q of existingBank) {
    const key = normalizeStemForDuplicateCheck(q.enunciado);
    if (key.length >= 8 && !existingStemMap.has(key)) {
      existingStemMap.set(key, q.id);
    }
  }

  const seenInBatch = new Map<string, string>();
  const usedTempIds = new Set<string>();
  const staged: StagedImportQuestion[] = [];

  for (let i = 0; i < auditedItems.length; i++) {
    const raw = auditedItems[i];
    if (!raw || typeof raw !== 'object') continue;

    const stemClean = preCleanStem(raw.enunciado || '');
    const preserveOrthography = isOrthographyOrGrammarQuestion(stemClean.text, raw.tema);
    const rawOpts: Array<StudyQuestionOption | string> = Array.isArray(raw.opciones)
      ? raw.opciones
      : [];
    if (rawOpts.length !== 3) continue;

    const cleanedOptObjs: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
      {
        texto: preCleanOption(typeof rawOpts[0] === 'string' ? rawOpts[0] : rawOpts[0].texto, {
          preserveOrthography,
        }).text,
        esCorrecta:
          typeof rawOpts[0] === 'string' ? raw.correcta === 0 : Boolean(rawOpts[0].esCorrecta),
      },
      {
        texto: preCleanOption(typeof rawOpts[1] === 'string' ? rawOpts[1] : rawOpts[1].texto, {
          preserveOrthography,
        }).text,
        esCorrecta:
          typeof rawOpts[1] === 'string' ? raw.correcta === 1 : Boolean(rawOpts[1].esCorrecta),
      },
      {
        texto: preCleanOption(typeof rawOpts[2] === 'string' ? rawOpts[2] : rawOpts[2].texto, {
          preserveOrthography,
        }).text,
        esCorrecta:
          typeof rawOpts[2] === 'string' ? raw.correcta === 2 : Boolean(rawOpts[2].esCorrecta),
      },
    ];

    // Ensure strictly 1 esCorrecta === true before normalization
    const trueCount = cleanedOptObjs.filter((o) => o.esCorrecta).length;
    const baseCorrectIdx: 0 | 1 | 2 =
      trueCount === 1
        ? (cleanedOptObjs.findIndex((o) => o.esCorrecta) as 0 | 1 | 2)
        : raw.correcta === 1
        ? 1
        : raw.correcta === 2
        ? 2
        : 0;

    // Enforce independent per-option single-answer validation & 2026 expired-deadline check
    const singleRule = evaluateSingleValidOptionRule({
      cumpleA: raw.cumpleEnunciadoA,
      cumpleB: raw.cumpleEnunciadoB,
      cumpleC: raw.cumpleEnunciadoC,
      analisisOpciones: raw.analisisOpciones,
      currentAnulable: Boolean(raw.anulable),
      currentMotivo: raw.motivoAnulable,
      currentCorrecta: baseCorrectIdx,
    });

    cleanedOptObjs[0].esCorrecta = singleRule.correcta === 0;
    cleanedOptObjs[1].esCorrecta = singleRule.correcta === 1;
    cleanedOptObjs[2].esCorrecta = singleRule.correcta === 2;

    const expiredReason = detectExpired2026Provision(stemClean.text, [
      cleanedOptObjs[0].texto,
      cleanedOptObjs[1].texto,
      cleanedOptObjs[2].texto,
    ]);

    const rawBaseTempId =
      typeof raw.tempId === 'string' && raw.tempId.trim().length > 0
        ? raw.tempId.trim()
        : `stg_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    let tempId = rawBaseTempId;
    if (usedTempIds.has(tempId)) {
      let suffix = 2;
      while (usedTempIds.has(`${rawBaseTempId}_${suffix}`)) {
        suffix += 1;
      }
      tempId = `${rawBaseTempId}_${suffix}`;
    }
    usedTempIds.add(tempId);

    const normalized = normalizeStudyQuestionV2(
      {
        id: `imp_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        bloque: raw.bloque,
        tema: raw.tema,
        enunciado: stemClean.text,
        opciones: cleanedOptObjs,
        permitirBarajado: raw.permitirBarajado,
        retroalimentacion: normalizeImportTypography(raw.retroalimentacion || ''),
        actualizadaBOE: Boolean(raw.actualizadaBOE),
        notaActualizacion: raw.notaActualizacion
          ? normalizeImportTypography(raw.notaActualizacion)
          : undefined,
        origen: raw.origen || fallbackOrigen,
      },
      {
        defaultOrigen: fallbackOrigen,
        defaultActualizadaBOE: false,
      }
    );

    if (!normalized) continue;

    // Duplicate check against existing bank and earlier items in this staging batch
    const normKey = normalizeStemForDuplicateCheck(normalized.enunciado);
    const existingMatch = normKey.length >= 8 ? existingStemMap.get(normKey) : undefined;
    const batchMatch = !existingMatch && normKey.length >= 8 ? seenInBatch.get(normKey) : undefined;
    const duplicateMatchId = existingMatch || batchMatch;
    if (normKey.length >= 8 && !seenInBatch.has(normKey)) {
      seenInBatch.set(normKey, tempId);
    }

    const originalPdfCorrectIndex =
      raw.pdfOriginalCorrecta === 0 ||
      raw.pdfOriginalCorrecta === 1 ||
      raw.pdfOriginalCorrecta === 2
        ? raw.pdfOriginalCorrecta
        : null;

    const finalCorrectIndex = getCorrectOptionIndex(normalized.opciones);
    const respuestaCorregida =
      Boolean(raw.respuestaCorregida) ||
      (originalPdfCorrectIndex !== null &&
        originalPdfCorrectIndex !== finalCorrectIndex &&
        normalized.permitirBarajado);

    const anulable = singleRule.anulable || Boolean(expiredReason);
    const duplicada = Boolean(duplicateMatchId);
    const actualizadaBOE = Boolean(normalized.actualizadaBOE);

    const { status, flags } = computeStagingStatusAndFlags({
      anulable,
      duplicada,
      actualizadaBOE,
      respuestaCorregida,
    });

    const preCleanSet = new Set<string>([
      ...(Array.isArray(raw.preCleanApplied) ? raw.preCleanApplied : []),
      ...stemClean.notes,
    ]);

    const resolvedMotivoAnulable =
      singleRule.motivoAnulable ||
      expiredReason ||
      'Pregunta ambigua, incompleta o sin solución única.';

    staged.push({
      tempId,
      question: normalized,
      originalPdfCorrectIndex,
      status,
      flags,
      selected: status !== 'roja',
      anulable,
      motivoAnulable: anulable ? String(resolvedMotivoAnulable).trim() : undefined,
      respuestaCorregida,
      motivoCambioRespuesta: respuestaCorregida
        ? String(
            raw.motivoCambioRespuesta ||
              'La resolución jurídica independiente difiere de la clave original del PDF.'
          ).trim()
        : undefined,
      duplicateMatchId,
      preCleanApplied: Array.from(preCleanSet),
      sourceFileName,
    });
  }

  return staged;
}

/**
 * Re-validates an edited staging item (enforces dependent-option pinning to c),
 * refreshes duplicate status against bank & siblings, and recalculates color status).
 */
export function updateStagedItemAfterEdit(
  item: StagedImportQuestion,
  patch: {
    bloque: StudyQuestionBlock;
    tema: number | null;
    enunciado: string;
    opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
    retroalimentacion: string;
    actualizadaBOE: boolean;
    notaActualizacion?: string;
    anulable: boolean;
    motivoAnulable?: string;
  },
  existingBank: StudyQuestion[],
  otherStagedItems: StagedImportQuestion[]
): StagedImportQuestion {
  const enforced = enforceDependentOptionRule(patch.opciones, true);
  const cleanStem = preCleanStem(patch.enunciado).text;

  const updatedQuestion: StudyQuestion = {
    ...item.question,
    bloque: patch.bloque,
    tema:
      patch.bloque === 'TEORIA'
        ? Math.max(1, Math.min(45, Math.round(patch.tema || 1)))
        : null,
    enunciado: cleanStem,
    opciones: [
      { texto: preCleanOption(enforced.opciones[0].texto).text, esCorrecta: enforced.opciones[0].esCorrecta },
      { texto: preCleanOption(enforced.opciones[1].texto).text, esCorrecta: enforced.opciones[1].esCorrecta },
      { texto: preCleanOption(enforced.opciones[2].texto).text, esCorrecta: enforced.opciones[2].esCorrecta },
    ],
    permitirBarajado: enforced.permitirBarajado,
    retroalimentacion: normalizeImportTypography(patch.retroalimentacion),
    actualizadaBOE: patch.actualizadaBOE,
    ...(patch.notaActualizacion?.trim()
      ? { notaActualizacion: normalizeImportTypography(patch.notaActualizacion) }
      : { notaActualizacion: undefined }),
  };

  const normKey = normalizeStemForDuplicateCheck(updatedQuestion.enunciado);
  const bankMatch = existingBank.find(
    (q) => normalizeStemForDuplicateCheck(q.enunciado) === normKey
  );
  const siblingMatch = !bankMatch
    ? otherStagedItems.find(
        (s) =>
          s.tempId !== item.tempId &&
          normalizeStemForDuplicateCheck(s.question.enunciado) === normKey
      )
    : undefined;
  const duplicateMatchId = bankMatch?.id || siblingMatch?.tempId;

  const { status, flags } = computeStagingStatusAndFlags({
    anulable: patch.anulable,
    duplicada: Boolean(duplicateMatchId),
    actualizadaBOE: updatedQuestion.actualizadaBOE,
    respuestaCorregida: item.respuestaCorregida,
  });

  return {
    ...item,
    question: updatedQuestion,
    anulable: patch.anulable,
    motivoAnulable: patch.anulable ? patch.motivoAnulable || item.motivoAnulable : undefined,
    duplicateMatchId,
    status,
    flags,
    selected: status !== 'roja' ? true : item.selected,
  };
}

export function summarizeStagingCounts(items: StagedImportQuestion[]): StagingCounts {
  let verdes = 0;
  let amarillas = 0;
  let rojas = 0;
  let selected = 0;
  let anulables = 0;
  let duplicadas = 0;
  let actualizadasBOE = 0;
  let respuestasCorregidas = 0;

  for (const it of items) {
    if (it.status === 'verde') verdes += 1;
    else if (it.status === 'amarilla') amarillas += 1;
    else rojas += 1;
    if (it.selected) selected += 1;
    if (it.flags.includes('ANULABLE')) anulables += 1;
    if (it.flags.includes('DUPLICADA')) duplicadas += 1;
    if (it.flags.includes('ACTUALIZADA_BOE')) actualizadasBOE += 1;
    if (it.flags.includes('RESPUESTA_CORREGIDA')) respuestasCorregidas += 1;
  }

  return {
    total: items.length,
    verdes,
    amarillas,
    rojas,
    selected,
    anulables,
    duplicadas,
    actualizadasBOE,
    respuestasCorregidas,
  };
}
