import {
  CURRENT_AUDIT_VERSION,
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionBlock,
  type StudyQuestionOption,
} from '../types/study';
import {
  detectExpired2026Provision,
  evaluateSingleValidOptionRule,
  isOrthographyOrGrammarQuestion,
  normalizeImportTypography,
  normalizeStemForDuplicateCheck,
  preCleanOption,
  preCleanStem,
  preserveOriginalOrthographyOptions,
} from './importAuditPipeline.ts';
import {
  enforceDependentOptionRule,
  getCorrectOptionIndex,
  normalizeStudyBlock,
} from './studyQuestionV2.ts';

export const REAUDIT_BATCH_SIZE = 15;
export const REAUDIT_BATCH_DELAY_MS = 1000;
export const REAUDIT_VERSION = CURRENT_AUDIT_VERSION;

export type ReauditScope = 'pending' | 'all';

export type ReauditFlag =
  | 'CLAVE_CORREGIDA'
  | 'ACTUALIZADA'
  | 'ANULABLE'
  | 'DUPLICADA'
  | 'SIN_CAMBIOS';

export type ReauditCategory = 'amarilla' | 'roja' | 'verde';

export type ReauditAction = 'update' | 'delete' | 'keep';

export interface BankReauditServerItem {
  id: string;
  bloque: StudyQuestionBlock | string;
  tema: number | null;
  enunciado: string;
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  claveCorregida: boolean;
  motivoCambioClave?: string;
  textoActualizado: boolean;
  motivoActualizacion?: string;
  anulable: boolean;
  motivoAnulable?: string;
  cumpleEnunciadoA?: boolean;
  cumpleEnunciadoB?: boolean;
  cumpleEnunciadoC?: boolean;
  analisisOpciones?: string;
}

export interface DuplicateMatchInfo {
  duplicateOfId: string;
  duplicateOfEnunciado: string;
}

export interface BankReauditItem {
  id: string;
  original: StudyQuestion;
  proposed: StudyQuestion;
  originalCorrectIndex: 0 | 1 | 2;
  proposedCorrectIndex: 0 | 1 | 2;
  category: ReauditCategory;
  flags: ReauditFlag[];
  action: ReauditAction;
  claveCorregida: boolean;
  textoActualizado: boolean;
  anulable: boolean;
  duplicada: boolean;
  duplicateOfId?: string;
  duplicateOfEnunciado?: string;
  motivoCambioClave?: string;
  motivoActualizacion?: string;
  motivoAnulable?: string;
  analisisOpciones?: string;
  manuallyEdited?: boolean;
}

export interface BankReauditSummary {
  total: number;
  sinCambios: number;
  modificadas: number;
  claveCorregida: number;
  actualizadas: number;
  anulables: number;
  duplicadas: number;
  rojas: number;
  incidencias: number;
  toUpdateCount: number;
  toDeleteCount: number;
  toKeepStampCount: number;
}

export interface BankReauditCommitPlan {
  updates: StudyQuestion[];
  deleteIds: string[];
  updatedContentCount: number;
  keptStampedCount: number;
  deletedCount: number;
}

const GENERIC_STEM_FOR_DUP_RE =
  /^(?:senale|indique|cual\s+de\s+las\s+siguientes|de\s+las\s+siguientes|identifique|marque|elija|seleccione)\b.{0,70}$/i;

export function isPendingReaudit(q: Pick<StudyQuestion, 'auditVersion'>): boolean {
  return q.auditVersion !== REAUDIT_VERSION;
}

export function countPendingReaudit(bank: readonly StudyQuestion[]): number {
  let count = 0;
  for (const q of bank) {
    if (isPendingReaudit(q)) count += 1;
  }
  return count;
}

export function selectQuestionsForReaudit(
  bank: readonly StudyQuestion[],
  scope: ReauditScope
): StudyQuestion[] {
  if (scope === 'all') return bank.slice();
  return bank.filter(isPendingReaudit);
}

