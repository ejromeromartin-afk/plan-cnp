import {
  PDFDocument,
  StandardFonts,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import {
  validatePaperSimulacroA9Sync,
  type PaperSimulacroPack,
  type PaperSimulacroQuestion,
} from '../utils/paperSimulacroBuilder';
import { getCorrectOptionLetter } from '../utils/studyQuestionV2';
import { formatExamCodeFilenameSlug } from '../utils/printableSimCounter';
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  A9_TEMPLATE_PUBLIC_URL,
  OFFICIAL_NAVY_RGB,
  getA9SolvedOverlayLayout,
  getA9Zona1BubblePosition,
  sanitizePdfWinAnsiText,
} from '../utils/officialA9Layout';
import { parseInlineFormattedRuns } from '../utils/questionInlineFormat';
import {
  computeCoverEmbedRect,
  computeCoverTitleBaselineY,
  resolveCustomCoverTitle,
  sanitizeCustomCoverStamp,
  type CustomCoverStampConfig,
} from '../utils/customCoverPdf';

export interface GeneratedPaperSimulacroPdf {
  pdfBytes: Uint8Array;
  fileName: string;
  blankA9PdfBytes: Uint8Array;
  blankA9FileName: string;
  solvedA9PdfBytes: Uint8Array;
  solvedA9FileName: string;
  pageCount: number;
  questionPagesCount: number;
  pack: PaperSimulacroPack;
  usedVectorFallbackA9?: boolean;
  usedCustomCover?: boolean;
}

export interface GeneratePaperSimulacroOptions {
  /** Optional preloaded official blank A9 PDF bytes (useful in tests or offline workers) */
  a9TemplateBytes?: Uint8Array;
  /** Optional user-uploaded PDF cover template; Page 1 is used as cover with ONLY the simulacro name stamped */
  coverTemplateBytes?: Uint8Array;
  /** Positioning and sizing configuration for the simulacro name stamp on the custom PDF cover */
  customCoverStamp?: Partial<CustomCoverStampConfig>;
  /**
   * Whether to also build standalone 1-page Blank A9 and Solved A9 PDFs upfront.
   * Defaults to true for backwards compatibility; pass false when only downloading
   * the main booklet+A9 PDF to cut peak memory and generation time by ~65%.
   */
  includeStandaloneA9Sheets?: boolean;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

let cachedA9TemplateBytes: Uint8Array | null = null;

async function loadOfficialA9TemplateBytes(override?: Uint8Array): Promise<Uint8Array | null> {
  if (override && override.byteLength > 0) return override;
  if (cachedA9TemplateBytes) return cachedA9TemplateBytes;

  try {
    const res = await fetch(A9_TEMPLATE_PUBLIC_URL, { cache: 'force-cache' });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 1024) return null;
    cachedA9TemplateBytes = new Uint8Array(buf);
    return cachedA9TemplateBytes;
  } catch {
    return null;
  }
}

/** Crisp vector A9 fallback grid matching ZONA 1 coordinates if the 8.6MB scanned A9 asset is unreachable offline. */
function drawFallbackVectorA9Page(page: PDFPage, helv: PDFFont, helvBold: PDFFont): void {
  const black = rgb(0.1, 0.1, 0.1);
  const muted = rgb(0.42, 0.42, 0.42);
  const border = rgb(0.25, 0.25, 0.25);

  page.drawRectangle({
    x: 24,
    y: 24,
    width: A4_WIDTH_PT - 48,
    height: A4_HEIGHT_PT - 48,
    borderColor: border,
    borderWidth: 1,
    color: rgb(1, 1, 1),
  });

  page.drawText('DIRECCIÓN GENERAL DE LA POLICÍA · HOJA DE RESPUESTAS A9', {
    x: 44,
    y: A4_HEIGHT_PT - 52,
    size: 11,
    font: helvBold,
    color: black,
  });
  page.drawText('APELLIDOS Y NOMBRE: ____________________________________   D.N.I.: __________________', {
    x: 44,
    y: A4_HEIGHT_PT - 76,
    size: 9.5,
    font: helv,
    color: muted,
  });
  page.drawText('ZONA 1 · CUESTIONARIO DE CONOCIMIENTOS (PREGUNTAS 1 A 100 · OPCIONES A, B, C)', {
    x: 44,
    y: A4_HEIGHT_PT - 102,
    size: 9.5,
    font: helvBold,
    color: black,
  });

  for (let qNum = 1; qNum <= 100; qNum += 1) {
    const posA = getA9Zona1BubblePosition(qNum, 'A');
    const posB = getA9Zona1BubblePosition(qNum, 'B');
    const posC = getA9Zona1BubblePosition(qNum, 'C');
    page.drawText(`${qNum}.`, {
      x: Math.max(30, posA.x - 24),
      y: posA.y - 3,
      size: 7.5,
      font: helvBold,
      color: black,
    });
    for (const [letter, pos] of [
      ['A', posA],
      ['B', posB],
      ['C', posC],
    ] as const) {
      page.drawCircle({
        x: pos.x,
        y: pos.y,
        size: pos.radius + 0.6,
        borderColor: border,
        borderWidth: 0.75,
        color: rgb(1, 1, 1),
      });
      const lw = helv.widthOfTextAtSize(letter, 6);
      page.drawText(letter, {
        x: pos.x - lw / 2,
        y: pos.y - 2,
        size: 6,
        font: helv,
        color: muted,
      });
    }
  }
}

/**
 * Normalizes fill-in-the-blank underscores (e.g. _____, __________, _ _ _, or .....)
 * into clean inline "______" tokens so subsequent text never jumps lines or sticks
 * onto the following question.
 */
