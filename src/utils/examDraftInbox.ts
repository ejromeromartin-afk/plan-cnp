import {
  CURRENT_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionOption,
} from '../types/study.ts';
import {
  buildStagedImportItems,
  type AuditedImportItemPayload,
  type StagedImportQuestion,
} from './importAuditPipeline.ts';

export type ExamDraftEstado = 'LISTO_PARA_REVISION' | 'IMPORTADO' | 'DESCARTADO';

export interface ExamDraftResumen {
  total: number;
  verdes: number;
  amarillas: number;
  rojas: number;
}

export interface ExternalExamDraft {
  id: string;
  fileId: string;
  nombreArchivo: string;
  estado: ExamDraftEstado;
  fechaAnalisis: string;
  resumen: ExamDraftResumen;
  preguntasJson: string;
}

function toSafeCount(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function normalizeEstado(raw: unknown): ExamDraftEstado {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'IMPORTADO') return 'IMPORTADO';
  if (s === 'DESCARTADO') return 'DESCARTADO';
  return 'LISTO_PARA_REVISION';
}

function normalizeFechaAnalisis(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === 'object') {
    const obj = raw as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      try {
        return obj.toDate().toISOString();
      } catch {
        return '';
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return new Date(obj.seconds * 1000).toISOString();
    }
  }
  return '';
}

function normalizePreguntasJsonField(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) || (raw && typeof raw === 'object')) {
    try {
      return JSON.stringify(raw);
    } catch {
      return '[]';
    }
  }
  return '';
}

/**
 * Normalizes a raw Firestore document from `users/{uid}/borradores_examenes/{docId}`
 * into a strongly typed ExternalExamDraft.
 */
export function normalizeExternalExamDraft(
  docId: string,
  raw: Record<string, unknown> | null | undefined
): ExternalExamDraft | null {
  if (!raw || typeof raw !== 'object') return null;

  const nombreArchivo = String(
    raw.nombreArchivo || raw.fileName || raw.nombre || ''
  ).trim();
  if (!nombreArchivo) return null;

  const rawResumen =
    raw.resumen && typeof raw.resumen === 'object'
      ? (raw.resumen as Record<string, unknown>)
      : {};

  const verdes = toSafeCount(rawResumen.verdes);
  const amarillas = toSafeCount(rawResumen.amarillas);
  const rojas = toSafeCount(rawResumen.rojas);
  const rawTotal = toSafeCount(rawResumen.total);
  const total = rawTotal > 0 ? rawTotal : verdes + amarillas + rojas;

  return {
    id: String(docId || raw.fileId || '').trim() || `draft_${Date.now()}`,
    fileId: String(raw.fileId || docId || '').trim(),
    nombreArchivo,
    estado: normalizeEstado(raw.estado),
    fechaAnalisis: normalizeFechaAnalisis(raw.fechaAnalisis),
    resumen: {
      total,
      verdes,
      amarillas,
      rojas,
    },
    preguntasJson: normalizePreguntasJsonField(raw.preguntasJson),
  };
}

/**
 * Filters and sorts pending external drafts (newest analysis date first).
 */
export function sortPendingExamDrafts(drafts: ExternalExamDraft[]): ExternalExamDraft[] {
  return drafts
    .filter((d) => d.estado === 'LISTO_PARA_REVISION')
    .slice()
    .sort((a, b) => {
      const ta = Date.parse(a.fechaAnalisis) || 0;
      const tb = Date.parse(b.fechaAnalisis) || 0;
      if (tb !== ta) return tb - ta;
      return a.nombreArchivo.localeCompare(b.nombreArchivo, 'es');
    });
}

function stripJsonCodeFences(raw: string): string {
  let text = String(raw || '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return text;
}

function parseLetterOrIndex(val: unknown): 0 | 1 | 2 | undefined {
  if (val === 0 || val === 1 || val === 2) return val;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase().replace(/[).:\s]/g, '');
    if (clean === 'a' || clean === '0') return 0;
    if (clean === 'b' || clean === '1') return 1;
    if (clean === 'c' || clean === '2') return 2;
  }
  return undefined;
}