export function chunkQuestionsForReaudit(
  questions: readonly StudyQuestion[],
  batchSize = REAUDIT_BATCH_SIZE
): StudyQuestion[][] {
  const safeSize = Math.max(1, Math.min(25, Math.round(batchSize)));
  const batches: StudyQuestion[][] = [];
  for (let i = 0; i < questions.length; i += safeSize) {
    batches.push(questions.slice(i, i + safeSize));
  }
  return batches;
}

function buildDuplicateFingerprint(q: StudyQuestion): string {
  const normStem = normalizeStemForDuplicateCheck(q.enunciado);
  if (normStem.length < 8) return '';

  const needsOptionsDisambiguation =
    isOrthographyOrGrammarQuestion(q.enunciado, q.tema) ||
    normStem.length < 45 ||
    GENERIC_STEM_FOR_DUP_RE.test(normStem);

  if (!needsOptionsDisambiguation) {
    return normStem;
  }

  const sortedOpts = q.opciones
    .map((o) => normalizeStemForDuplicateCheck(o.texto))
    .sort()
    .join('|');
  return `${normStem}||${sortedOpts}`;
}

/**
 * Scans the entire existing question bank and detects duplicate questions.
 * Prefers retaining already-audited (2026-v2) or earliest-timestamped questions as canonical,
 * returning a map of duplicate questionId -> canonical match info.
 */
export function detectBankDuplicateMap(
  fullBank: readonly StudyQuestion[]
): Map<string, DuplicateMatchInfo> {
  // Deterministic priority: already 2026-v2 first, then oldest ts, then original order
  const ordered = fullBank
    .map((q, idx) => ({ q, idx }))
    .sort((a, b) => {
      const aAudited = a.q.auditVersion === REAUDIT_VERSION ? 0 : 1;
      const bAudited = b.q.auditVersion === REAUDIT_VERSION ? 0 : 1;
      if (aAudited !== bAudited) return aAudited - bAudited;
      const aTs = typeof a.q.ts === 'number' ? a.q.ts : Number.MAX_SAFE_INTEGER;
      const bTs = typeof b.q.ts === 'number' ? b.q.ts : Number.MAX_SAFE_INTEGER;
      if (aTs !== bTs) return aTs - bTs;
      return a.idx - b.idx;
    });

  const canonicalByKey = new Map<string, StudyQuestion>();
  const duplicates = new Map<string, DuplicateMatchInfo>();

  for (const { q } of ordered) {
    const key = buildDuplicateFingerprint(q);
    if (!key) continue;
    const existing = canonicalByKey.get(key);
    if (existing && existing.id !== q.id) {
      duplicates.set(q.id, {
        duplicateOfId: existing.id,
        duplicateOfEnunciado: existing.enunciado,
      });
    } else if (!existing) {
      canonicalByKey.set(key, q);
    }
  }

  return duplicates;
}