export function normalizeInlineBlanksForPdf(input: string): string {
  const clean = sanitizePdfWinAnsiText(input);
  if (!clean) return '';

  return clean
    // Normalize runs of 3+ underscores (including spaced underscores like "_ _ _") to standard inline 6-underscore blank
    .replace(/(?:_\s*){3,}/g, '______')
    // Normalize 4+ dot fill-in blanks (leaving standard 3-dot ellipsis "..." untouched)
    .replace(/(?<!\.)\.{4,}(?!\.)/g, '______')
    // Ensure a space before ______ if glued directly to a preceding word character
    .replace(/([A-Za-z0-9À-ÿ])(______)/g, '$1 $2')
    // Keep trailing punctuation attached directly after ______ without stray spaces
    .replace(/(______)\s+([.,;:?!)\]])/g, '$1$2')
    // Ensure a space after ______ if glued directly to a following word character
    .replace(/(______)([A-Za-z0-9À-ÿ])/g, '$1 $2')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface StyledPdfFontSet {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}

export interface StyledPdfSegment {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export type StyledPdfLine = StyledPdfSegment[];

function normalizeFontSet(bodyFont: PDFFont | StyledPdfFontSet): StyledPdfFontSet {
  if ('regular' in bodyFont && 'bold' in bodyFont && 'italic' in bodyFont && 'boldItalic' in bodyFont) {
    return bodyFont;
  }
  return {
    regular: bodyFont,
    bold: bodyFont,
    italic: bodyFont,
    boldItalic: bodyFont,
  };
}

function resolveSegmentFont(seg: StyledPdfSegment, fonts: StyledPdfFontSet): PDFFont {
  if (seg.bold && seg.italic) return fonts.boldItalic;
  if (seg.bold) return fonts.bold;
  if (seg.italic) return fonts.italic;
  return fonts.regular;
}

function sameSegmentStyle(a: StyledPdfSegment, b: StyledPdfSegment): boolean {
  return Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline);
}

function mergeAdjacentSegments(line: StyledPdfLine): StyledPdfLine {
  const out: StyledPdfLine = [];
  for (const seg of line) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && sameSegmentStyle(prev, seg)) {
      prev.text += seg.text;
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}

function normalizeRunPreservingBoundarySpaces(input: string): string {
  if (!input) return '';
  const hasLeading = /^\s/.test(input);
  const hasTrailing = /\s$/.test(input);
  const clean = normalizeInlineBlanksForPdf(input);
  if (!clean) {
    return hasLeading || hasTrailing ? ' ' : '';
  }
  return `${hasLeading ? ' ' : ''}${clean}${hasTrailing ? ' ' : ''}`;
}

interface StyledWordCluster {
  leadingSpace?: StyledPdfSegment;
  parts: StyledPdfSegment[];
}

function measureSegmentsWidth(
  segs: StyledPdfSegment[],
  fonts: StyledPdfFontSet,
  fontSize: number
): number {
  let w = 0;
  for (const s of segs) {
    if (!s.text) continue;
    w += resolveSegmentFont(s, fonts).widthOfTextAtSize(s.text, fontSize);
  }
  return w;
}

/**
 * Word-wraps a single paragraph with safe inline formatting (`<u>`, `<b>`, `<i>`, `**...**`, `__...__`)
 * using exact glyph widths per font variant so styled text never overflows or loses punctuation spacing.
 */
export function wrapStyledTextLines(
  text: string,
  fontsInput: PDFFont | StyledPdfFontSet,
  fontSize: number,
  maxWidth: number,
  firstLineMaxWidth: number = maxWidth
): StyledPdfLine[] {
  const fonts = normalizeFontSet(fontsInput);
  const parsedRuns = parseInlineFormattedRuns(text);
  const clusters: StyledWordCluster[] = [];
  let pendingSpace: StyledPdfSegment | undefined;
  let currentCluster: StyledWordCluster | null = null;

  for (const run of parsedRuns) {
    const norm = normalizeRunPreservingBoundarySpaces(run.text);
    if (!norm) continue;
    const style = {
      bold: run.bold || undefined,
      italic: run.italic || undefined,
      underline: run.underline || undefined,
    };

    const tokens = norm.split(/(\s+)/);
    for (const tok of tokens) {
      if (!tok) continue;
      if (/^\s+$/.test(tok)) {
        if (currentCluster) {
          clusters.push(currentCluster);
          currentCluster = null;
        }
        // Keep underline on intra-phrase space if the surrounding underlined span included it
        if (!pendingSpace) {
          pendingSpace = { text: ' ', ...style };
        } else if (!style.underline) {
          pendingSpace = { text: ' ' };
        }
      } else {
        if (!currentCluster) {
          currentCluster = {
            leadingSpace: clusters.length > 0 ? pendingSpace : undefined,
            parts: [{ text: tok, ...style }],
          };
          pendingSpace = undefined;
        } else {
          currentCluster.parts.push({ text: tok, ...style });
        }
      }
    }
  }
  if (currentCluster) {
    clusters.push(currentCluster);
  }

  if (clusters.length === 0) return [[{ text: '' }]];

  const lines: StyledPdfLine[] = [];
  let currentLine: StyledPdfLine = [];
  let currentWidth = 0;

  const limitForLine = (lineIdx: number) => (lineIdx === 0 ? firstLineMaxWidth : maxWidth);

  const flushLine = () => {
    if (currentLine.length > 0) {
      lines.push(mergeAdjacentSegments(currentLine));
      currentLine = [];
      currentWidth = 0;
    }
  };

  for (const cluster of clusters) {
    const limit = limitForLine(lines.length);
    const spaceSeg = currentLine.length > 0 ? cluster.leadingSpace ?? { text: ' ' } : undefined;
    const spaceW = spaceSeg
      ? resolveSegmentFont(spaceSeg, fonts).widthOfTextAtSize(spaceSeg.text, fontSize)
      : 0;
    const clusterW = measureSegmentsWidth(cluster.parts, fonts, fontSize);

    if (currentWidth + spaceW + clusterW <= limit) {
      if (spaceSeg) {
        currentLine.push(spaceSeg);
        currentWidth += spaceW;
      }
      for (const p of cluster.parts) currentLine.push(p);
      currentWidth += clusterW;
      continue;
    }

    if (currentLine.length > 0) {
      flushLine();
    }

    const nextLimit = limitForLine(lines.length);
    if (clusterW <= nextLimit) {
      for (const p of cluster.parts) currentLine.push(p);
      currentWidth = clusterW;
      continue;
    }

    // Break an unusually long unbroken token cleanly character-by-character while preserving inline styles
    for (const part of cluster.parts) {
      const partFont = resolveSegmentFont(part, fonts);
      let chunk = '';
      for (const ch of part.text) {
        const chW = partFont.widthOfTextAtSize(chunk + ch, fontSize);
        if (currentWidth + chW <= limitForLine(lines.length)) {
          chunk += ch;
        } else {
          if (chunk) {
            currentLine.push({ ...part, text: chunk });
            flushLine();
          } else if (currentLine.length > 0) {
            flushLine();
          }
          chunk = ch;
        }
      }
      if (chunk) {
        const chunkW = partFont.widthOfTextAtSize(chunk, fontSize);
        currentLine.push({ ...part, text: chunk });
        currentWidth += chunkW;
      }
    }
  }

  flushLine();
  return lines.length > 0 ? lines : [[{ text: '' }]];
}