function parseOptionalNullableIndex(val: unknown): 0 | 1 | 2 | null {
  const idx = parseLetterOrIndex(val);
  return idx === undefined ? null : idx;
}

function coerceOptionTriple(
  rawOpciones: unknown
): [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] | [string, string, string] | null {
  if (!Array.isArray(rawOpciones) || rawOpciones.length < 3) return null;
  const firstThree = rawOpciones.slice(0, 3);

  if (firstThree.every((o) => typeof o === 'string')) {
    return [
      String(firstThree[0]),
      String(firstThree[1]),
      String(firstThree[2]),
    ];
  }

  const mapped: StudyQuestionOption[] = firstThree.map((o) => {
    if (typeof o === 'string') {
      return { texto: o, esCorrecta: false };
    }
    if (o && typeof o === 'object') {
      const rec = o as Record<string, unknown>;
      return {
        texto: String(rec.texto ?? rec.text ?? rec.label ?? ''),
        esCorrecta: Boolean(rec.esCorrecta ?? rec.correcta ?? rec.isCorrect),
      };
    }
    return { texto: '', esCorrecta: false };
  });

  return [mapped[0], mapped[1], mapped[2]];
}

function coerceRecordToAuditedPayload(
  entry: unknown,
  fallbackOrigen: string
): AuditedImportItemPayload | null {
  if (!entry || typeof entry !== 'object') return null;
  const rec = entry as Record<string, unknown>;

  // Support pre-staged shape: { question: StudyQuestion, anulable, motivoAnulable, ... }
  const nestedQuestion =
    rec.question && typeof rec.question === 'object'
      ? (rec.question as Record<string, unknown>)
      : null;

  const qSource = nestedQuestion || rec;

  const enunciado = String(
    qSource.enunciado ?? qSource.pregunta ?? qSource.stem ?? ''
  ).trim();
  const opciones = coerceOptionTriple(qSource.opciones ?? qSource.options);
  if (!enunciado || !opciones) return null;

  const rawTema = qSource.tema;
  const parsedTema =
    rawTema === null || rawTema === undefined || rawTema === ''
      ? null
      : Number.isFinite(Number(rawTema))
      ? Number(rawTema)
      : null;

  const correcta =
    parseLetterOrIndex(qSource.correcta) ??
    parseLetterOrIndex(qSource.respuestaCorrecta) ??
    parseLetterOrIndex(qSource.correctIndex);

  const rawAnulable = Boolean(
    rec.anulable ??
      qSource.anulable ??
      (Array.isArray(rec.flags) && rec.flags.includes('ANULABLE'))
  );

  const rawRespuestaCorregida = Boolean(
    rec.respuestaCorregida ??
      qSource.respuestaCorregida ??
      (Array.isArray(rec.flags) && rec.flags.includes('RESPUESTA_CORREGIDA'))
  );

  const pdfOriginalCorrecta =
    parseOptionalNullableIndex(rec.pdfOriginalCorrecta) ??
    parseOptionalNullableIndex(rec.originalPdfCorrectIndex) ??
    parseOptionalNullableIndex(qSource.pdfOriginalCorrecta);

  return {
    tempId: typeof rec.tempId === 'string' ? rec.tempId : undefined,
    bloque: String(qSource.bloque || 'TEORIA'),
    tema: parsedTema,
    enunciado,
    opciones,
    ...(correcta !== undefined ? { correcta } : {}),
    ...(typeof qSource.permitirBarajado === 'boolean'
      ? { permitirBarajado: qSource.permitirBarajado }
      : {}),
    retroalimentacion: String(
      qSource.retroalimentacion ??
        qSource.explicacion ??
        qSource.justificacion ??
        ''
    ),
    actualizadaBOE: Boolean(
      qSource.actualizadaBOE ??
        rec.actualizadaBOE ??
        (Array.isArray(rec.flags) && rec.flags.includes('ACTUALIZADA_BOE'))
    ),
    notaActualizacion:
      typeof (qSource.notaActualizacion ?? rec.notaActualizacion) === 'string'
        ? String(qSource.notaActualizacion ?? rec.notaActualizacion)
        : undefined,
    anulable: rawAnulable,
    motivoAnulable:
      typeof (rec.motivoAnulable ?? qSource.motivoAnulable) === 'string'
        ? String(rec.motivoAnulable ?? qSource.motivoAnulable)
        : undefined,
    ...(typeof rec.cumpleEnunciadoA === 'boolean'
      ? { cumpleEnunciadoA: rec.cumpleEnunciadoA }
      : {}),
    ...(typeof rec.cumpleEnunciadoB === 'boolean'
      ? { cumpleEnunciadoB: rec.cumpleEnunciadoB }
      : {}),
    ...(typeof rec.cumpleEnunciadoC === 'boolean'
      ? { cumpleEnunciadoC: rec.cumpleEnunciadoC }
      : {}),
    ...(typeof rec.analisisOpciones === 'string'
      ? { analisisOpciones: rec.analisisOpciones }
      : {}),
    respuestaCorregida: rawRespuestaCorregida,
    motivoCambioRespuesta:
      typeof (rec.motivoCambioRespuesta ?? qSource.motivoCambioRespuesta) === 'string'
        ? String(rec.motivoCambioRespuesta ?? qSource.motivoCambioRespuesta)
        : undefined,
    pdfOriginalCorrecta,
    origen: String(qSource.origen || rec.origen || fallbackOrigen),
    preCleanApplied: Array.isArray(rec.preCleanApplied)
      ? rec.preCleanApplied.map(String)
      : undefined,
  };
}