function normalizeForMeaningfulDiff(text: string): string {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasMeaningfulTextChange(
  original: StudyQuestion,
  proposedStem: string,
  proposedOpts: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption],
  proposedTema: number | null,
  proposedBloque: StudyQuestionBlock
): boolean {
  if (original.bloque !== proposedBloque) return true;
  if (original.tema !== proposedTema) return true;
  if (
    normalizeForMeaningfulDiff(original.enunciado) !== normalizeForMeaningfulDiff(proposedStem)
  ) {
    return true;
  }
  for (let i = 0; i < 3; i += 1) {
    if (
      normalizeForMeaningfulDiff(original.opciones[i].texto) !==
      normalizeForMeaningfulDiff(proposedOpts[i].texto)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Combines the original saved bank question, the Gemini re-audit verdict, and
 * full-bank duplicate detection into a Staging review item.
 *
 * Strict invariants:
 * - Preserves `id`, `origen`, `ts`, and Schema v2 structure intact.
 * - Never auto-corrects deliberate misspellings/tildes in orthography/grammar questions.
 * - Forces ANULABLE if 0 or >1 options satisfy the stem or if a 2026 expired deadline is detected.
 * - Default actions:
 *   - Amarilla (CLAVE_CORREGIDA / ACTUALIZADA) -> 'update' (checked to apply change)
 *   - Roja (ANULABLE / DUPLICADA) -> 'delete' (checked to delete, user may uncheck to keep)
 *   - Verde (SIN_CAMBIOS) -> 'keep' (unchanged content, stamped auditVersion: '2026-v2')
 */
export function buildBankReauditItem(
  original: StudyQuestion,
  audited: BankReauditServerItem,
  duplicateMatch?: DuplicateMatchInfo
): BankReauditItem {
  const originalCorrectIndex = getCorrectOptionIndex(original.opciones);

  const bloque = normalizeStudyBlock(audited.bloque, original.bloque);
  const tema: number | null =
    bloque === 'TEORIA'
      ? typeof audited.tema === 'number' &&
        Number.isInteger(audited.tema) &&
        audited.tema >= 1 &&
        audited.tema <= 45
        ? audited.tema
        : original.tema ?? 1
      : null;

  const preserveOrthography = isOrthographyOrGrammarQuestion(original.enunciado, tema ?? original.tema);

  const rawStem = preCleanStem(audited.enunciado || original.enunciado).text || original.enunciado;
  const baseCorrectIdx = (() => {
    try {
      return getCorrectOptionIndex(audited.opciones);
    } catch {
      return originalCorrectIndex;
    }
  })();

  const singleRule = evaluateSingleValidOptionRule({
    cumpleA: audited.cumpleEnunciadoA,
    cumpleB: audited.cumpleEnunciadoB,
    cumpleC: audited.cumpleEnunciadoC,
    analisisOpciones: audited.analisisOpciones,
    currentAnulable: Boolean(audited.anulable),
    currentMotivo: audited.motivoAnulable,
    currentCorrecta: baseCorrectIdx,
  });

  let nextOptions: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    {
      texto:
        preCleanOption(audited.opciones[0]?.texto || original.opciones[0].texto, {
          preserveOrthography,
        }).text || original.opciones[0].texto,
      esCorrecta: singleRule.correcta === 0,
    },
    {
      texto:
        preCleanOption(audited.opciones[1]?.texto || original.opciones[1].texto, {
          preserveOrthography,
        }).text || original.opciones[1].texto,
      esCorrecta: singleRule.correcta === 1,
    },
    {
      texto:
        preCleanOption(audited.opciones[2]?.texto || original.opciones[2].texto, {
          preserveOrthography,
        }).text || original.opciones[2].texto,
      esCorrecta: singleRule.correcta === 2,
    },
  ];

  // Hard safeguard for Orthography/Grammar questions: restore literal original PDF spellings
  if (preserveOrthography) {
    const preserved = preserveOriginalOrthographyOptions({
      enunciado: original.enunciado,
      tema: tema ?? original.tema,
      originalOptions: [
        original.opciones[0].texto,
        original.opciones[1].texto,
        original.opciones[2].texto,
      ],
      auditedOptions: nextOptions,
    });
    nextOptions = preserved.opciones;
  }

  const enforced = enforceDependentOptionRule(nextOptions, audited.permitirBarajado ?? original.permitirBarajado);
  const proposedCorrectIndex = getCorrectOptionIndex(enforced.opciones);

  const expiredReason = detectExpired2026Provision(rawStem, [
    enforced.opciones[0].texto,
    enforced.opciones[1].texto,
    enforced.opciones[2].texto,
  ]);

  const anulable = singleRule.anulable || Boolean(expiredReason);
  const duplicada = Boolean(duplicateMatch);

  const claveCorregida =
    !anulable &&
    (proposedCorrectIndex !== originalCorrectIndex ||
      (Boolean(audited.claveCorregida) && proposedCorrectIndex !== originalCorrectIndex));

  const meaningfulTextDiff = hasMeaningfulTextChange(
    original,
    rawStem,
    enforced.opciones,
    tema,
    bloque
  );
  const textoActualizado =
    !anulable && (meaningfulTextDiff || (Boolean(audited.textoActualizado) && meaningfulTextDiff));

  const flags: ReauditFlag[] = [];
  if (anulable) flags.push('ANULABLE');
  if (duplicada) flags.push('DUPLICADA');
  if (claveCorregida) flags.push('CLAVE_CORREGIDA');
  if (textoActualizado) flags.push('ACTUALIZADA');
  if (flags.length === 0) flags.push('SIN_CAMBIOS');

  const category: ReauditCategory =
    anulable || duplicada
      ? 'roja'
      : claveCorregida || textoActualizado
        ? 'amarilla'
        : 'verde';

  const action: ReauditAction =
    category === 'roja' ? 'delete' : category === 'amarilla' ? 'update' : 'keep';

  const cleanRetro = normalizeImportTypography(
    audited.retroalimentacion || original.retroalimentacion || ''
  ).slice(0, 1500);

  const cleanNota =
    audited.notaActualizacion && audited.notaActualizacion.trim().length > 0
      ? normalizeImportTypography(audited.notaActualizacion).slice(0, 500)
      : audited.motivoActualizacion && textoActualizado
        ? normalizeImportTypography(audited.motivoActualizacion).slice(0, 500)
        : original.notaActualizacion;

  const proposed: StudyQuestion =
    category === 'verde'
      ? {
          ...original,
          // Keep original wording untouched when SIN_CAMBIOS; fill feedback only if it was blank
          retroalimentacion: original.retroalimentacion.trim() ? original.retroalimentacion : cleanRetro,
          auditVersion: REAUDIT_VERSION,
          topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
        }
      : {
          id: original.id,
          bloque,
          tema,
          enunciado: rawStem.slice(0, 1000),
          opciones: enforced.opciones,
          permitirBarajado: enforced.permitirBarajado,
          retroalimentacion: cleanRetro,
          actualizadaBOE: Boolean(audited.actualizadaBOE || original.actualizadaBOE),
          ...(cleanNota ? { notaActualizacion: cleanNota } : {}),
          auditVersion: REAUDIT_VERSION,
          topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
          origen: original.origen,
          ts: original.ts,
        };

  const resolvedMotivoAnulable = anulable
    ? normalizeImportTypography(
        singleRule.motivoAnulable ||
          expiredReason ||
          'Pregunta anulable: 0 o más de 1 opciones válidas, o plazo vencido en 2026.'
      ).slice(0, 450)
    : undefined;

  return {
    id: original.id,
    original,
    proposed,
    originalCorrectIndex,
    proposedCorrectIndex,
    category,
    flags,
    action,
    claveCorregida,
    textoActualizado,
    anulable,
    duplicada,
    duplicateOfId: duplicateMatch?.duplicateOfId,
    duplicateOfEnunciado: duplicateMatch?.duplicateOfEnunciado,
    motivoCambioClave: claveCorregida
      ? normalizeImportTypography(
          audited.motivoCambioClave ||
            'La resolución independiente desde cero indica una opción correcta distinta a la guardada.'
        ).slice(0, 450)
      : undefined,
    motivoActualizacion: textoActualizado
      ? normalizeImportTypography(
          audited.motivoActualizacion ||
            audited.notaActualizacion ||
            'Enunciado u opciones corregidos/actualizados según fuentes vigentes 2026.'
        ).slice(0, 450)
      : undefined,
    motivoAnulable: resolvedMotivoAnulable,
    analisisOpciones: audited.analisisOpciones
      ? normalizeImportTypography(audited.analisisOpciones).slice(0, 500)
      : undefined,
  };
}

export function toggleReauditItemAction(item: BankReauditItem): BankReauditItem {
  if (item.category === 'roja') {
    return {
      ...item,
      action: item.action === 'delete' ? 'keep' : 'delete',
    };
  }
  if (item.category === 'amarilla') {
    return {
      ...item,
      action: item.action === 'update' ? 'keep' : 'update',
    };
  }
  // Verde: allow user to mark for deletion if desired, otherwise keep
  return {
    ...item,
    action: item.action === 'delete' ? 'keep' : 'delete',
  };
}

/**
 * One-tap quick switch of the correct answer (A/B/C) inside Re-audit Staging.
 */
export function applyQuickCorrectIndexToReauditItem(
  item: BankReauditItem,
  newCorrectIndex: 0 | 1 | 2
): BankReauditItem {
  const baseQ = item.action === 'keep' && item.category === 'verde' ? item.original : item.proposed;
  const updatedOpts: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: baseQ.opciones[0].texto, esCorrecta: newCorrectIndex === 0 },
    { texto: baseQ.opciones[1].texto, esCorrecta: newCorrectIndex === 1 },
    { texto: baseQ.opciones[2].texto, esCorrecta: newCorrectIndex === 2 },
  ];
  const enforced = enforceDependentOptionRule(updatedOpts, baseQ.permitirBarajado);
  const finalIdx = getCorrectOptionIndex(enforced.opciones);

  const nextProposed: StudyQuestion = {
    ...baseQ,
    id: item.original.id,
    origen: item.original.origen,
    ts: item.original.ts,
    opciones: enforced.opciones,
    permitirBarajado: enforced.permitirBarajado,
    auditVersion: REAUDIT_VERSION,
  };

  const claveDiff = finalIdx !== item.originalCorrectIndex;
  const nextFlags = new Set<ReauditFlag>(item.flags.filter((f) => f !== 'SIN_CAMBIOS'));
  if (claveDiff) nextFlags.add('CLAVE_CORREGIDA');
  else nextFlags.delete('CLAVE_CORREGIDA');
  if (nextFlags.size === 0) nextFlags.add('SIN_CAMBIOS');

  return {
    ...item,
    proposed: nextProposed,
    proposedCorrectIndex: finalIdx,
    claveCorregida: claveDiff,
    flags: Array.from(nextFlags),
    action: 'update',
    manuallyEdited: true,
  };
}

