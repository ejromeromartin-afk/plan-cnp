import { loadPdfJs } from './pdfJsLoader';

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  hasEOL: boolean;
}

interface RawTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

function itemsToOrderedLines(items: PositionedTextItem[]): string[] {
  if (items.length === 0) return [];

  // Group into visual horizontal lines by Y coordinate (within 3.5pt tolerance)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let currentLine = '';
  let lineY: number | null = null;
  let lastX = -1;

  for (const item of sorted) {
    const str = item.str;
    if (lineY !== null && Math.abs(item.y - lineY) > 3.5) {
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      currentLine = str;
      lineY = item.y;
      lastX = item.x;
    } else {
      if (
        currentLine &&
        str &&
        !currentLine.endsWith(' ') &&
        !str.startsWith(' ') &&
        (lastX < 0 || item.x - lastX > 1.5)
      ) {
        currentLine += ` ${str}`;
      } else {
        currentLine += str;
      }
      if (lineY === null) lineY = item.y;
      lastX = item.x;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  return lines;
}

export interface PdfTextExtractionResult {
  text: string;
  numPages: number;
  usefulChars: number;
  charsPerPage: number;
  needsVisualOcr: boolean;
}

export const MIN_USEFUL_CHARS_PER_PAGE = 50;

/**
 * Extracts selectable plain text locally in the browser using pdfjs-dist (legacy Safari-safe build).
 * Sorts text runs into true visual reading order (handling single-column and 2-column exam PDFs).
 * Computes useful characters per page to automatically trigger multimodal OCR when < 50 chars/page.
 */
export async function extractTextFromPdfFile(
  file: File | Blob,
  maxPages = 160
): Promise<PdfTextExtractionResult> {
  const [pdfjsLib, buffer] = await Promise.all([loadPdfJs(), file.arrayBuffer()]);
  const bytes = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  let doc: Awaited<typeof loadingTask.promise> | null = null;

  try {
    doc = await loadingTask.promise;
    const totalPages = Math.min(doc.numPages, maxPages);
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      const positioned: PositionedTextItem[] = [];
      for (const rawItem of textContent.items) {
        const item = rawItem as RawTextItemLike;
        const str = typeof item.str === 'string' ? item.str : '';
        if (!str.trim()) continue;
        const x =
          Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform[4] : 0;
        const y =
          Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform[5] : 0;
        positioned.push({ str, x, y, hasEOL: Boolean(item.hasEOL) });
      }

      // Detect clear 2-column layout (significant items exclusively on left and right of midpoint)
      const midX = viewport.width / 2;
      const leftItems = positioned.filter((it) => it.x < midX - 24);
      const rightItems = positioned.filter((it) => it.x > midX + 12);
      const centerCrossingItems = positioned.filter(
        (it) => it.x >= midX - 24 && it.x <= midX + 12
      );
      const isTwoColumn =
        leftItems.length >= 18 &&
        rightItems.length >= 18 &&
        centerCrossingItems.length <= Math.max(4, positioned.length * 0.04);

      if (isTwoColumn) {
        const leftLines = itemsToOrderedLines(leftItems);
        const rightLines = itemsToOrderedLines(rightItems);
        pageTexts.push([...leftLines, ...rightLines].join('\n'));
      } else {
        pageTexts.push(itemsToOrderedLines(positioned).join('\n'));
      }
    }

    const text = pageTexts.join('\n\n');
    const usefulChars = text.replace(/\s+/g, '').length;
    const effectivePages = Math.max(1, totalPages);
    const charsPerPage = usefulChars / effectivePages;
    const needsVisualOcr = usefulChars === 0 || charsPerPage < MIN_USEFUL_CHARS_PER_PAGE;

    return {
      text,
      numPages: doc.numPages,
      usefulChars,
      charsPerPage,
      needsVisualOcr,
    };
  } finally {
    if (doc) {
      await doc.cleanup().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function isCanvasMostlyBlank(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return true;
  const imgData = ctx.getImageData(0, 0, width, height).data;
  const step = Math.max(1, Math.floor((width * height) / 12000));
  let sampled = 0;
  let nonWhite = 0;
  for (let px = 0; px < width * height; px += step) {
    const idx = px * 4;
    const r = imgData[idx];
    const g = imgData[idx + 1];
    const b = imgData[idx + 2];
    const a = imgData[idx + 3];
    sampled += 1;
    if (a > 20 && (r < 242 || g < 242 || b < 242)) {
      nonWhite += 1;
    }
  }
  if (sampled === 0) return true;
  return nonWhite / sampled < 0.0035;
}

export interface RenderedPdfImagesResult {
  pageImages: string[];
  numPages: number;
  skippedBlankPages: number;
}

/**
 * Renders non-blank PDF pages to JPEG base64 images via pdfjs-dist + <canvas>,
 * automatically skipping blank/empty pages (e.g. trailing blank sheets).
 */
export async function renderNonBlankPdfPagesToJpeg(
  file: File | Blob,
  options?: { maxPages?: number; maxWidth?: number; quality?: number }
): Promise<RenderedPdfImagesResult> {
  const maxPages = options?.maxPages ?? 10;
  const maxWidth = options?.maxWidth ?? 1500;
  const quality = options?.quality ?? 0.82;

  const [pdfjsLib, buffer] = await Promise.all([loadPdfJs(), file.arrayBuffer()]);
  const bytes = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  let doc: Awaited<typeof loadingTask.promise> | null = null;

  try {
    doc = await loadingTask.promise;
    const totalPages = Math.min(doc.numPages, maxPages);
    const pageImages: string[] = [];
    let skippedBlankPages = 0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.0, Math.max(1.2, maxWidth / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      if (isCanvasMostlyBlank(ctx, canvas.width, canvas.height)) {
        skippedBlankPages += 1;
        canvas.width = 0;
        canvas.height = 0;
        continue;
      }

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.split(',')[1] || '';
      if (base64) {
        pageImages.push(base64);
      }

      canvas.width = 0;
      canvas.height = 0;
    }

    return {
      pageImages,
      numPages: doc.numPages,
      skippedBlankPages,
    };
  } finally {
    if (doc) {
      await doc.cleanup().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }
}

export type MultimodalPdfPayload =
  | {
      mode: 'pdf';
      pdfBase64: string;
      pageImages?: undefined;
    }
  | {
      mode: 'images';
      pdfBase64?: undefined;
      pageImages: string[];
      skippedBlankPages: number;
    };

/**
 * Prepares a PDF for Gemini multimodal analysis:
 * - Sends raw PDF as base64 (application/pdf) when <= maxPdfBytes (default 10 MB raw ~ 13.3 MB base64).
 * - Automatically falls back to rendering non-blank pages to JPEG when the PDF exceeds the payload limit.
 */
export async function preparePdfForMultimodalAi(
  file: File | Blob,
  options?: { maxPdfBytes?: number; maxPages?: number; preferImages?: boolean }
): Promise<MultimodalPdfPayload> {
  const maxPdfBytes = options?.maxPdfBytes ?? 10 * 1024 * 1024;
  if (!options?.preferImages && file.size <= maxPdfBytes) {
    const pdfBase64 = await blobToBase64(file);
    return { mode: 'pdf', pdfBase64 };
  }

  const rendered = await renderNonBlankPdfPagesToJpeg(file, {
    maxPages: options?.maxPages ?? 10,
  });
  return {
    mode: 'images',
    pageImages: rendered.pageImages,
    skippedBlankPages: rendered.skippedBlankPages,
  };
}