function drawStyledLine(
  page: PDFPage,
  line: StyledPdfLine,
  x: number,
  y: number,
  fontSize: number,
  fonts: StyledPdfFontSet,
  color: ReturnType<typeof rgb>
): void {
  let cursorX = x;
  for (const seg of line) {
    if (!seg.text) continue;
    const font = resolveSegmentFont(seg, fonts);
    const segW = font.widthOfTextAtSize(seg.text, fontSize);
    page.drawText(seg.text, {
      x: cursorX,
      y,
      size: fontSize,
      font,
      color,
    });
    if (seg.underline && segW > 0) {
      page.drawLine({
        start: { x: cursorX, y: y - 1.5 },
        end: { x: cursorX + segW, y: y - 1.5 },
        thickness: 0.65,
        color,
      });
    }
    cursorX += segW;
  }
}

/** Draws a smooth rounded rectangle using an SVG path (used for the official navy A9 model badge). */
function drawFilledRoundedRect(
  page: PDFPage,
  x: number,
  yBottom: number,
  width: number,
  height: number,
  radius: number,
  color: ReturnType<typeof rgb>
): void {
  const r = Math.min(radius, width / 2, height / 2);
  // Note: pdf-lib drawSvgPath uses top-down Y relative to (x, y), so pass y = yBottom + height.
  const path = [
    `M ${r} 0`,
    `L ${width - r} 0`,
    `Q ${width} 0 ${width} ${r}`,
    `L ${width} ${height - r}`,
    `Q ${width} ${height} ${width - r} ${height}`,
    `L ${r} ${height}`,
    `Q 0 ${height} 0 ${height - r}`,
    `L 0 ${r}`,
    `Q 0 0 ${r} 0`,
    'Z',
  ].join(' ');

  page.drawSvgPath(path, {
    x,
    y: yBottom + height,
    color,
  });
}

/**
 * Draws the official Policía Nacional top-left wordmark ("POLICIA === / NACIONAL")
 * matching examen_promocion_43_oficial.pdf page 1 (x: 51..225, y: 722..759).
 */
function drawPoliciaNacionalWordmark(page: PDFPage, boldFont: PDFFont): void {
  const scaleX = 1.38;
  const fontSize = 19.5;
  const wordX = 51;

  // "POLICIA" stretched horizontally to match the official wide geometric logotype
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(scaleX, 0, 0, 1, wordX, 743.2)
  );
  page.drawText('POLICIA', {
    x: 0,
    y: 0,
    size: fontSize,
    font: boldFont,
    color: rgb(0.08, 0.08, 0.08),
  });
  page.pushOperators(popGraphicsState());

  // Double horizontal bar to the right of "POLICIA" (grey upper band + dark lower band)
  const barX = 165.5;
  const barW = 59.5;
  page.drawRectangle({
    x: barX,
    y: 750.8,
    width: barW,
    height: 7.4,
    color: rgb(0.56, 0.56, 0.56),
  });
  page.drawRectangle({
    x: barX,
    y: 743.4,
    width: barW,
    height: 7.4,
    color: rgb(0.14, 0.14, 0.14),
  });
  // Thin hairline separator between grey and dark band
  page.drawLine({
    start: { x: barX, y: 750.8 },
    end: { x: barX + barW, y: 750.8 },
    thickness: 0.7,
    color: rgb(1, 1, 1),
  });

  // "NACIONAL" stretched to align flush left-to-right across the full wordmark width
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(1.41, 0, 0, 1, wordX, 723.0)
  );
  page.drawText('NACIONAL', {
    x: 0,
    y: 0,
    size: fontSize,
    font: boldFont,
    color: rgb(0.08, 0.08, 0.08),
  });
  page.pushOperators(popGraphicsState());
}

/** Pre-wrapped layout representation of a single question so pagination is exact before Page 1 is drawn. */
interface MeasuredQuestion {
  question: PaperSimulacroQuestion;
  numLabel: string;
  stemFirstLineX: number;
  stemLines: StyledPdfLine[];
  optionLines: [StyledPdfLine[], StyledPdfLine[], StyledPdfLine[]];
  totalHeight: number;
}

const QUESTION_LEFT_X = 53.86;
const QUESTION_RIGHT_X = 544.22;
const QUESTION_MAX_W = QUESTION_RIGHT_X - QUESTION_LEFT_X; // 490.36 pt
const OPTION_LABEL_X = 75.54;
const OPTION_TEXT_X = 93.54;
const OPTION_MAX_W = QUESTION_RIGHT_X - OPTION_TEXT_X; // 450.68 pt

