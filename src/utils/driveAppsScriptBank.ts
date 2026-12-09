import { CURRENT_AUDIT_VERSION, type StudyQuestion } from '../types/study';
import {
  normalizeMatchText,
  normalizeStudyQuestionV2,
} from './studyQuestionV2';

export const DRIVE_APPS_SCRIPT_BANK_URL =
  'https://script.google.com/macros/s/AKfycbxAkYaPcM_9uP8CYWpc_XgdBwrg7ANRhrWaYUj8ePokzFJYfoyGLQW9RO6ko0-YkFzVZA/exec?token=cnp-edu-2026-clave';

export interface RawDriveAppsScriptQuestion {
  id?: string;
  tema?: number | string | null;
  bloque?: string;
  enunciado?: string;
  opciones?: unknown;
  correcta?: number | string;
  ref?: string;
  exp?: string;
  fuente?: string;
  estado?: string;
  motivo?: string;
  ts?: number | string;
}

export interface RawDriveAppsScriptBankPayload {
  version?: number | string;
  updatedAt?: string;
  totalArchivos?: number;
  totalPreguntas?: number;
  customQuestions?: RawDriveAppsScriptQuestion[];
}

export interface DriveBankSyncMeta {
  version: number | string | null;
  updatedAt: string | null;
  totalArchivos: number;
  totalPreguntas: number;
  lastSyncedAt: string;
}

export interface ParsedDriveAppsScriptBank {
  meta: DriveBankSyncMeta;
  questions: StudyQuestion[];
  skippedCount: number;
}

export interface MergeDriveBankResult {
  merged: StudyQuestion[];
  addedCount: number;
  duplicateCount: number;
  totalIncoming: number;
}

/**
 * Normalizes a question stem for accent/punctuation/whitespace-insensitive deduplication.
 */
export function normalizeQuestionStemKey(enunciado: string): string {
  return normalizeMatchText(enunciado)
    .replace(/[¿?¡!.,;:()"'«»\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCorrectIndex(raw: unknown): 0 | 1 | 2 {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    if (rounded === 1) return 1;
    if (rounded === 2) return 2;
    return 0;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().toUpperCase();
    if (cleaned === '1' || cleaned === 'B') return 1;
    if (cleaned === '2' || cleaned === 'C') return 2;
    return 0;
  }
  return 0;
}

/**
 * Maps a single Apps Script JSON question record into a strict Schema v2 StudyQuestion.
 */
export function mapRawDriveQuestionToV2(
  raw: RawDriveAppsScriptQuestion,
  index: number,
  fallbackTs: number
): StudyQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.opciones) || raw.opciones.length !== 3) return null;

  const enunciado = typeof raw.enunciado === 'string' ? raw.enunciado.trim() : '';
  if (enunciado.length < 5) return null;

  const ref = typeof raw.ref === 'string' ? raw.ref.trim() : '';
  const exp = typeof raw.exp === 'string' ? raw.exp.trim() : '';
  const motivo = typeof raw.motivo === 'string' ? raw.motivo.trim() : '';
  const fuente = typeof raw.fuente === 'string' ? raw.fuente.trim() : '';
  const estado = typeof raw.estado === 'string' ? raw.estado.trim().toUpperCase() : '';

  const parsedTs =
    typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0
      ? raw.ts
      : typeof raw.ts === 'string' && Number.isFinite(Number(raw.ts)) && Number(raw.ts) > 0
        ? Number(raw.ts)
        : fallbackTs - index;

  // Questions already verified by Apps Script (VERDE / AMARILLA) carry the current audit stamp
  // so automatic background re-audit does not re-process thousands of already-audited questions.
  const auditVersion =
    estado === 'VERDE' || estado === 'AMARILLA' ? CURRENT_AUDIT_VERSION : undefined;

  return normalizeStudyQuestionV2(
    {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : undefined,
      bloque: typeof raw.bloque === 'string' ? raw.bloque : 'TEORIA',
      tema: raw.tema ?? null,
      enunciado,
      opciones: raw.opciones as [string, string, string],
      correcta: parseCorrectIndex(raw.correcta),
      ref,
      exp,
      fuente: fuente || 'Drive Apps Script',
      origen: fuente || 'Drive Apps Script',
      actualizadaBOE: true,
      notaActualizacion: motivo || undefined,
      auditVersion,
      ts: parsedTs,
    },
    {
      idPrefix: `drv_${index}`,
      defaultOrigen: 'Drive Apps Script',
      defaultActualizadaBOE: true,
      ts: parsedTs,
    }
  );
}

