import type { StudyQuestionBlock, StudyQuestionOption } from '../types/study';
import { matchFilenameToTema } from './driveTopicMatcher';
import { normalizeStudyQuestionV2 } from './studyQuestionV2';

export type BankPdfImportMode = 'extract' | 'generate';

export interface RawBankPdfQuestion {
  bloque?: StudyQuestionBlock | string;
  tema?: number | string | null;
  enunciado?: string;
  opcionA?: string;
  opcionB?: string;
  opcionC?: string;
  opciones?: Array<string | StudyQuestionOption>;
  correcta?: number | string;
  permitirBarajado?: boolean;
  retroalimentacion?: string;
  actualizadaBOE?: boolean;
  notaActualizacion?: string;
  ref?: string;
  exp?: string;
}

export interface SanitizedBankQuestion {
  bloque: StudyQuestionBlock;
  tema: number | null;
  enunciado: string;
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  origen: string;
}

export function resolveFallbackTema(
  requestedTema: number | null | undefined,
  fileName: string
): number {
  if (
    typeof requestedTema === 'number' &&
    Number.isFinite(requestedTema) &&
    requestedTema >= 1 &&
    requestedTema <= 45
  ) {
    return Math.round(requestedTema);
  }
  const detected = matchFilenameToTema(fileName);
  return detected ?? 1;
}

export function parseCorrectOptionIndex(raw: number | string | undefined): 0 | 1 | 2 {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.round(raw);
    if (n === 1) return 1;
    if (n === 2) return 2;
    return 0;
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toUpperCase();
    if (clean === 'B' || clean === '1') return 1;
    if (clean === 'C' || clean === '2') return 2;
  }
  return 0;
}

export function sanitizeImportedBankQuestions(params: {
  rawQuestions: RawBankPdfQuestion[];
  fallbackTema: number;
  sourceLabel: string;
}): SanitizedBankQuestion[] {
  const { rawQuestions, fallbackTema, sourceLabel } = params;
  const safeFallback = Math.max(1, Math.min(45, Math.round(fallbackTema || 1)));
  const cleanSource = sourceLabel.trim().slice(0, 160) || 'PDF Banco';
  const results: SanitizedBankQuestion[] = [];

  for (const item of rawQuestions) {
    if (!item || typeof item !== 'object') continue;
    const enunciado = typeof item.enunciado === 'string' ? item.enunciado.trim() : '';
    if (enunciado.length < 8) continue;

    let opcionesInput: Array<string | StudyQuestionOption> | null = null;
    if (Array.isArray(item.opciones) && item.opciones.length === 3) {
      opcionesInput = item.opciones;
    } else {
      const optA = typeof item.opcionA === 'string' ? item.opcionA.trim() : '';
      const optB = typeof item.opcionB === 'string' ? item.opcionB.trim() : '';
      const optC = typeof item.opcionC === 'string' ? item.opcionC.trim() : '';
      if (optA && optB && optC) {
        opcionesInput = [optA, optB, optC];
      }
    }
    if (!opcionesInput) continue;

    const rawTemaNum = Number(item.tema);
    const resolvedTema =
      Number.isFinite(rawTemaNum) && rawTemaNum >= 1 && rawTemaNum <= 45
        ? Math.round(rawTemaNum)
        : safeFallback;

    const normalized = normalizeStudyQuestionV2(
      {
        bloque: item.bloque || 'TEORIA',
        tema: resolvedTema,
        enunciado: enunciado.slice(0, 950),
        opciones: opcionesInput,
        correcta: parseCorrectOptionIndex(item.correcta),
        permitirBarajado: item.permitirBarajado,
        retroalimentacion: item.retroalimentacion,
        ref: typeof item.ref === 'string' ? item.ref.trim().slice(0, 150) : '',
        exp: typeof item.exp === 'string' ? item.exp.trim().slice(0, 1100) : '',
        actualizadaBOE: item.actualizadaBOE ?? true,
        notaActualizacion: item.notaActualizacion,
        origen: cleanSource,
      },
      { defaultOrigen: cleanSource, defaultActualizadaBOE: true }
    );

    if (!normalized) continue;

    results.push({
      bloque: normalized.bloque,
      tema: normalized.tema,
      enunciado: normalized.enunciado,
      opciones: normalized.opciones,
      permitirBarajado: normalized.permitirBarajado,
      retroalimentacion: normalized.retroalimentacion,
      actualizadaBOE: normalized.actualizadaBOE,
      ...(normalized.notaActualizacion
        ? { notaActualizacion: normalized.notaActualizacion }
        : {}),
      origen: normalized.origen,
    });
  }

  return results;
}