const QUESTION_FONT_SIZE = 10.6;
const STEM_LINE_HEIGHT = 12.6;
const GAP_STEM_TO_OPTIONS = 8.5;
const OPTION_LINE_HEIGHT = 13.0;
const GAP_BETWEEN_OPTIONS = 1.6;
const GAP_BETWEEN_QUESTIONS = 15.5;

const QUESTION_TOP_Y = 766;
const QUESTION_BOTTOM_MIN_Y = 72;

export function measureQuestions(
  questions: PaperSimulacroQuestion[],
  bodyFont: PDFFont | StyledPdfFontSet
): MeasuredQuestion[] {
  const fonts = normalizeFontSet(bodyFont);
  return questions.map((q) => {
    const numLabel = `${q.number}.`;
    const numWidth = fonts.regular.widthOfTextAtSize(numLabel, QUESTION_FONT_SIZE);
    const stemFirstLineX = QUESTION_LEFT_X + numWidth + 5.2;
    const firstLineMaxW = QUESTION_RIGHT_X - stemFirstLineX;

    const stemLines = wrapStyledTextLines(
      q.enunciado,
      fonts,
      QUESTION_FONT_SIZE,
      QUESTION_MAX_W,
      firstLineMaxW
    );

    const optA = wrapStyledTextLines(q.opciones[0].texto, fonts, QUESTION_FONT_SIZE, OPTION_MAX_W);
    const optB = wrapStyledTextLines(q.opciones[1].texto, fonts, QUESTION_FONT_SIZE, OPTION_MAX_W);
    const optC = wrapStyledTextLines(q.opciones[2].texto, fonts, QUESTION_FONT_SIZE, OPTION_MAX_W);

    const stemHeight = stemLines.length * STEM_LINE_HEIGHT;
    const optsHeight =
      (optA.length + optB.length + optC.length) * OPTION_LINE_HEIGHT +
      2 * GAP_BETWEEN_OPTIONS;

    const totalHeight = stemHeight + GAP_STEM_TO_OPTIONS + optsHeight;

    return {
      question: q,
      numLabel,
      stemFirstLineX,
      stemLines,
      optionLines: [optA, optB, optC],
      totalHeight,
    };
  });
}

export function paginateMeasuredQuestions(items: MeasuredQuestion[]): MeasuredQuestion[][] {
  const pages: MeasuredQuestion[][] = [];
  let current: MeasuredQuestion[] = [];
  let cursorY = QUESTION_TOP_Y;

  for (const item of items) {
    const needed = item.totalHeight + (current.length > 0 ? GAP_BETWEEN_QUESTIONS : 0);
    if (current.length > 0 && cursorY - needed < QUESTION_BOTTOM_MIN_Y) {
      pages.push(current);
      current = [item];
      cursorY = QUESTION_TOP_Y - item.totalHeight;
    } else {
      if (current.length > 0) cursorY -= GAP_BETWEEN_QUESTIONS;
      current.push(item);
      cursorY -= item.totalHeight;
    }
  }

  if (current.length > 0) pages.push(current);
  return pages;
}

/**
 * Draws a clean pure black-and-white official A4 Cover Page (no "INSTRUCCIONES" block,
 * no BIC pen icon, no penalty formula, no external PDF template):
 * 1. Top 2-column header: POLICIA NACIONAL + horizontal bars (left), 3-line bold italic serif DGP (right)
 * 2. Centered square model box with thin black border and bold sans-serif letter (A or B)
 * 3. Centered 3-line uppercase bold serif title
 * 4. Centered (44ª PROMOCIÓN) and correlative identifier Edupol sim-X in bold serif
 * 5. Centered wide CUESTIONARIO DE PREGUNTAS box with crisp black border and bottom/right drop-shadow
 * 6. Candidate blank identification line in italic serif (D.N.I. + APELLIDOS Y NOMBRE)
 * 7. Centered bold serif warning footer: NO PASE LA PÁGINA HASTA QUE SE LE INDIQUE
 */