/**
 * Inline edit inside Re-audit Staging, preserving original id/origen/ts and Schema v2 invariants.
 */
export function applyInlineEditToReauditItem(
  item: BankReauditItem,
  patch: {
    bloque: StudyQuestionBlock;
    tema: number | null;
    enunciado: string;
    optionTexts: [string, string, string];
    correctIdx: 0 | 1 | 2;
    retroalimentacion: string;
    notaActualizacion?: string;
  }
): BankReauditItem {
  const preserveOrthography = isOrthographyOrGrammarQuestion(patch.enunciado, patch.tema);
  const cleanStem = preCleanStem(patch.enunciado).text || patch.enunciado.trim();
  const rawOpts: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    {
      texto: preCleanOption(patch.optionTexts[0], { preserveOrthography }).text || patch.optionTexts[0].trim(),
      esCorrecta: patch.correctIdx === 0,
    },
    {
      texto: preCleanOption(patch.optionTexts[1], { preserveOrthography }).text || patch.optionTexts[1].trim(),
      esCorrecta: patch.correctIdx === 1,
    },
    {
      texto: preCleanOption(patch.optionTexts[2], { preserveOrthography }).text || patch.optionTexts[2].trim(),
      esCorrecta: patch.correctIdx === 2,
    },
  ];
  const enforced = enforceDependentOptionRule(rawOpts, true);
  const finalIdx = getCorrectOptionIndex(enforced.opciones);
  const safeTema =
    patch.bloque === 'TEORIA'
      ? Math.max(1, Math.min(45, Math.round(patch.tema || 1)))
      : null;

  const nextProposed: StudyQuestion = {
    ...item.proposed,
    id: item.original.id,
    origen: item.original.origen,
    ts: item.original.ts,
    bloque: patch.bloque,
    tema: safeTema,
    enunciado: cleanStem.slice(0, 1000),
    opciones: enforced.opciones,
    permitirBarajado: enforced.permitirBarajado,
    retroalimentacion: normalizeImportTypography(patch.retroalimentacion).slice(0, 1500),
    ...(patch.notaActualizacion?.trim()
      ? { notaActualizacion: normalizeImportTypography(patch.notaActualizacion).slice(0, 500) }
      : { notaActualizacion: undefined }),
    auditVersion: REAUDIT_VERSION,
    topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
  };

  const claveDiff = finalIdx !== item.originalCorrectIndex;
  const textDiff = hasMeaningfulTextChange(
    item.original,
    nextProposed.enunciado,
    nextProposed.opciones,
    nextProposed.tema,
    nextProposed.bloque
  );

  const nextFlags: ReauditFlag[] = [];
  if (claveDiff) nextFlags.push('CLAVE_CORREGIDA');
  if (textDiff) nextFlags.push('ACTUALIZADA');
  if (nextFlags.length === 0) nextFlags.push('SIN_CAMBIOS');

  return {
    ...item,
    proposed: nextProposed,
    proposedCorrectIndex: finalIdx,
    claveCorregida: claveDiff,
    textoActualizado: textDiff,
    anulable: false,
    motivoAnulable: undefined,
    category: claveDiff || textDiff ? 'amarilla' : 'verde',
    flags: nextFlags,
    action: 'update',
    manuallyEdited: true,
  };
}

