import {
  extractExactTopicNumber,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import type { StudyQuestionBlock, StudyQuestionOption } from '../types/study';
import { matchFilenameToTema } from './driveTopicMatcher';
import { normalizeStudyQuestionV2 } from './studyQuestionV2';
import { classifyQuestionWithStrictHierarchy } from './topicClassifier';

export type BankPdfImportMode = 'extract' | 'generate';

export interface RawBankPdfQuestion {
  bloque?: StudyQuestionBlock | string;
  tema?: number | string | null;
  topicNumber?: number | string | null;
  topic?: string | null;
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
  topicNumber?: number;
  topicName?: string;
  enunciado: string;
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  origen: string;
}

/**
 * Resolves explicit topic from request or filename (1..45).
 * Returns 0 (UNCLASSIFIED_TOPIC_NUMBER) when no explicit topic exists — NEVER defaults to Tema 1.
 */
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
  return detected ?? UNCLASSIFIED_TOPIC_NUMBER;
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
  const safeFallback =
    Number.isFinite(fallbackTema) && fallbackTema >= 1 && fallbackTema <= 45
      ? Math.round(fallbackTema)
      : UNCLASSIFIED_TOPIC_NUMBER;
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

    // Priority 1: Explicit topic tag on the item or document fallback
    const explicitItemTema =
      extractExactTopicNumber(item.topicNumber) ??
      extractExactTopicNumber(item.tema) ??
      extractExactTopicNumber(item.topic);
    const priority1Tema =
      explicitItemTema !== null && explicitItemTema >= 1
        ? explicitItemTema
        : safeFallback >= 1
          ? safeFallback
          : UNCLASSIFIED_TOPIC_NUMBER;

    const normalized = normalizeStudyQuestionV2(
      {
        bloque: item.bloque || 'TEORIA',
        tema: priority1Tema,
        topicNumber: priority1Tema,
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

    // Priority 2: If no explicit document/item topic existed, run deterministic disambiguation (still never defaulting to 1)
    let finalQ = normalized;
    if (normalized.bloque === 'TEORIA' && priority1Tema === UNCLASSIFIED_TOPIC_NUMBER) {
      const strict = classifyQuestionWithStrictHierarchy({
        explicitTopicHint: null,
        question: normalized,
      });
      finalQ = {
        ...normalized,
        bloque: strict.bloque,
        tema: strict.bloque === 'TEORIA' ? strict.topicNumber : null,
        topicNumber: strict.topicNumber,
        topicName: strict.topicName,
      };
    }

    results.push({
      bloque: finalQ.bloque,
      tema: finalQ.tema,
      topicNumber: finalQ.topicNumber,
      topicName: finalQ.topicName,
      enunciado: finalQ.enunciado,
      opciones: finalQ.opciones,
      permitirBarajado: finalQ.permitirBarajado,
      retroalimentacion: finalQ.retroalimentacion,
      actualizadaBOE: finalQ.actualizadaBOE,
      ...(finalQ.notaActualizacion
        ? { notaActualizacion: finalQ.notaActualizacion }
        : {}),
      origen: finalQ.origen,
    });
  }

  return results;
}