function drawCleanOfficialCoverPage(
  page: PDFPage,
  pack: PaperSimulacroPack,
  fonts: {
    helvBold: PDFFont;
    timesBold: PDFFont;
    timesItalic: PDFFont;
    timesBoldItalic: PDFFont;
  }
): void {
  const black = rgb(0, 0, 0);
  const darkInk = rgb(0.06, 0.06, 0.06);

  // Pure white A4 background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: A4_WIDTH_PT,
    height: A4_HEIGHT_PT,
    color: rgb(1, 1, 1),
  });

  // 1. Top-left POLICIA NACIONAL wordmark with official horizontal bars
  drawPoliciaNacionalWordmark(page, fonts.helvBold);

  // 2. Top-right 3-line bold italic serif DGP header (right edge 544.4)
  const rightMarginX = 544.4;
  const headerLines = [
    { text: 'DIRECCIÓN GENERAL DE LA POLICÍA', y: 760.5 },
    { text: 'DIVISIÓN DE FORMACIÓN Y PERFECCIONAMIENTO', y: 745.5 },
    { text: 'UNIDAD DE PROCESOS SELECTIVOS', y: 730.5 },
  ];
  for (const hl of headerLines) {
    const clean = sanitizePdfWinAnsiText(hl.text);
    const w = fonts.timesBoldItalic.widthOfTextAtSize(clean, 11.2);
    page.drawText(clean, {
      x: rightMarginX - w,
      y: hl.y,
      size: 11.2,
      font: fonts.timesBoldItalic,
      color: black,
    });
  }

  // 3. Centered square model box with thin black border + bold sans-serif letter ("A" or "B")
  const boxSize = 78;
  const boxX = (A4_WIDTH_PT - boxSize) / 2;
  const boxY = 602;
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxSize,
    height: boxSize,
    borderColor: black,
    borderWidth: 1.2,
    color: rgb(1, 1, 1),
  });
  const modelFontSize = 58;
  const letterW = fonts.helvBold.widthOfTextAtSize(pack.modelo, modelFontSize);
  page.drawText(pack.modelo, {
    x: boxX + (boxSize - letterW) / 2,
    y: boxY + 19,
    size: modelFontSize,
    font: fonts.helvBold,
    color: black,
  });

  const drawCentered = (text: string, y: number, size: number, font: PDFFont, color = black) => {
    const clean = sanitizePdfWinAnsiText(text);
    const w = font.widthOfTextAtSize(clean, size);
    page.drawText(clean, {
      x: (A4_WIDTH_PT - w) / 2,
      y,
      size,
      font,
      color,
    });
  };

  // 4. Centered 3-line uppercase bold serif main title
  drawCentered('PROCESO SELECTIVO DE ACCESO A LA', 548, 19, fonts.timesBold);
  drawCentered('ESCALA BÁSICA, CATEGORÍA DE POLICÍA,', 524, 19, fonts.timesBold);
  drawCentered('DE LA POLICÍA NACIONAL', 500, 19, fonts.timesBold);

  // 5. Subtitle (44ª PROMOCIÓN) + explicit correlative simulacro ID (Edupol sim-X)
  drawCentered('(44ª PROMOCIÓN)', 466, 16.5, fonts.timesBold);
  drawCentered(pack.examCode, 438, 17.5, fonts.timesBold);

  // 6. Wide centered CUESTIONARIO DE PREGUNTAS box with crisp black border & thick bottom/right shadow
  const qBoxX = 91.5;
  const qBoxY = 266;
  const qBoxW = 412.5;
  const qBoxH = 54;
  // Offset drop-shadow on bottom & right edges (official booklet look)
  page.drawRectangle({
    x: qBoxX + 4,
    y: qBoxY - 4,
    width: qBoxW,
    height: qBoxH,
    color: darkInk,
  });
  // Foreground crisp white rectangle with black border
  page.drawRectangle({
    x: qBoxX,
    y: qBoxY,
    width: qBoxW,
    height: qBoxH,
    color: rgb(1, 1, 1),
    borderColor: black,
    borderWidth: 1.5,
  });
  drawCentered('CUESTIONARIO DE PREGUNTAS', qBoxY + 21, 18, fonts.timesBold);

  // 7. Candidate blank identification line in italic serif
  const idY = 172;
  page.drawText('D.N.I.:', {
    x: 51,
    y: idY,
    size: 11,
    font: fonts.timesItalic,
    color: black,
  });
  page.drawLine({
    start: { x: 88, y: idY - 1.5 },
    end: { x: 204, y: idY - 1.5 },
    thickness: 0.9,
    color: black,
  });
  page.drawText('APELLIDOS Y NOMBRE:', {
    x: 218,
    y: idY,
    size: 11,
    font: fonts.timesItalic,
    color: black,
  });
  page.drawLine({
    start: { x: 350, y: idY - 1.5 },
    end: { x: 544.4, y: idY - 1.5 },
    thickness: 0.9,
    color: black,
  });

  // 8. Centered bold serif warning footer
  drawCentered('NO PASE LA PÁGINA HASTA QUE SE LE INDIQUE', 72, 15.5, fonts.timesBold);
}

