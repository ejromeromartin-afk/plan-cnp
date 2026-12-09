import type { StudyQuestionOption } from '../types/study';

export interface InlineTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/**
 * Accent- and case-insensitive detector for question stems that refer to
 * visual text formatting (underline, bold, italic, highlight, strikethrough),
 * typically in Lengua/Ortografía questions.
 */
export const VISUAL_FORMAT_MENTION_REGEX =
  /\b(?:subrayad[oa]s?|negrita|cursiva|resaltad[oa]s?|tachad[oa]s?)\b/i;

const HTML_PAIR_TAG_REGEX =
  /<(u|b|i|strong|em)\b[^>]*>[\s\S]*?<\/\1>/i;
const MD_BOLD_PAIR_REGEX = /\*\*[^\s*](?:[\s\S]*?[^\s*])?\*\*/;
// Match __text__ (strictly 2 underscores wrapping non-underscore content) so fill-in-the-blank ______ never triggers
const MD_UNDERLINE_PAIR_REGEX = /(?<!_)__(?!_)[^\s_](?:[^_]*?[^\s_])?__(?!_)/;

function stripDiacriticsLower(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Returns true if the stem explicitly mentions visual formatting like
 * "subrayado", "subrayada", "negrita", "cursiva", "resaltado", "tachado".
 */
export function mentionsVisualFormat(enunciado: string): boolean {
  const norm = stripDiacriticsLower(enunciado);
  if (!norm) return false;
  return VISUAL_FORMAT_MENTION_REGEX.test(norm);
}

/**
 * Returns true if the text contains explicit paired inline formatting markup:
 * `<u>...</u>`, `<b>...</b>`, `<strong>...</strong>`, `<i>...</i>`, `<em>...</em>`,
 * `**...**`, or `__...__` (excluding fill-in-the-blank underscores like `______`).
 */
export function hasInlineFormatMarkup(text: string): boolean {
  const raw = String(text || '');
  if (!raw) return false;
  return (
    HTML_PAIR_TAG_REGEX.test(raw) ||
    MD_BOLD_PAIR_REGEX.test(raw) ||
    MD_UNDERLINE_PAIR_REGEX.test(raw)
  );
}

/**
 * Returns true when a question's stem mentions lost visual formatting
 * (subrayado/negrita/cursiva/resaltado/tachado) AND neither the stem nor any
 * option carries formatting markup (`<u>`, `<b>`, `<i>`, `**`, `__`).
 * Such questions must be excluded from simulacros/PDFs until formatted.
 */
export function isPendingVisualFormatQuestion(q: {
  enunciado: string;
  opciones: readonly (string | StudyQuestionOption)[];
}): boolean {
  if (!q || !mentionsVisualFormat(q.enunciado)) return false;
  if (hasInlineFormatMarkup(q.enunciado)) return false;
  for (const opt of q.opciones || []) {
    const txt = typeof opt === 'string' ? opt : opt?.texto || '';
    if (hasInlineFormatMarkup(txt)) return false;
  }
  return true;
}

interface ActiveStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

function pushRun(runs: InlineTextRun[], text: string, style: ActiveStyle): void {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (
    last &&
    Boolean(last.bold) === style.bold &&
    Boolean(last.italic) === style.italic &&
    Boolean(last.underline) === style.underline
  ) {
    last.text += text;
    return;
  }
  const next: InlineTextRun = { text };
  if (style.bold) next.bold = true;
  if (style.italic) next.italic = true;
  if (style.underline) next.underline = true;
  runs.push(next);
}

function findClosingHtmlTag(src: string, tagName: string, fromIdx: number): {
  contentEnd: number;
  afterClose: number;
} | null {
  const lower = src.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let depth = 1;
  let pos = fromIdx;

  while (pos < src.length) {
    const nextClose = lower.indexOf(closeToken, pos);
    if (nextClose === -1) return null;

    // Check if there is a nested opening tag of the same name before nextClose
    let nextOpen = lower.indexOf(openToken, pos);
    while (nextOpen !== -1 && nextOpen < nextClose) {
      const charAfter = lower[nextOpen + openToken.length];
      if (charAfter === '>' || charAfter === ' ') {
        const openEnd = src.indexOf('>', nextOpen);
        if (openEnd !== -1 && openEnd < nextClose) {
          depth += 1;
          pos = openEnd + 1;
          nextOpen = lower.indexOf(openToken, pos);
          continue;
        }
      }
      nextOpen = lower.indexOf(openToken, nextOpen + 1);
    }

    depth -= 1;
    if (depth === 0) {
      return { contentEnd: nextClose, afterClose: nextClose + closeToken.length };
    }
    pos = nextClose + closeToken.length;
  }
  return null;
}

function findClosingMarkdownDelimiter(
  src: string,
  delim: '**' | '__',
  fromIdx: number
): number {
  const char = delim[0];
  let idx = fromIdx;
  while (idx < src.length - 1) {
    const found = src.indexOf(delim, idx);
    if (found === -1) return -1;
    // For '__', avoid matching inside a run of 3+ underscores
    if (delim === '__') {
      const prevChar = found > 0 ? src[found - 1] : '';
      const nextChar = src[found + 2] || '';
      if (prevChar === '_' || nextChar === '_') {
        idx = found + 1;
        continue;
      }
    }
    // Must wrap at least 1 non-whitespace, non-delimiter character
    const inner = src.slice(fromIdx, found);
    if (inner.length > 0 && inner.trim().length > 0 && !inner.startsWith(char)) {
      return found;
    }
    idx = found + 1;
  }
  return -1;
}

function parseRunsRecursive(
  src: string,
  style: ActiveStyle,
  out: InlineTextRun[]
): void {
  let i = 0;
  let plainStart = 0;

  const flushPlain = (endIdx: number) => {
    if (endIdx > plainStart) {
      pushRun(out, src.slice(plainStart, endIdx), style);
    }
  };

  while (i < src.length) {
    // 1. Safe whitelist HTML-like inline tags: <u>, <b>, <i>, <strong>, <em>
    if (src[i] === '<') {
      const openMatch = src.slice(i).match(/^<(u|b|i|strong|em)\b[^>]*>/i);
      if (openMatch) {
        const tag = openMatch[1].toLowerCase();
        const innerStart = i + openMatch[0].length;
        const closed = findClosingHtmlTag(src, tag, innerStart);
        if (closed) {
          flushPlain(i);
          const nextStyle: ActiveStyle = {
            bold: style.bold || tag === 'b' || tag === 'strong',
            italic: style.italic || tag === 'i' || tag === 'em',
            underline: style.underline || tag === 'u',
          };
          parseRunsRecursive(src.slice(innerStart, closed.contentEnd), nextStyle, out);
          i = closed.afterClose;
          plainStart = i;
          continue;
        }
      }
    }

    // 2. Markdown bold: **...**
    if (src[i] === '*' && src[i + 1] === '*') {
      const innerStart = i + 2;
      if (innerStart < src.length && src[innerStart] !== ' ' && src[innerStart] !== '*') {
        const closeIdx = findClosingMarkdownDelimiter(src, '**', innerStart);
        if (closeIdx !== -1 && src[closeIdx - 1] !== ' ') {
          flushPlain(i);
          parseRunsRecursive(
            src.slice(innerStart, closeIdx),
            { ...style, bold: true },
            out
          );
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }

    // 3. Markdown underline: __...__ (strictly 2 underscores, never fill-in-the-blank ___)
    if (
      src[i] === '_' &&
      src[i + 1] === '_' &&
      (i === 0 || src[i - 1] !== '_') &&
      src[i + 2] !== '_'
    ) {
      const innerStart = i + 2;
      if (innerStart < src.length && src[innerStart] !== ' ' && src[innerStart] !== '_') {
        const closeIdx = findClosingMarkdownDelimiter(src, '__', innerStart);
        if (closeIdx !== -1 && src[closeIdx - 1] !== ' ') {
          flushPlain(i);
          parseRunsRecursive(
            src.slice(innerStart, closeIdx),
            { ...style, underline: true },
            out
          );
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  flushPlain(src.length);
}

/**
 * Safely parses inline formatting markup (`<u>`, `<b>`, `<i>`, `<strong>`, `<em>`,
 * `**...**`, `__...__`) into typed plain-text runs with zero HTML injection.
 * Fill-in-the-blank runs (`___`, `______`) are preserved verbatim as plain text.
 */
export function parseInlineFormattedRuns(text: string): InlineTextRun[] {
  const raw = String(text || '');
  if (!raw) return [];
  const runs: InlineTextRun[] = [];
  parseRunsRecursive(raw, { bold: false, italic: false, underline: false }, runs);
  return runs;
}

/**
 * Returns plain readable text with supported inline formatting markers stripped
 * (useful for aria-labels, stem deduplication, and search indexing).
 */
export function stripInlineFormatTags(text: string): string {
  const runs = parseInlineFormattedRuns(text);
  if (runs.length === 0) return String(text || '');
  return runs.map((r) => r.text).join('');
}