/**
 * Validates and parses the JSON returned by the Google Apps Script endpoint.
 */
export function parseDriveAppsScriptBankPayload(
  raw: unknown,
  syncedAtIso: string = new Date().toISOString()
): ParsedDriveAppsScriptBank {
  if (!raw || typeof raw !== 'object') {
    throw new Error('La respuesta de Google Apps Script no es un objeto JSON válido.');
  }

  const obj = raw as RawDriveAppsScriptBankPayload;
  if (!Array.isArray(obj.customQuestions)) {
    throw new Error('El JSON de Google Apps Script no contiene el array "customQuestions".');
  }

  const fallbackTs = Date.now();
  const questions: StudyQuestion[] = [];
  let skippedCount = 0;

  for (let i = 0; i < obj.customQuestions.length; i += 1) {
    const mapped = mapRawDriveQuestionToV2(obj.customQuestions[i], i, fallbackTs);
    if (mapped) {
      questions.push(mapped);
    } else {
      skippedCount += 1;
    }
  }

  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim().length > 0
      ? obj.updatedAt.trim()
      : null;

  const totalArchivos =
    typeof obj.totalArchivos === 'number' && Number.isFinite(obj.totalArchivos)
      ? Math.max(0, Math.round(obj.totalArchivos))
      : 0;

  const totalPreguntas =
    typeof obj.totalPreguntas === 'number' && Number.isFinite(obj.totalPreguntas)
      ? Math.max(0, Math.round(obj.totalPreguntas))
      : questions.length;

  return {
    meta: {
      version:
        typeof obj.version === 'number' || typeof obj.version === 'string'
          ? obj.version
          : null,
      updatedAt,
      totalArchivos,
      totalPreguntas,
      lastSyncedAt: syncedAtIso,
    },
    questions,
    skippedCount,
  };
}

/**
 * Merges incoming Drive questions into the existing bank without duplicates
 * (deduplicating by exact `id` OR normalized `enunciado`), keeping existing entries intact.
 */
export function mergeDriveBankQuestions(
  existing: readonly StudyQuestion[],
  incoming: readonly StudyQuestion[]
): MergeDriveBankResult {
  const seenIds = new Set<string>();
  const seenStems = new Set<string>();
  const merged: StudyQuestion[] = [];

  for (const q of existing) {
    seenIds.add(q.id);
    const stemKey = normalizeQuestionStemKey(q.enunciado);
    if (stemKey) seenStems.add(stemKey);
    merged.push(q);
  }

  let addedCount = 0;
  let duplicateCount = 0;

  for (const q of incoming) {
    const stemKey = normalizeQuestionStemKey(q.enunciado);
    if (seenIds.has(q.id) || (stemKey && seenStems.has(stemKey))) {
      duplicateCount += 1;
      continue;
    }
    seenIds.add(q.id);
    if (stemKey) seenStems.add(stemKey);
    merged.push(q);
    addedCount += 1;
  }

  merged.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  return {
    merged,
    addedCount,
    duplicateCount,
    totalIncoming: incoming.length,
  };
}

/**
 * Fetches the question bank from Google Apps Script using a CORS-safe simple GET
 * with `{ redirect: "follow" }` and strictly NO custom headers.
 */
export async function fetchDriveAppsScriptBank(
  url: string = DRIVE_APPS_SCRIPT_BANK_URL,
  fetchFn: typeof fetch = fetch
): Promise<ParsedDriveAppsScriptBank> {
  const response = await fetchFn(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(
      `No se pudo descargar el banco desde Drive (HTTP ${response.status}).`
    );
  }
  const data: unknown = await response.json();
  return parseDriveAppsScriptBankPayload(data);
}

/**
 * Formats an ISO `updatedAt` timestamp from Apps Script for Spanish UI display.
 */
export function formatDriveBankUpdatedAt(updatedAt?: string | null): string {
  if (!updatedAt) return 'Sin sincronizar';
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return updatedAt;
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toISOString();
  }
}
