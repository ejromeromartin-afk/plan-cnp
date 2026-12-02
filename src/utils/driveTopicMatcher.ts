import { TEMARIO } from '../data/studyData';

export interface DrivePdfFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  matchedTema: number | null;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Infers the official BOE 2026 topic number (1..45) from a Drive PDF filename.
 * Handles patterns like "Tema 1 - Derecho.pdf", "T04_Union_Europea.pdf",
 * "12. Ley Organica.pdf", "Tema_27_Seguridad.pdf", or title keyword matching.
 */
export function matchFilenameToTema(fileName: string): number | null {
  const clean = fileName.replace(/\.pdf$/i, '').trim();

  // 1. Explicit "Tema 12", "T12", "T.12", "Tema_05", "UD 3"
  const explicit = clean.match(/(?:^|\b)(?:tema|temario|ud|bloque\s*[abc]\s*[-_.]?\s*t?|t)\.?\s*[-_#]?\s*0?(\d{1,2})(?:\b|_)/i);
  if (explicit) {
    const n = parseInt(explicit[1], 10);
    if (n >= 1 && n <= 45) return n;
  }

  // 2. Leading number like "01 - El Derecho.pdf" or "23_Derechos_Humanos.pdf"
  const leading = clean.match(/^0?(\d{1,2})(?:\s*[-_.\)\s]|$)/);
  if (leading) {
    const n = parseInt(leading[1], 10);
    if (n >= 1 && n <= 45) return n;
  }

  // 3. Keyword overlap with TEMARIO titles
  const normFile = normalizeForMatch(clean);
  if (normFile.length >= 4) {
    let bestTema: number | null = null;
    let bestScore = 0;
    for (const t of TEMARIO) {
      const titleWords = normalizeForMatch(t.titulo)
        .split(' ')
        .filter((w) => w.length >= 4);
      if (titleWords.length === 0) continue;
      const hits = titleWords.filter((w) => normFile.includes(w)).length;
      const ratio = hits / titleWords.length;
      if (hits >= 2 && ratio > bestScore) {
        bestScore = ratio;
        bestTema = t.num;
      }
    }
    if (bestTema !== null) return bestTema;
  }

  return null;
}

export function buildTemaToDriveMap(files: DrivePdfFile[]): Record<number, DrivePdfFile> {
  const map: Record<number, DrivePdfFile> = {};
  for (const file of files) {
    if (file.matchedTema && file.matchedTema >= 1 && file.matchedTema <= 45) {
      if (!map[file.matchedTema]) {
        map[file.matchedTema] = file;
      }
    }
  }
  return map;
}
