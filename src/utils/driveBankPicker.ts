import type { AuditedImportItemPayload, PreCleanedCandidate } from './importAuditPipeline';
import { matchFilenameToTema } from './driveTopicMatcher';

export interface DriveBrowserItem {
  id: string;
  targetId: string;
  name: string;
  kind: 'folder' | 'pdf';
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  source?: 'my_drive' | 'shared';
  matchedTema?: number | null;
}

export function formatDriveFileSize(sizeBytes?: string | number | null): string {
  const num = typeof sizeBytes === 'number' ? sizeBytes : Number(sizeBytes);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num < 1024) return `${Math.round(num)} B`;
  if (num < 1024 * 1024) return `${Math.round(num / 1024)} KB`;
  const mb = num / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 1 : 2).replace('.', ',')} MB`;
}

export function formatDriveModifiedShort(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

function normalizeSearchStr(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function sortDriveBrowserItems(
  items: DriveBrowserItem[],
  mode: 'folder' | 'recent' = 'folder'
): DriveBrowserItem[] {
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (mode === 'recent' && a.kind === 'pdf' && b.kind === 'pdf') {
      const ta = a.modifiedTime ? Date.parse(a.modifiedTime) || 0 : 0;
      const tb = b.modifiedTime ? Date.parse(b.modifiedTime) || 0 : 0;
      if (ta !== tb) return tb - ta;
    }
    return a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' });
  });
}

export function filterDriveBrowserItems(
  items: DriveBrowserItem[],
  searchTerm: string
): DriveBrowserItem[] {
  const needle = normalizeSearchStr(searchTerm);
  if (!needle) return items;
  return items.filter((item) => {
    const hay = normalizeSearchStr(item.name);
    if (hay.includes(needle)) return true;
    const tema = item.matchedTema ?? matchFilenameToTema(item.name);
    if (tema !== null && (`tema ${tema}`.includes(needle) || `t${tema}` === needle)) {
      return true;
    }
    return false;
  });
}

export function ensurePdfFilename(rawName: string): string {
  const trimmed = (rawName || 'preguntas_drive.pdf').trim();
  if (!trimmed) return 'preguntas_drive.pdf';
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
}

/**
 * Builds valid AuditedImportItemPayload items from locally parsed & pre-cleaned PDF test questions
 * when the AI audit endpoint is unavailable (e.g. quota exhausted, offline, or static deployment),
 * so the user NEVER loses extracted questions from their PDF and can still review & save them in Staging.
 */
export function buildLocalAuditedFallbackPayloads(params: {
  candidates: PreCleanedCandidate[];
  fallbackTema: number;
  reasonNote?: string;
}): AuditedImportItemPayload[] {
  const { candidates, fallbackTema, reasonNote } = params;
  const safeTema = Math.max(1, Math.min(45, Math.round(fallbackTema || 1)));
  const cleanNote =
    (reasonNote || '').trim() ||
    'Extraída localmente del PDF sin auditoría IA (revisa clave antes de guardar).';

  return candidates.map((cand) => {
    const resolvedTema =
      typeof cand.temaHint === 'number' && cand.temaHint >= 1 && cand.temaHint <= 45
        ? Math.round(cand.temaHint)
        : safeTema;
    const hasKey = cand.pdfOriginalCorrecta !== null;
    const correctIdx: 0 | 1 | 2 = cand.pdfOriginalCorrecta ?? 0;

    const baseRetro = [cand.refHint, cand.expHint].filter(Boolean).join(' · ').trim();
    const retroalimentacion =
      baseRetro ||
      (hasKey
        ? 'Clave extraída directamente de la plantilla de respuestas del PDF.'
        : 'Clave no detectada en el PDF: revisa y marca la opción correcta en la pantalla de revisión.');

    return {
      tempId: cand.tempId,
      bloque: cand.bloqueHint || 'TEORIA',
      tema: resolvedTema,
      enunciado: cand.enunciado,
      opciones: cand.opciones,
      correcta: correctIdx,
      retroalimentacion,
      actualizadaBOE: false,
      notaActualizacion: hasKey ? cleanNote : `${cleanNote} Clave no detectada en el PDF.`,
      anulable: !hasKey,
      motivoAnulable: !hasKey
        ? 'Sin plantilla de respuestas detectada automáticamente en el PDF (marca la clave correcta para importarla).'
        : undefined,
      respuestaCorregida: false,
      pdfOriginalCorrecta: cand.pdfOriginalCorrecta,
      origen: cand.origen,
      preCleanApplied: cand.preCleanApplied,
    };
  });
}