/** Draws a single-column official question booklet page with discreet Edupol sim-X running stamp. */
function drawQuestionBookletPage(
  page: PDFPage,
  items: MeasuredQuestion[],
  pageNumber: number,
  isLastQuestionPage: boolean,
  modelo: 'A' | 'B',
  examCode: string,
  fonts: {
    helv: PDFFont;
    helvBold: PDFFont;
    helvItalic: PDFFont;
    helvBoldItalic: PDFFont;
    timesBold: PDFFont;
  }
): void {
  const black = rgb(0, 0, 0);
  const dark = rgb(0.08, 0.08, 0.08);
  const muted = rgb(0.42, 0.42, 0.42);
  const bodyFontSet: StyledPdfFontSet = {
    regular: fonts.helv,
    bold: fonts.helvBold,
    italic: fonts.helvItalic,
    boldItalic: fonts.helvBoldItalic,
  };

  // Top-left compact model letter box
  const smBoxX = 50.8;
  const smBoxY = 797.5;
  const smBoxW = 23.0;
  const smBoxH = 23.8;
  page.drawRectangle({
    x: smBoxX,
    y: smBoxY,
    width: smBoxW,
    height: smBoxH,
    borderColor: black,
    borderWidth: 0.9,
    color: rgb(1, 1, 1),
  });
  const lw = fonts.helvBold.widthOfTextAtSize(modelo, 20.5);
  page.drawText(modelo, {
    x: smBoxX + (smBoxW - lw) / 2,
    y: smBoxY + 4.8,
    size: 20.5,
    font: fonts.helvBold,
    color: dark,
  });

  // Top-right discreet simulacro identifier so printed sheets never mix up
  const runningHeader = sanitizePdfWinAnsiText(`${examCode} · Modelo ${modelo}`);
  const rhWidth = fonts.timesBold.widthOfTextAtSize(runningHeader, 9.5);
  page.drawText(runningHeader, {
    x: QUESTION_RIGHT_X - rhWidth,
    y: 805.5,
    size: 9.5,
    font: fonts.timesBold,
    color: muted,
  });

  // Single-column questions
  let y = QUESTION_TOP_Y;
  const optLabels: ['a)', 'b)', 'c)'] = ['a)', 'b)', 'c)'];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    if (idx > 0) y -= GAP_BETWEEN_QUESTIONS;

    // Question number
    page.drawText(item.numLabel, {
      x: QUESTION_LEFT_X,
      y,
      size: QUESTION_FONT_SIZE,
      font: fonts.helv,
      color: dark,
    });

    // Stem lines (with safe inline bold, italic & underline support)
    for (let li = 0; li < item.stemLines.length; li++) {
      drawStyledLine(
        page,
        item.stemLines[li],
        li === 0 ? item.stemFirstLineX : QUESTION_LEFT_X,
        y,
        QUESTION_FONT_SIZE,
        bodyFontSet,
        dark
      );
      y -= STEM_LINE_HEIGHT;
    }

    y -= GAP_STEM_TO_OPTIONS;

    // Options a), b), c)
    for (let oi = 0; oi < 3; oi++) {
      const optLines = item.optionLines[oi];
      page.drawText(optLabels[oi], {
        x: OPTION_LABEL_X,
        y,
        size: QUESTION_FONT_SIZE,
        font: fonts.helv,
        color: dark,
      });

      for (const line of optLines) {
        drawStyledLine(page, line, OPTION_TEXT_X, y, QUESTION_FONT_SIZE, bodyFontSet, dark);
        y -= OPTION_LINE_HEIGHT;
      }

      if (oi < 2) y -= GAP_BETWEEN_OPTIONS;
    }
  }

  // Official bottom footer: EXAMEN POLICÍA NACIONAL · Edupol sim-X ______ PASE A PÁG. SIGUIENTE / FIN DEL EJERCICIO ______ Pag. X
  const footerY = 28.64;
  const leftLabel = sanitizePdfWinAnsiText(`EXAMEN POLICÍA NACIONAL · ${examCode}`);
  const centerLabel = isLastQuestionPage ? 'FIN DEL EJERCICIO' : 'PASE A PÁG. SIGUIENTE';
  const rightLabel = `Pag. ${pageNumber}`;

  const leftX = QUESTION_LEFT_X;
  const leftW = fonts.timesBold.widthOfTextAtSize(leftLabel, 9.2);
  const centerW = fonts.timesBold.widthOfTextAtSize(centerLabel, 9.2);
  const rightW = fonts.helv.widthOfTextAtSize(rightLabel, 9.5);
  const rightX = 545.85 - rightW;

  // Center text evenly between left label and right page number so both rules stay balanced
  const leftLineStart = leftX + leftW + 8;
  const rightLineEnd = rightX - 10;
  const centerX = (leftLineStart + rightLineEnd - centerW) / 2;

  page.drawText(leftLabel, {
    x: leftX,
    y: footerY,
    size: 9.2,
    font: fonts.timesBold,
    color: black,
  });
  page.drawLine({
    start: { x: leftX + leftW + 6, y: footerY - 1.2 },
    end: { x: centerX - 6, y: footerY - 1.2 },
    thickness: 0.75,
    color: black,
  });
  page.drawText(centerLabel, {
    x: centerX,
    y: footerY,
    size: 9.2,
    font: fonts.timesBold,
    color: black,
  });
  page.drawLine({
    start: { x: centerX + centerW + 6, y: footerY - 1.2 },
    end: { x: rightX - 18, y: footerY - 1.2 },
    thickness: 0.75,
    color: black,
  });
  page.drawText(rightLabel, {
    x: rightX,
    y: footerY - 1.0,
    size: 10,
    font: fonts.helv,
    color: muted,
  });
}

/**
 * Draws the official solved A9 Answer Key matching RESPUESTAS_examen_promocion_43_oficial.pdf:
 * - Authentic blank A9 background
 * - Deep navy header fields (ESCALA BÁSICA 43, P. CONOCIMIENTOS, Spanish date)
 * - Deep navy rounded badge with bold white model letter
 * - Solid black filled circles dead-center over each question's correct A/B/C bubble in ZONA 1
 */
function drawSolvedA9Overlay(
  page: PDFPage,
  pack: PaperSimulacroPack,
  boldFont: PDFFont
): void {
  const layout = getA9SolvedOverlayLayout();
  const navy = rgb(OFFICIAL_NAVY_RGB.r, OFFICIAL_NAVY_RGB.g, OFFICIAL_NAVY_RGB.b);
  const white = rgb(1, 1, 1);
  const black = rgb(0, 0, 0);

  // 1. Official navy header stamps in 1.er APELLIDO and 2.º APELLIDO (no convocatoria or date)
  page.drawText('ESCALA BÁSICA', {
    x: layout.escalaPos.x,
    y: layout.escalaPos.y,
    size: layout.headerFontSize,
    font: boldFont,
    color: navy,
  });
  page.drawText('P. CONOCIMIENTOS', {
    x: layout.pruebaPos.x,
    y: layout.pruebaPos.y,
    size: layout.headerFontSize,
    font: boldFont,
    color: navy,
  });

  // 2. Deep navy rounded model badge with white bold model letter above EJEMPLO D.N.I.
  drawFilledRoundedRect(
    page,
    layout.badge.x,
    layout.badge.y,
    layout.badge.width,
    layout.badge.height,
    layout.badge.radius,
    navy
  );
  const letterW = boldFont.widthOfTextAtSize(pack.modelo, layout.badge.letterFontSize);
  page.drawText(pack.modelo, {
    x: layout.badge.letterCenterX - letterW / 2,
    y: layout.badge.letterBaselineY,
    size: layout.badge.letterFontSize,
    font: boldFont,
    color: white,
  });

  // 3. Solid black circles dead-center over every correct A/B/C bubble in ZONA 1 (1..100)
  // Derived strictly from the exact same finalized pack.questions array used to print the booklet
  for (const q of pack.questions) {
    if (q.number < 1 || q.number > 100) continue;
    const verifiedLetter = getCorrectOptionLetter(q.opciones);
    const bubble = getA9Zona1BubblePosition(q.number, verifiedLetter);
    page.drawCircle({
      x: bubble.x,
      y: bubble.y,
      size: bubble.radius,
      color: black,
    });
  }
}