/**
 * Parses `preguntasJson` from an external Apps Script draft into ready-to-review
 * `StagedImportQuestion[]` items compatible with `StudyImportStagingModal`, running
 * live duplicate detection against `existingBank` and stamping `auditVersion: "2026-v2"`.
 */
export function parseDraftPreguntasJson(params: {
  preguntasJson: string;
  sourceFileName: string;
  existingBank: StudyQuestion[];
}): { items: StagedImportQuestion[]; parseError?: string } {
  const { preguntasJson, sourceFileName, existingBank } = params;
  const cleaned = stripJsonCodeFences(preguntasJson);
  if (!cleaned) {
    return {
      items: [],
      parseError: 'El borrador no contiene datos en preguntasJson.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      items: [],
      parseError:
        'No se pudo leer preguntasJson: el formato JSON del borrador está incompleto o dañado.',
    };
  }

  let rawArray: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawArray = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const candidate =
      obj.auditedQuestions ?? obj.preguntas ?? obj.items ?? obj.questions;
    if (Array.isArray(candidate)) {
      rawArray = candidate;
    }
  }

  if (!rawArray || rawArray.length === 0) {
    return {
      items: [],
      parseError: 'El borrador no contiene ninguna pregunta válida para revisar.',
    };
  }

  const fallbackOrigen = `Worker · ${sourceFileName.replace(/\.pdf$/i, '').slice(0, 48)}`;
  const auditedPayloads: AuditedImportItemPayload[] = [];
  for (const entry of rawArray) {
    const coerced = coerceRecordToAuditedPayload(entry, fallbackOrigen);
    if (coerced) auditedPayloads.push(coerced);
  }

  if (auditedPayloads.length === 0) {
    return {
      items: [],
      parseError:
        'Las entradas de preguntasJson no tienen enunciado y 3 opciones válidas.',
    };
  }

  const staged = buildStagedImportItems({
    auditedItems: auditedPayloads,
    existingBank,
    sourceFileName,
    defaultOrigen: fallbackOrigen,
  }).map((item) => ({
    ...item,
    question: {
      ...item.question,
      auditVersion: CURRENT_AUDIT_VERSION,
    },
  }));

  return { items: staged };
}

/**
 * Formats an ISO analysis date string concisely in Spanish (e.g. "15 jun · 09:45").
 */
export function formatDraftFechaAnalisis(iso: string): string {
  if (!iso) return 'Reciente';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const datePart = d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
  });
  const timePart = d.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}
