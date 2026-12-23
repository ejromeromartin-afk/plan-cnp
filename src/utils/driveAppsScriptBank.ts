import {
  extractExactTopicNumber,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import { CURRENT_AUDIT_VERSION, type StudyQuestion } from '../types/study';
import {
  normalizeMatchText,
  normalizeStudyQuestionV2,
  resolveQuestionTopicNumber,
} from './studyQuestionV2';
import { classifyQuestionWithStrictHierarchy } from './topicClassifier';

export const DRIVE_APPS_SCRIPT_BANK_URL =
  'https://script.google.com/macros/s/AKfycbxAkYaPcM_9uP8CYWpc_XgdBwrg7ANRhrWaYUj8ePokzFJYfoyGLQW9RO6ko0-YkFzVZA/exec?token=cnp-edu-2026-clave';

export interface RawDriveAppsScriptQuestion {
  id?: string;
  tema?: number | string | null;
  topicNumber?: number | string | null;
  topic?: string | null;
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

  const explicitTopic =
    extractExactTopicNumber(raw.topicNumber) ??
    extractExactTopicNumber(raw.tema) ??
    extractExactTopicNumber(raw.topic);

  const normalized = normalizeStudyQuestionV2(
    {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : undefined,
      bloque: typeof raw.bloque === 'string' ? raw.bloque : 'TEORIA',
      tema: explicitTopic !== null && explicitTopic >= 1 ? explicitTopic : UNCLASSIFIED_TOPIC_NUMBER,
      topicNumber:
        explicitTopic !== null && explicitTopic >= 1 ? explicitTopic : UNCLASSIFIED_TOPIC_NUMBER,
      enunciado,
      opciones: raw.opciones as [string, string, string],
      correcta: parseCorrectIndex(raw.correcta),
      ref,
      exp,
      fuente: fuente || 'Drive Apps Script',
      origen: fuente || 'Drive Apps Script',
      syncSource: 'drive_apps_script',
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

  if (!normalized) return null;

  if (
    normalized.bloque === 'TEORIA' &&
    resolveQuestionTopicNumber(normalized) === UNCLASSIFIED_TOPIC_NUMBER
  ) {
    const strict = classifyQuestionWithStrictHierarchy({
      explicitTopicHint: null,
      question: normalized,
    });
    return {
      ...normalized,
      bloque: strict.bloque,
      tema: strict.bloque === 'TEORIA' ? strict.topicNumber : null,
      topicNumber: strict.topicNumber,
      topicName: strict.topicName,
    };
  }

  return normalized;
}

const NON_DRIVE_PLACEHOLDER_SOURCE_REGEX =
  /^(?:manual|plantilla(?:\s+v\d+)?|importaci[oó]n(?:\s+ia)?|academia|local|test(?:\s+mock)?|borrador|demo|ejemplo|ia(?:\s*·.*)?|generad[ao]s?(?:\s+ia)?|pdf\s*·.*|drive\s+pdf\s*·.*|skewed\s+mock|armas\s+mock|ciber\s+bank|extranjeria\s+bank|english\s+bank|psico\s+bank)$/i;

const KNOWN_REAL_DRIVE_SOURCE_REGEX =
  /(?:\.pdf|\.docx?|\.txt)$|\b(?:ofipol|depol|juripol|jurispol|acpol|edupol|simu\d*|sim\s*\d+|sim\s+control|img_\d+|retro\s+|cuestionario|hoja\s+de\s+respuestas|drive\s+apps\s+script)\b/i;

/**
 * Returns true if a question comes from a real file synced from Google Drive
 * (via Apps Script `fuente` / `syncSource`), excluding manual, template, or synthetic entries.
 */
export function isDriveSourceQuestion(
  q: Pick<StudyQuestion, 'id' | 'origen' | 'fuente' | 'syncSource'>
): boolean {
  if (!q) return false;
  const rawSource = String(q.fuente || q.origen || '').trim();
  if (!rawSource) return false;

  if (q.syncSource === 'drive_apps_script') {
    return !NON_DRIVE_PLACEHOLDER_SOURCE_REGEX.test(rawSource);
  }

  if (q.fuente && q.fuente.trim().length > 0) {
    return !NON_DRIVE_PLACEHOLDER_SOURCE_REGEX.test(q.fuente.trim());
  }

  if (NON_DRIVE_PLACEHOLDER_SOURCE_REGEX.test(rawSource)) {
    return false;
  }

  if (q.id.startsWith('drv_') || KNOWN_REAL_DRIVE_SOURCE_REGEX.test(rawSource)) {
    return true;
  }

  return false;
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
  const seenIds = new Map<string, number>();
  const seenStems = new Map<string, number>();
  const merged: StudyQuestion[] = [];

  for (const q of existing) {
    const idx = merged.length;
    seenIds.set(q.id, idx);
    const stemKey = normalizeQuestionStemKey(q.enunciado);
    if (stemKey && !seenStems.has(stemKey)) seenStems.set(stemKey, idx);
    merged.push(q);
  }

  let addedCount = 0;
  let duplicateCount = 0;

  for (const q of incoming) {
    const stemKey = normalizeQuestionStemKey(q.enunciado);
    const existingIdx =
      seenIds.get(q.id) ?? (stemKey ? seenStems.get(stemKey) : undefined);

    if (existingIdx !== undefined) {
      // Preserve existing text/edits while enriching missing Drive source metadata (`fuente`, `ref`, `syncSource`)
      const current = merged[existingIdx];
      if (
        (!current.fuente && q.fuente) ||
        (!current.ref && q.ref) ||
        (!current.syncSource && q.syncSource)
      ) {
        merged[existingIdx] = {
          ...current,
          ...(current.fuente ? {} : q.fuente ? { fuente: q.fuente } : {}),
          ...(current.ref ? {} : q.ref ? { ref: q.ref } : {}),
          ...(current.syncSource ? {} : q.syncSource ? { syncSource: q.syncSource } : {}),
        };
      }
      duplicateCount += 1;
      continue;
    }

    const idx = merged.length;
    seenIds.set(q.id, idx);
    if (stemKey) seenStems.set(stemKey, idx);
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

function parseTimestampMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Determines whether an incoming Drive Apps Script payload is newer or larger
 * than the metadata currently stored in IndexedDB.
 */
export function shouldApplyDriveBankUpdate(
  storedMeta: DriveBankSyncMeta | null,
  incomingMeta: DriveBankSyncMeta,
  currentLocalCount?: number
): boolean {
  if (!storedMeta) return true;
  if (typeof currentLocalCount === 'number' && currentLocalCount === 0 && incomingMeta.totalPreguntas > 0) {
    return true;
  }

  if (incomingMeta.totalPreguntas > storedMeta.totalPreguntas) {
    return true;
  }

  const incomingMs = parseTimestampMs(incomingMeta.updatedAt);
  const storedMs = parseTimestampMs(storedMeta.updatedAt);
  if (incomingMs !== null && storedMs !== null) {
    if (incomingMs > storedMs) return true;
  } else if (incomingMeta.updatedAt && !storedMeta.updatedAt) {
    return true;
  } else if (
    incomingMeta.updatedAt &&
    storedMeta.updatedAt &&
    incomingMeta.updatedAt > storedMeta.updatedAt
  ) {
    return true;
  }

  return false;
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