/** Stamps a clean correlative simulacro identifier in the top-right corner of A9 answer sheets. */
function drawA9ExamCodeStamp(
  page: PDFPage,
  pack: PaperSimulacroPack,
  variantLabel: string,
  boldFont: PDFFont
): void {
  const navy = rgb(OFFICIAL_NAVY_RGB.r, OFFICIAL_NAVY_RGB.g, OFFICIAL_NAVY_RGB.b);
  const stamp = sanitizePdfWinAnsiText(`${pack.examCode} · Modelo ${pack.modelo} · ${variantLabel}`);
  const fontSize = 9;
  const stampW = boldFont.widthOfTextAtSize(stamp, fontSize);
  const x = A4_WIDTH_PT - 30 - stampW;
  const y = A4_HEIGHT_PT - 21;
  // Crisp white backing box in the clean top margin so stamp is always legible on print
  page.drawRectangle({
    x: x - 5,
    y: y - 3,
    width: stampW + 10,
    height: 14,
    color: rgb(1, 1, 1),
  });
  page.drawText(stamp, {
    x,
    y,
    size: fontSize,
    font: boldFont,
    color: navy,
  });
}

/**
 * Generates a print-ready official Policía Nacional (Escala Básica · 44ª Promoción) paper simulacro PDF:
 *   1. Clean Pure B&W Official Cover Page (44ª Promoción + Edupol sim-X, no instructions block)
 *   2. Single-column Official Booklet (Cuadernillo de Preguntas + Edupol sim-X footer)
 *   3. Single Complete Official A9 Answer Sheet (ESCALA BÁSICA / P. CONOCIMIENTOS + Model badge + Edupol sim-X corner stamp)
 *
 * Also builds standalone 1-page Blank A9 and Solved A9 PDFs for optional 1-tap downloads.
 */
