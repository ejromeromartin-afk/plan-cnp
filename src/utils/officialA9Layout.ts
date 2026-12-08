/**
 * Official Policía Nacional (Escala Básica · 43ª Promoción) A9 Answer Sheet
 * geometry and Spanish official exam date formatters.
 *
 * Calibrated directly against the official vector templates:
 * - Hoja_Respuestas_A9_Vacia__8836af97.pdf (2525.669 x 3571.654 pt)
 * - RESPUESTAS_examen_promocion_43_oficial__99e4b4d7.pdf
 */

export const A4_WIDTH_PT = 595.276;
export const A4_HEIGHT_PT = 841.89;

export const A9_NATIVE_WIDTH_PT = 2525.669;
export const A9_NATIVE_HEIGHT_PT = 3571.654;
export const A9_TO_A4_SCALE = A4_WIDTH_PT / A9_NATIVE_WIDTH_PT;

export const A9_TEMPLATE_PUBLIC_URL =
  '/assets/aistudio/Hoja_Respuestas_A9_Vacia__8836af97.pdf';

export const COVER_TEMPLATE_PUBLIC_URL =
  '/assets/aistudio/Plantilla_Cuestionario_de_Preguntas_-_Polic_a_Nacional_94964707.pdf';

export const POLICIA_LOGO_PUBLIC_URL = '/assets/policia_nacional_logo.png';

/** Official Policía Nacional deep navy RGB (0..1) extracted from RESPUESTAS PDF */
export const OFFICIAL_NAVY_RGB = {
  r: 0.137,
  g: 0.118,
  b: 0.431,
} as const;

export type AnswerLetter = 'A' | 'B' | 'C';

export interface A9BubblePosition {
  /** Center X in standard A4 PDF points (origin bottom-left) */
  x: number;
  /** Center Y in standard A4 PDF points (origin bottom-left) */
  y: number;
  /** Filled oval radius in standard A4 PDF points */
  radius: number;
  /** Column index 0..3 (Q1-25, Q26-50, Q51-75, Q76-100) */
  column: number;
  /** Row index 0..24 within column */
  row: number;
}

// Native ZONA 1 coordinates in the 2525.669 x 3571.654 pt official A9 template
const ZONA1_COL0_LETTER_CENTER_X: Record<AnswerLetter, number> = {
  A: 228.25,
  B: 283.69,
  C: 339.14,
};

const ZONA1_COL_STEP_X = 221.65;
const ZONA1_ROW0_CENTER_Y = 2541.05;
const ZONA1_ROW_STEP_Y = 92.2146;
const ZONA1_DOT_RADIUS_NATIVE = 15.26;

/**
 * Returns the exact center (x, y) and radius in standard A4 PDF points
 * for any question 1..100 and answer choice A/B/C inside ZONA 1 of the
 * official Policía Nacional A9 answer sheet.
 */
export function getA9Zona1BubblePosition(
  questionNumber: number,
  letter: AnswerLetter
): A9BubblePosition {
  if (!Number.isInteger(questionNumber) || questionNumber < 1 || questionNumber > 100) {
    throw new RangeError(`Question number must be an integer 1..100, got ${questionNumber}`);
  }

  const column = Math.floor((questionNumber - 1) / 25);
  const row = (questionNumber - 1) % 25;

  const nativeX = ZONA1_COL0_LETTER_CENTER_X[letter] + column * ZONA1_COL_STEP_X;
  const nativeY = ZONA1_ROW0_CENTER_Y - row * ZONA1_ROW_STEP_Y;

  return {
    x: Number((nativeX * A9_TO_A4_SCALE).toFixed(3)),
    y: Number((nativeY * A9_TO_A4_SCALE).toFixed(3)),
    radius: Number((ZONA1_DOT_RADIUS_NATIVE * A9_TO_A4_SCALE).toFixed(3)),
    column,
    row,
  };
}

export interface A9SolvedOverlayLayout {
  headerFontSize: number;
  escalaPos: { x: number; y: number };
  pruebaPos: { x: number; y: number };
  fechaPos: { x: number; y: number };
  badge: {
    x: number;
    y: number;
    width: number;
    height: number;
    radius: number;
    letterFontSize: number;
    letterCenterX: number;
    letterBaselineY: number;
  };
}

/**
 * Exact standard-A4 overlay coordinates matching RESPUESTAS_examen_promocion_43_oficial.pdf:
 * - "ESCALA BÁSICA 43" in 1.er APELLIDO
 * - "P. CONOCIMIENTOS" in 2.º APELLIDO
 * - Formatted date in FIRMA
 * - Deep navy rounded badge with bold white model letter above EJEMPLO D.N.I.
 */
export function getA9SolvedOverlayLayout(): A9SolvedOverlayLayout {
  const s = A9_TO_A4_SCALE;
  return {
    headerFontSize: Number((42.75 * s).toFixed(3)),
    escalaPos: {
      x: Number((465.62 * s).toFixed(3)),
      y: Number((3156.43 * s).toFixed(3)),
    },
    pruebaPos: {
      x: Number((465.62 * s).toFixed(3)),
      y: Number((3078.01 * s).toFixed(3)),
    },
    fechaPos: {
      x: Number((465.79 * s).toFixed(3)),
      y: Number((2908.96 * s).toFixed(3)),
    },
    badge: {
      x: Number((1356.03 * s).toFixed(3)),
      y: Number((3147.57 * s).toFixed(3)),
      width: Number((279.85 * s).toFixed(3)),
      height: Number((181.79 * s).toFixed(3)),
      radius: Number((37.22 * s).toFixed(3)),
      letterFontSize: Number((179.75 * s).toFixed(3)),
      letterCenterX: Number((1495.95 * s).toFixed(3)),
      letterBaselineY: Number((3174.26 * s).toFixed(3)),
    },
  };
}

const SPANISH_MONTHS_UPPER = [
  'ENERO',
  'FEBRERO',
  'MARZO',
  'ABRIL',
  'MAYO',
  'JUNIO',
  'JULIO',
  'AGOSTO',
  'SEPTIEMBRE',
  'OCTUBRE',
  'NOVIEMBRE',
  'DICIEMBRE',
] as const;

/** Formats a date as "26 de SEPTIEMBRE de 2026" for the official cover page. */
export function formatOfficialCoverDate(date: Date = new Date()): string {
  const day = date.getDate();
  const month = SPANISH_MONTHS_UPPER[date.getMonth()];
  const year = date.getFullYear();
  return `${day} de ${month} de ${year}`;
}

/** Formats a date as "26 SEPTIEMBRE 2026" for the official solved A9 sheet FIRMA box. */
export function formatOfficialA9Date(date: Date = new Date()): string {
  const day = date.getDate();
  const month = SPANISH_MONTHS_UPPER[date.getMonth()];
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

/**
 * Normalizes arbitrary Unicode text to safe WinAnsi characters for pdf-lib StandardFonts
 * while preserving all Spanish accents, punctuation, quotes, and legal symbols.
 */
export function sanitizePdfWinAnsiText(input: string): string {
  if (!input) return '';
  const replaced = input
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\u2010-\u2012]/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2260/g, '!=')
    .replace(/\u00BA/g, 'º')
    .replace(/\u00AA/g, 'ª')
    .replace(/\u2022/g, '-');

  // Filter any remaining code point outside WinAnsi printable range (0x20..0x7E, 0xA0..0xFF, plus Euro 0x20AC)
  let out = '';
  for (let i = 0; i < replaced.length; i++) {
    const code = replaced.charCodeAt(i);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      code === 0x20ac
    ) {
      out += replaced[i];
    } else {
      out += ' ';
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}
