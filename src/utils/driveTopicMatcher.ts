import { TEMARIO } from '../data/studyData';

export interface DrivePdfFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  matchedTema: number | null;
  source?: 'drive' | 'local';
  relativePath?: string;
}

const QUESTION_BANK_KEYWORDS = [
  'test',
  'tests',
  'pregunta',
  'preguntas',
  'banco',
  'simulacro',
  'simulacros',
  'examen',
  'examenes',
  'cuestionario',
  'cuestionarios',
  'solucion',
  'soluciones',
  'respuesta',
  'respuestas',
  'plantilla',
  'plantillas',
  'fallos',
  'quiz',
  'bateria',
  'psicotecnico',
  'psicotecnicos',
];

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
 * Returns true if the PDF filename or relative folder path looks like a question-bank,
 * test, mock exam, or answer key PDF rather than a study-syllabus (Temario) PDF.
 * This guarantees Question Bank PDFs are never confused with Temario ("Ver tema") PDFs.
 */
export function isQuestionBankOrTestPdf(fileName: string, relativePath?: string): boolean {
  const cleanName = fileName.replace(/\s*\.pdf\s*$/i, '').trim();
  const nameTokens = normalizeForMatch(cleanName).split(' ').filter(Boolean);
  if (nameTokens.some((token) => QUESTION_BANK_KEYWORDS.includes(token))) {
    return true;
  }

  if (!relativePath) return false;

  // Inspect parent folder segments (excluding the filename itself).
  const segments = relativePath
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parentFolders = segments.slice(0, -1);
  if (parentFolders.length === 0) return false;

  const looksLikeExplicitTemaFile =
    /(?:^|[\s_\-./(\[])(?:tema|temario|ud|t)\.?\s*[-_#]?\s*0?(?:[1-9]|[1-3]\d|4[0-5])(?=$|[\s_\-.)\]])/i.test(
      cleanName
    );
  const MIXED_TEMARIO_FOLDER_TOKENS = ['temario', 'apuntes', 'teoria', 'manual', 'manuales'];

  for (const folder of parentFolders) {
    const folderTokens = normalizeForMatch(folder).split(' ').filter(Boolean);
    const hasBankKeyword = folderTokens.some((token) => QUESTION_BANK_KEYWORDS.includes(token));
    if (!hasBankKeyword) continue;

    // If the file is explicitly named "TEMA 4.pdf" and the folder is a mixed root folder
    // like "CNP Tests y Temario", do NOT exclude it as a test PDF.
    const isMixedTemarioFolder = folderTokens.some((token) =>
      MIXED_TEMARIO_FOLDER_TOKENS.includes(token)
    );
    if (looksLikeExplicitTemaFile && isMixedTemarioFolder) {
      continue;
    }
    return true;
  }

  return false;
}

/**
 * Infers the official BOE 2026 topic number (1..45) from a Drive or local PDF filename.
 * Handles patterns like "Tema 1 - Derecho.pdf", "TEMA 4 .pdf", "T04_Union_Europea.pdf",
 * "12. Ley Organica.pdf", "Tema_27_Seguridad.pdf", or title keyword matching.
 */
export function matchFilenameToTema(fileName: string): number | null {
  const clean = fileName.replace(/\s*\.pdf\s*$/i, '').trim();

  // 1. Explicit "Tema 12", "Tema12", "TEMA 4 ", "T12", "T.12", "EDUPOL_T04", "(T05)", "UD 3"
  const explicit = clean.match(
    /(?:^|[\s_\-./(\[])(?:tema|temario|ud|bloque\s*[abc]\s*[-_.]?\s*t?|t)\.?\s*[-_#]?\s*0?(\d{1,2})(?=$|[\s_\-.)\]])/i
  );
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

/**
 * Matches a PDF file to its BOE 2026 topic (1..45) checking the filename first,
 * then walking parent folder segments from innermost to outermost (e.g. "TEMARIO EDUPOL/Tema 14/apuntes.pdf").
 * Returns null if the file is a question-bank / test / exam PDF.
 */
export function matchPathToTema(fileName: string, relativePath?: string): number | null {
  if (isQuestionBankOrTestPdf(fileName, relativePath)) {
    return null;
  }
  const direct = matchFilenameToTema(fileName);
  if (direct !== null) return direct;
  if (!relativePath) return null;
  const segments = relativePath
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  // Check parent folders from closest to root (skip the filename segment itself)
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    const m = matchFilenameToTema(segments[i]);
    if (m !== null) return m;
  }
  return null;
}

/**
 * Strictly separates genuine Temario PDFs from Question Bank / Test PDFs so
 * the "PDFs del Temario («Ver tema»)" counter only counts real syllabus topics.
 */
export function filterTemarioPdfs(files: DrivePdfFile[]): {
  temario: DrivePdfFile[];
  excluded: DrivePdfFile[];
} {
  const temario: DrivePdfFile[] = [];
  const excluded: DrivePdfFile[] = [];

  for (const file of files) {
    if (isQuestionBankOrTestPdf(file.name, file.relativePath)) {
      excluded.push(file);
      continue;
    }
    const recheckedTema = file.matchedTema ?? matchPathToTema(file.name, file.relativePath);
    temario.push({ ...file, matchedTema: recheckedTema });
  }

  return { temario, excluded };
}

function parseModifiedTimeMs(modifiedTime?: string): number {
  if (!modifiedTime) return 0;
  const ms = Date.parse(modifiedTime);
  return Number.isFinite(ms) ? ms : 0;
}

export function buildTemaToDriveMap(files: DrivePdfFile[]): Record<number, DrivePdfFile> {
  const map: Record<number, DrivePdfFile> = {};
  for (const file of files) {
    if (isQuestionBankOrTestPdf(file.name, file.relativePath)) continue;
    const tema = file.matchedTema ?? matchPathToTema(file.name, file.relativePath);
    if (tema && tema >= 1 && tema <= 45) {
      const normalizedFile = file.matchedTema === tema ? file : { ...file, matchedTema: tema };
      const existing = map[tema];
      if (!existing) {
        map[tema] = normalizedFile;
      } else if ((existing.source ?? 'drive') === (normalizedFile.source ?? 'drive')) {
        if (parseModifiedTimeMs(normalizedFile.modifiedTime) > parseModifiedTimeMs(existing.modifiedTime)) {
          map[tema] = normalizedFile;
        }
      }
    }
  }
  return map;
}