export function summarizeBankReaudit(items: readonly BankReauditItem[]): BankReauditSummary {
  let sinCambios = 0;
  let modificadas = 0;
  let claveCorregida = 0;
  let actualizadas = 0;
  let anulables = 0;
  let duplicadas = 0;
  let rojas = 0;
  let toUpdateCount = 0;
  let toDeleteCount = 0;
  let toKeepStampCount = 0;

  for (const it of items) {
    if (it.category === 'verde') sinCambios += 1;
    else if (it.category === 'amarilla') modificadas += 1;
    else rojas += 1;

    if (it.claveCorregida) claveCorregida += 1;
    if (it.textoActualizado) actualizadas += 1;
    if (it.anulable) anulables += 1;
    if (it.duplicada) duplicadas += 1;

    if (it.action === 'delete') toDeleteCount += 1;
    else if (it.action === 'update') toUpdateCount += 1;
    else toKeepStampCount += 1;
  }

  return {
    total: items.length,
    sinCambios,
    modificadas,
    claveCorregida,
    actualizadas,
    anulables,
    duplicadas,
    rojas,
    incidencias: modificadas + rojas,
    toUpdateCount,
    toDeleteCount,
    toKeepStampCount,
  };
}

/**
 * Produces the final commit plan for Firestore writeBatch + local cache update:
 * - action === 'delete' -> included in `deleteIds`
 * - action === 'update' -> proposed question saved with id, origen, ts intact & auditVersion = '2026-v2'
 * - action === 'keep'   -> original question saved untouched + stamped auditVersion = '2026-v2'
 */
