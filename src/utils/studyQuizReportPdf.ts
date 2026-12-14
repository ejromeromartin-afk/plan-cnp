import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StudyHistoryRecord, StudyQuestion } from '../types/study';
import { getBoeBlockForQuestion, getCorrectOptionIndex } from './studyQuestionV2';

export interface StudyQuizShareDetail {
  athleteName: string;
  record: Pick<
    StudyHistoryRecord,
    | 'date'
    | 'label'
    | 'mode'
    | 'total'
    | 'correct'
    | 'wrong'
    | 'blank'
    | 'score'
    | 'scoreNoDudas'
    | 'dudaCount'
    | 'dudaRight'
    | 'dudaWrong'
    | 'timeSpent'
    | 'blockStats'
  >;
  questions: StudyQuestion[];
  answers: Array<number | null>;
  dudas: boolean[];
}

export interface GeneratedStudyQuizPdf {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
}

const LETTERS: ReadonlyArray<'A' | 'B' | 'C'> = ['A', 'B', 'C'];

/**
 * Strips inline formatting markup and normalizes text so pdf-lib's StandardFonts (WinAnsi)
 * never throw on emojis, smart punctuation, or unsupported glyphs while keeping Spanish accents intact.
 */
export function sanitizeWinAnsiText(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/<\/?(?:u|b|i|strong|em|mark|del|s|br)\b[^>]*>/gi, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let out = '';
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      code === 0x20ac
    ) {
      out += cleaned[i];
    }
  }
  return out.trim();
}