export async function generatePaperSimulacroPdf(
  pack: PaperSimulacroPack,
  options: GeneratePaperSimulacroOptions = {}
): Promise<GeneratedPaperSimulacroPdf> {
  // Mandatory pre-export 1-to-1 sync & deduplication validation between booklet options and Hoja A9
  validatePaperSimulacroA9Sync(pack);

  const a9Bytes = await loadOfficialA9TemplateBytes(options.a9TemplateBytes);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Simulacro Oficial Policía Nacional · ${pack.examCode}`);
  pdfDoc.setAuthor('Plan CNP · Oposición Escala Básica');
  pdfDoc.setSubject('Portada oficial limpia, Cuestionario de preguntas y Hoja A9 completa');
  pdfDoc.setCreator('Plan CNP');

  const helv = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const helvItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const helvBoldItalic = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);
  const timesBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const timesItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  const timesBoldItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanBoldItalic);

  const bookletFontSet: StyledPdfFontSet = {
    regular: helv,
    bold: helvBold,
    italic: helvItalic,
    boldItalic: helvBoldItalic,
  };

  // Embed the official A9 vector sheet ONCE
  let embeddedA9: Awaited<ReturnType<PDFDocument['embedPdf']>>[number] | null = null;
  if (a9Bytes) {
    try {
      const [firstEmbedded] = await pdfDoc.embedPdf(a9Bytes, [0]);
      embeddedA9 = firstEmbedded;
    } catch {
      embeddedA9 = null;
    }
  }
  const usedVectorFallbackA9 = !embeddedA9;

  // Pre-paginate all questions
  const measured = measureQuestions(pack.questions, bookletFontSet);
  const questionPages = paginateMeasuredQuestions(measured);
  const questionPagesCount = questionPages.length;

  // Section 1: Cover Page — either user-uploaded PDF cover (+ simulacro name ONLY) or Clean B&W Official Cover
  const coverPage = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  let usedCustomCover = false;
  if (options.coverTemplateBytes && options.coverTemplateBytes.byteLength > 0) {
    try {
      const [embeddedCover] = await pdfDoc.embedPdf(options.coverTemplateBytes, [0]);
      const rect = computeCoverEmbedRect(
        embeddedCover.width,
        embeddedCover.height,
        A4_WIDTH_PT,
        A4_HEIGHT_PT
      );
      coverPage.drawRectangle({
        x: 0,
        y: 0,
        width: A4_WIDTH_PT,
        height: A4_HEIGHT_PT,
        color: rgb(1, 1, 1),
      });
      coverPage.drawPage(embeddedCover, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });

      const stamp = sanitizeCustomCoverStamp(options.customCoverStamp);
      const rawTitle = resolveCustomCoverTitle(pack.examCode, undefined, stamp.titlePrefix);
      const titleText = sanitizePdfWinAnsiText(rawTitle);
      if (titleText.length > 0) {
        const maxTextWidth = A4_WIDTH_PT - 72;
        let fontSize = stamp.fontSize;
        let textWidth = timesBold.widthOfTextAtSize(titleText, fontSize);
        while (textWidth > maxTextWidth && fontSize > 10) {
          fontSize -= 0.5;
          textWidth = timesBold.widthOfTextAtSize(titleText, fontSize);
        }
        const x = (A4_WIDTH_PT - textWidth) / 2;
        const y = computeCoverTitleBaselineY(stamp.yPercent, fontSize, A4_HEIGHT_PT);
        coverPage.drawText(titleText, {
          x,
          y,
          size: fontSize,
          font: timesBold,
          color: rgb(0.06, 0.06, 0.06),
        });
      }
      usedCustomCover = true;
    } catch {
      usedCustomCover = false;
    }
  }

  if (!usedCustomCover) {
    drawCleanOfficialCoverPage(coverPage, pack, {
      helvBold,
      timesBold,
      timesItalic,
      timesBoldItalic,
    });
  }

  // Section 2: Single-column Official Question Booklet (stamped with Edupol sim-X on every page)
  for (let i = 0; i < questionPages.length; i++) {
    if (i > 0 && i % 4 === 0) {
      await yieldToEventLoop();
    }
    const qPage = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    drawQuestionBookletPage(
      qPage,
      questionPages[i],
      i + 1,
      i === questionPages.length - 1,
      pack.modelo,
      pack.examCode,
      { helv, helvBold, helvItalic, helvBoldItalic, timesBold }
    );
  }

  await yieldToEventLoop();

  // Section 3: SINGLE Complete Official A9 Answer Sheet (ESCALA BÁSICA / P. CONOCIMIENTOS + Model badge + solutions + Edupol sim-X)
  const solvedA9Page = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  if (embeddedA9) {
    solvedA9Page.drawPage(embeddedA9, {
      x: 0,
      y: 0,
      width: A4_WIDTH_PT,
      height: A4_HEIGHT_PT,
    });
  } else {
    drawFallbackVectorA9Page(solvedA9Page, helv, helvBold);
  }
  drawSolvedA9Overlay(solvedA9Page, pack, helvBold);
  drawA9ExamCodeStamp(solvedA9Page, pack, 'HOJA A9 · SOLUCIONES', helvBold);

  await yieldToEventLoop();
  const pdfBytes = await pdfDoc.save({ useObjectStreams: false });

  const includeStandalone = options.includeStandaloneA9Sheets !== false;
  let blankA9PdfBytes: Uint8Array = new Uint8Array(0);
  let solvedA9PdfBytes: Uint8Array = new Uint8Array(0);

  if (includeStandalone) {
    await yieldToEventLoop();
    const blankDoc = await PDFDocument.create();
    blankDoc.setTitle(`Hoja de Respuestas A9 Vacía · ${pack.examCode}`);
    const bHelv = await blankDoc.embedFont(StandardFonts.Helvetica);
    const bHelvBold = await blankDoc.embedFont(StandardFonts.HelveticaBold);
    const bPage = blankDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    if (a9Bytes && !usedVectorFallbackA9) {
      const [bEmb] = await blankDoc.embedPdf(a9Bytes, [0]);
      bPage.drawPage(bEmb, { x: 0, y: 0, width: A4_WIDTH_PT, height: A4_HEIGHT_PT });
    } else {
      drawFallbackVectorA9Page(bPage, bHelv, bHelvBold);
    }
    drawA9ExamCodeStamp(bPage, pack, 'HOJA A9 VACÍA', bHelvBold);
    blankA9PdfBytes = await blankDoc.save({ useObjectStreams: false });

    await yieldToEventLoop();
    const solvedDoc = await PDFDocument.create();
    solvedDoc.setTitle(`Plantilla de Soluciones A9 · ${pack.examCode}`);
    const sHelv = await solvedDoc.embedFont(StandardFonts.Helvetica);
    const sHelvBold = await solvedDoc.embedFont(StandardFonts.HelveticaBold);
    const sPage = solvedDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    if (a9Bytes && !usedVectorFallbackA9) {
      const [sEmb] = await solvedDoc.embedPdf(a9Bytes, [0]);
      sPage.drawPage(sEmb, { x: 0, y: 0, width: A4_WIDTH_PT, height: A4_HEIGHT_PT });
    } else {
      drawFallbackVectorA9Page(sPage, sHelv, sHelvBold);
    }
    drawSolvedA9Overlay(sPage, pack, sHelvBold);
    drawA9ExamCodeStamp(sPage, pack, 'HOJA A9 · SOLUCIONES', sHelvBold);
    solvedA9PdfBytes = await solvedDoc.save({ useObjectStreams: false });
  }

  const safeSlug = formatExamCodeFilenameSlug(pack.examCode);
  const fileName = `${safeSlug}_Modelo_${pack.modelo}.pdf`;
  const blankA9FileName = `Hoja_A9_Respuestas_${safeSlug}_Modelo_${pack.modelo}.pdf`;
  const solvedA9FileName = `Plantilla_A9_Soluciones_${safeSlug}_Modelo_${pack.modelo}.pdf`;

  return {
    pdfBytes,
    fileName,
    blankA9PdfBytes,
    blankA9FileName,
    solvedA9PdfBytes,
    solvedA9FileName,
    pageCount: pdfDoc.getPageCount(),
    questionPagesCount,
    pack,
    usedVectorFallbackA9,
    usedCustomCover,
  };
}

/**
 * Generates a lightweight 1-page standalone A9 PDF (either blank or solved) on demand
 * without rebuilding the entire question booklet.
 */
export async function generateStandaloneA9Pdf(
  pack: PaperSimulacroPack,
  variant: 'blank' | 'solved',
  options: Pick<GeneratePaperSimulacroOptions, 'a9TemplateBytes'> = {}
): Promise<{ pdfBytes: Uint8Array; fileName: string }> {
  validatePaperSimulacroA9Sync(pack);
  const a9Bytes = await loadOfficialA9TemplateBytes(options.a9TemplateBytes);
  const doc = await PDFDocument.create();
  doc.setTitle(
    variant === 'solved'
      ? `Plantilla de Soluciones A9 · ${pack.examCode}`
      : `Hoja de Respuestas A9 Vacía · ${pack.examCode}`
  );
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  let usedFallback = false;
  if (a9Bytes) {
    try {
      const [emb] = await doc.embedPdf(a9Bytes, [0]);
      page.drawPage(emb, { x: 0, y: 0, width: A4_WIDTH_PT, height: A4_HEIGHT_PT });
    } catch {
      usedFallback = true;
    }
  } else {
    usedFallback = true;
  }
  if (usedFallback) {
    drawFallbackVectorA9Page(page, helv, helvBold);
  }
  if (variant === 'solved') {
    drawSolvedA9Overlay(page, pack, helvBold);
    drawA9ExamCodeStamp(page, pack, 'HOJA A9 · SOLUCIONES', helvBold);
  } else {
    drawA9ExamCodeStamp(page, pack, 'HOJA A9 VACÍA', helvBold);
  }
  const pdfBytes = await doc.save({ useObjectStreams: false });
  const safeSlug = formatExamCodeFilenameSlug(pack.examCode);
  const fileName =
    variant === 'solved'
      ? `Plantilla_A9_Soluciones_${safeSlug}_Modelo_${pack.modelo}.pdf`
      : `Hoja_A9_Respuestas_${safeSlug}_Modelo_${pack.modelo}.pdf`;
  return { pdfBytes, fileName };
}