export function buildReauditCommitPlan(
  items: readonly BankReauditItem[]
): BankReauditCommitPlan {
  const updates: StudyQuestion[] = [];
  const deleteIds: string[] = [];
  let updatedContentCount = 0;
  let keptStampedCount = 0;

  for (const item of items) {
    if (item.action === 'delete') {
      deleteIds.push(item.original.id);
      continue;
    }
    if (item.action === 'update') {
      updates.push({
        ...item.proposed,
        id: item.original.id,
        origen: item.original.origen,
        ts: item.original.ts,
        auditVersion: REAUDIT_VERSION,
        topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
      });
      updatedContentCount += 1;
      continue;
    }
    // action === 'keep': keep original untouched, stamp auditVersion so it isn't re-audited again
    updates.push({
      ...item.original,
      auditVersion: REAUDIT_VERSION,
      topicVerifiedVersion: item.original.topicVerifiedVersion || CURRENT_TOPIC_AUDIT_VERSION,
    });
    keptStampedCount += 1;
  }

  return {
    updates,
    deleteIds,
    updatedContentCount,
    keptStampedCount,
    deletedCount: deleteIds.length,
  };
}

export interface ReauditBatchHttpErrorInput {
  status: number;
  batchNumber?: number;
  totalBatches?: number;
  apiError?: string | null;
  rawBody?: string | null;
}