function formatDurationPdf(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Builds a compact per-question answer strip for WhatsApp text messages so Raúl sees every
 * answer immediately even before opening the attached full test PDF.
 * Example: "1:A✓ 2:B✗(C)? 3:—(A)"
 */
export function formatCompactAnswersForWhatsApp(
  questions: StudyQuestion[],
  answers: Array<number | null>,
  dudas: boolean[],
  maxInline = 50
): string {
  if (questions.length === 0) return '';
  const items: string[] = [];
  const limit = Math.min(questions.length, maxInline);

  for (let i = 0; i < limit; i += 1) {
    const q = questions[i];
    const ans = answers[i] ?? null;
    const isDuda = Boolean(dudas[i]);
    const correctIdx = getCorrectOptionIndex(q.opciones);
    const correctLetter = LETTERS[correctIdx] || 'A';
    const dudaMark = isDuda ? '?' : '';

    if (ans === null) {
      items.push(`${i + 1}:—(${correctLetter})${dudaMark}`);
    } else if (ans === correctIdx) {
      items.push(`${i + 1}:${LETTERS[ans]}✓${dudaMark}`);
    } else {
      items.push(`${i + 1}:${LETTERS[ans]}✗(${correctLetter})${dudaMark}`);
    }
  }

  const suffix =
    questions.length > limit
      ? ` … (+${questions.length - limit} más en PDF adjunto)`
      : '';
  return `${items.join(' ')}${suffix}`;
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizeWinAnsiText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Guard very long unbreakable tokens
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function slugifyFileNamePart(raw: string): string {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return ascii || 'Test';
}

/**
 * Generates a complete, clean A4 PDF of the finished test containing:
 * - Score summary (nota neta, aciertos, fallos, en blanco, precisión, dudosas, bloques BOE)
 * - Compact quick-scan answer sheet (hoja rápida de respuestas)
 * - Every single question, all 3 options, Eduardo's selected choice, the correct answer,
 *   doubtful marker [DUDOSA], legal reference, and explanation.
 */
export async function buildStudyQuizReportPdf(
  detail: StudyQuizShareDetail
): Promise<GeneratedStudyQuizPdf> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 36;
  const MARGIN_TOP = 36;
  const MARGIN_BOTTOM = 42;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;

  const COLOR_NAVY = rgb(0.06, 0.1, 0.17);
  const COLOR_TEXT = rgb(0.11, 0.15, 0.23);
  const COLOR_MUTED = rgb(0.36, 0.43, 0.53);
  const COLOR_BORDER = rgb(0.82, 0.86, 0.91);
  const COLOR_CARD_BG = rgb(0.96, 0.97, 0.99);
  const COLOR_GREEN = rgb(0.04, 0.5, 0.31);
  const COLOR_RED = rgb(0.75, 0.14, 0.22);
  const COLOR_AMBER = rgb(0.72, 0.43, 0.04);
  const COLOR_WHITE = rgb(1, 1, 1);

  const pages: PDFPage[] = [];
  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = PAGE_H - MARGIN_TOP;

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < MARGIN_BOTTOM) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      pages.push(page);
      y = PAGE_H - MARGIN_TOP;
    }
  };

  const rec = detail.record;
  const dateShort = (rec.date || new Date().toISOString()).slice(0, 10);
  const answered = rec.correct + rec.wrong;
  const precisionPct = answered > 0 ? Math.round((rec.correct / answered) * 100) : 0;
  const accPct = rec.total > 0 ? Math.round((rec.correct / rec.total) * 100) : 0;

  // 1. Header Banner
  const headerH = 54;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - headerH,
    width: CONTENT_W,
    height: headerH,
    color: COLOR_NAVY,
  });
  page.drawText('PLAN CNP · TEST CORREGIDO CON RESPUESTAS (PARA RAUL)', {
    x: MARGIN_X + 14,
    y: y - 22,
    size: 11.5,
    font: fontBold,
    color: COLOR_WHITE,
  });
  const subHeader = sanitizeWinAnsiText(
    `${detail.athleteName || 'Alumno'} · ${dateShort} · ${rec.label} (${
      rec.mode === 'simulacro' ? 'Simulacro oficial' : 'Modo Estudio'
    }) · Tiempo ${formatDurationPdf(rec.timeSpent)}`
  );
  page.drawText(subHeader.slice(0, 105), {
    x: MARGIN_X + 14,
    y: y - 39,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.79, 0.85, 0.93),
  });
  y -= headerH + 12;

  // 2. KPI Summary Box
  const blockSummaryParts = (['A', 'B', 'C'] as const)
    .map((blk) => {
      const st = rec.blockStats?.[blk];
      if (!st || st.t === 0) return null;
      const pct = Math.round((st.c / st.t) * 100);
      return `Bloque ${blk}: ${st.c}/${st.t} (${st.w}F, ${st.b}B · ${pct}%)`;
    })
    .filter((x): x is string => Boolean(x));

  const dudaDelta = Number((rec.score - rec.scoreNoDudas).toFixed(2));
  const summaryLines = [
    `NOTA NETA: ${rec.score.toFixed(2)} / 10   |   Aciertos: ${rec.correct}/${rec.total} (${accPct}%)   |   Fallos (-0,5): ${rec.wrong}   |   En blanco: ${rec.blank}   |   Precision: ${precisionPct}%`,
    rec.dudaCount > 0
      ? `Dudosas (Clic Critico): ${rec.dudaCount} (${rec.dudaRight} acertadas, ${rec.dudaWrong} falladas) · Nota sin arriesgar: ${rec.scoreNoDudas.toFixed(2)} (${dudaDelta >= 0 ? `+${dudaDelta.toFixed(2)}` : dudaDelta.toFixed(2)} pts)`
      : 'Dudosas (Clic Critico): 0 marcadas',
    blockSummaryParts.length > 0 ? `Bloques BOE: ${blockSummaryParts.join('  |  ')}` : null,
  ].filter((x): x is string => Boolean(x));

  const summaryBoxH = 14 + summaryLines.length * 14;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - summaryBoxH,
    width: CONTENT_W,
    height: summaryBoxH,
    color: COLOR_CARD_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.8,
  });
  summaryLines.forEach((line, idx) => {
    const safeLine = sanitizeWinAnsiText(line);
    page.drawText(safeLine, {
      x: MARGIN_X + 12,
      y: y - 16 - idx * 14,
      size: idx === 0 ? 9 : 8.2,
      font: idx === 0 ? fontBold : fontRegular,
      color: idx === 0 ? COLOR_NAVY : COLOR_TEXT,
    });
  });
  y -= summaryBoxH + 14;

  // 3. Hoja Rápida de Respuestas (5 columns)
  page.drawText('HOJA RAPIDA DE RESPUESTAS', {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: fontBold,
    color: COLOR_NAVY,
  });
  y -= 13;

  const cols = 4;
  const colW = CONTENT_W / cols;
  const rows = Math.ceil(detail.questions.length / cols);
  for (let r = 0; r < rows; r += 1) {
    ensureSpace(13);
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      if (idx >= detail.questions.length) continue;
      const q = detail.questions[idx];
      const ans = detail.answers[idx] ?? null;
      const isDuda = Boolean(detail.dudas[idx]);
      const correctIdx = getCorrectOptionIndex(q.opciones);
      const corrLetter = LETTERS[correctIdx] || 'A';
      const dudaSuffix = isDuda ? ' [?]' : '';

      let cellText = '';
      let cellColor = COLOR_MUTED;
      if (ans === null) {
        cellText = `#${idx + 1}: -- (Corr: ${corrLetter})${dudaSuffix}`;
        cellColor = COLOR_MUTED;
      } else if (ans === correctIdx) {
        cellText = `#${idx + 1}: ${LETTERS[ans]} [OK]${dudaSuffix}`;
        cellColor = COLOR_GREEN;
      } else {
        cellText = `#${idx + 1}: ${LETTERS[ans]} [X -> ${corrLetter}]${dudaSuffix}`;
        cellColor = COLOR_RED;
      }

      page.drawText(cellText, {
        x: MARGIN_X + c * colW,
        y,
        size: 7.8,
        font: ans !== null && ans !== correctIdx ? fontBold : fontRegular,
        color: cellColor,
      });
    }
    y -= 11.5;
  }

  y -= 8;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: MARGIN_X + CONTENT_W, y },
    thickness: 0.7,
    color: COLOR_BORDER,
  });
  y -= 16;

  // 4. Full Question-by-Question Breakdown
  ensureSpace(22);
  page.drawText(
    `DETALLE COMPLETO PREGUNTA A PREGUNTA (${detail.questions.length} PREGUNTAS)`,
    {
      x: MARGIN_X,
      y,
      size: 9.5,
      font: fontBold,
      color: COLOR_NAVY,
    }
  );
  y -= 16;

  for (let i = 0; i < detail.questions.length; i += 1) {
    const q = detail.questions[i];
    const ans = detail.answers[i] ?? null;
    const isDuda = Boolean(detail.dudas[i]);
    const correctIdx = getCorrectOptionIndex(q.opciones);
    const boeBlk = getBoeBlockForQuestion(q);

    const statusLabel =
      ans === null ? 'EN BLANCO' : ans === correctIdx ? 'ACIERTO' : 'FALLO';
    const statusColor =
      ans === null ? COLOR_MUTED : ans === correctIdx ? COLOR_GREEN : COLOR_RED;

    const stemLines = wrapTextLines(`${i + 1}. ${q.enunciado}`, fontBold, 8.8, CONTENT_W - 8);
    const optionEntries = q.opciones.map((opt, optIdx) => {
      const letter = LETTERS[optIdx] || 'A';
      const isChosen = ans === optIdx;
      const isCorrect = optIdx === correctIdx;
      let tag = '';
      let color = COLOR_TEXT;
      let isBoldOpt = false;

      if (isChosen && isCorrect) {
        tag = '  [TU RESPUESTA · CORRECTA]';
        color = COLOR_GREEN;
        isBoldOpt = true;
      } else if (isChosen && !isCorrect) {
        tag = '  [TU RESPUESTA · FALLO]';
        color = COLOR_RED;
        isBoldOpt = true;
      } else if (!isChosen && isCorrect) {
        tag = '  [CORRECTA]';
        color = COLOR_GREEN;
        isBoldOpt = true;
      }

      const wrapped = wrapTextLines(
        `${letter.toLowerCase()}) ${opt.texto}${tag}`,
        isBoldOpt ? fontBold : fontRegular,
        8.2,
        CONTENT_W - 18
      );
      return { wrapped, color, isBoldOpt };
    });

    const explanationRaw = [q.ref, q.retroalimentacion]
      .filter(Boolean)
      .join(' · ');
    const expLines = explanationRaw
      ? wrapTextLines(`Referencia / Explicacion: ${explanationRaw}`, fontRegular, 7.6, CONTENT_W - 16)
      : [];

    const estimatedBlockHeight =
      14 +
      stemLines.length * 11 +
      optionEntries.reduce((acc, o) => acc + o.wrapped.length * 10.5 + 1.5, 0) +
      (expLines.length > 0 ? expLines.length * 9.5 + 4 : 0) +
      14;

    ensureSpace(Math.min(estimatedBlockHeight, PAGE_H - MARGIN_TOP - MARGIN_BOTTOM - 20));

    // Meta line: #N · Tema X · Bloque Y | STATUS | [DUDOSA]
    const topicTag = q.tema !== null ? `Tema ${q.tema}` : q.bloque;
    const metaPrefix = sanitizeWinAnsiText(
      `#${i + 1} · ${topicTag}${boeBlk ? ` · Bloque ${boeBlk}` : ''}`
    );
    page.drawText(metaPrefix, {
      x: MARGIN_X,
      y,
      size: 7.8,
      font: fontBold,
      color: COLOR_MUTED,
    });
    const metaWidth = fontBold.widthOfTextAtSize(metaPrefix, 7.8);
    page.drawText(`   [${statusLabel}]`, {
      x: MARGIN_X + metaWidth,
      y,
      size: 7.8,
      font: fontBold,
      color: statusColor,
    });
    if (isDuda) {
      const statusW = fontBold.widthOfTextAtSize(`   [${statusLabel}]`, 7.8);
      page.drawText('   [DUDOSA]', {
        x: MARGIN_X + metaWidth + statusW,
        y,
        size: 7.8,
        font: fontBold,
        color: COLOR_AMBER,
      });
    }
    y -= 12;

    // Question stem
    for (const line of stemLines) {
      ensureSpace(12);
      page.drawText(line, {
        x: MARGIN_X + 2,
        y,
        size: 8.8,
        font: fontBold,
        color: COLOR_NAVY,
      });
      y -= 11;
    }
    y -= 2;

    // Options A/B/C
    for (const entry of optionEntries) {
      for (const line of entry.wrapped) {
        ensureSpace(11);
        page.drawText(line, {
          x: MARGIN_X + 12,
          y,
          size: 8.2,
          font: entry.isBoldOpt ? fontBold : fontRegular,
          color: entry.color,
        });
        y -= 10.5;
      }
      y -= 1.5;
    }

    // Reference & Explanation
    if (expLines.length > 0) {
      y -= 1;
      for (const line of expLines) {
        ensureSpace(10);
        page.drawText(line, {
          x: MARGIN_X + 12,
          y,
          size: 7.6,
          font: fontRegular,
          color: COLOR_MUTED,
        });
        y -= 9.5;
      }
    }

    // Separator line
    y -= 5;
    ensureSpace(8);
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: MARGIN_X + CONTENT_W, y },
      thickness: 0.45,
      color: COLOR_BORDER,
    });
    y -= 11;
  }

  // Page Footers
  const totalPages = pages.length;
  const footerTitle = sanitizeWinAnsiText(`Plan CNP · Test corregido para Raul · ${rec.label}`);
  pages.forEach((p, idx) => {
    p.drawText(footerTitle.slice(0, 80), {
      x: MARGIN_X,
      y: 20,
      size: 7.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    const pageLabel = `Pag. ${idx + 1} / ${totalPages}`;
    const pw = fontRegular.widthOfTextAtSize(pageLabel, 7.5);
    p.drawText(pageLabel, {
      x: PAGE_W - MARGIN_X - pw,
      y: 20,
      size: 7.5,
      font: fontBold,
      color: COLOR_MUTED,
    });
  });

  const bytes = await pdfDoc.save();
  const fileName = `Test-Raul-${slugifyFileNamePart(rec.label)}-${dateShort}.pdf`;

  return {
    bytes,
    fileName,
    pageCount: totalPages,
  };
}