function extractReadableBodySnippet(rawBody?: string | null): string {
  if (!rawBody || typeof rawBody !== 'string') return '';
  const stripped = rawBody
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return '';
  return stripped.slice(0, 180);
}

/**
 * Formats an HTTP error from `/api/study/reaudit-bank-batch` so the UI ALWAYS displays
 * both the HTTP status code and the concrete reason returned by the server/API
 * (e.g., missing API key, exhausted quota, model not found, or missing static-host endpoint).
 */
export function formatReauditBatchHttpError(input: ReauditBatchHttpErrorInput): string {
  const { status, batchNumber, totalBatches, apiError, rawBody } = input;
  const batchPrefix =
    typeof batchNumber === 'number' && typeof totalBatches === 'number' && totalBatches > 0
      ? `Error en el lote ${batchNumber} de ${totalBatches} (HTTP ${status}): `
      : `Error en la re-auditoría (HTTP ${status}): `;

  const cleanApiError = typeof apiError === 'string' ? apiError.trim() : '';
  if (cleanApiError) {
    const withoutDupCode = cleanApiError.replace(new RegExp(`\\s*\\(HTTP\\s*${status}\\)`, 'gi'), '').trim();
    return `${batchPrefix}${withoutDupCode}`;
  }

  if (status === 404) {
    const snippet = extractReadableBodySnippet(rawBody);
    const isModelNotFound = /model|gemini|generatecontent/i.test(snippet);
    if (isModelNotFound) {
      return `${batchPrefix}modelo de Gemini no encontrado o no soportado (${snippet}).`;
    }
    return `${batchPrefix}no se encontró el endpoint /api/study/reaudit-bank-batch en el despliegue (comprueba que las funciones serverless /api estén activas y GEMINI_API_KEY configurada).`;
  }

  if (status === 401 || status === 403) {
    return `${batchPrefix}clave de API de Gemini no válida o sin permisos.`;
  }

  if (status === 429) {
    return `${batchPrefix}cuota de peticiones de Gemini agotada temporalmente. Espera unos segundos y pulsa «Reintentar».`;
  }

  if (status === 503) {
    return `${batchPrefix}servicio de Gemini no disponible o clave GEMINI_API_KEY sin configurar en el servidor.`;
  }

  if (status === 504) {
    return `${batchPrefix}tiempo de espera agotado al procesar el lote. Pulsa «Reintentar» para continuar.`;
  }

  const snippet = extractReadableBodySnippet(rawBody);
  if (snippet) {
    return `${batchPrefix}${snippet}`;
  }

  return `${batchPrefix}la API devolvió una respuesta inesperada. Pulsa «Reintentar».`;
}

/**
 * Returns true for permanent server/key configuration errors that should fail fast
 * instead of wasting retry backoff windows (e.g. missing GEMINI_API_KEY on Vercel/server).
 */
export function isNonRetryableReauditConfigError(params: {
  status: number;
  errorCode?: string | null;
  apiError?: string | null;
}): boolean {
  if (params.errorCode === 'MISSING_API_KEY') return true;
  if (params.status === 401 || params.status === 403 || params.status === 404) return true;
  const lower = (params.apiError || '').toLowerCase();
  return (
    lower.includes('gemini_api_key') &&
    (lower.includes('no se encontró') ||
      lower.includes('no configurada') ||
      lower.includes('sin configurar') ||
      lower.includes('environment variables'))
  );
}


