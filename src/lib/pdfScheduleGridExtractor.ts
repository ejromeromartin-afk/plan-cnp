import {
  extractPdfScheduleFromPageGeometry,
  type ExtractedPdfScheduleGrid,
  type PdfRectBox,
  type PdfTextBoxItem,
} from '../utils/pdfScheduleGridCore.ts';

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: number[]): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface RawPdfTextItem {
  str?: string;
  width?: number;
  height?: number;
  transform?: number[];
}

export interface PdfJsModuleLike {
  OPS: {
    save: number;
    restore: number;
    transform: number;
    constructPath: number;
    rectangle?: number;
  };
  getDocument: (src: { data: Uint8Array; useSystemFonts?: boolean }) => {
    promise: Promise<{
      numPages: number;
      getPage: (n: number) => Promise<{
        getTextContent: () => Promise<{ items: unknown[] }>;
        getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>;
      }>;
      cleanup: () => Promise<void>;
    }>;
    destroy: () => Promise<void>;
  };
}

/**
 * Extracts exact 2D cell boxes & text geometry from a schedule PDF using pdfjs-dist.
 * Accepts an optional `pdfjsModule` override so pure Node tests can pass `pdfjs-dist/legacy/build/pdf.mjs`.
 */
export async function extractScheduleGridFromPdfBytes(
  bytes: Uint8Array,
  options?: { pdfjsModule?: PdfJsModuleLike; maxExtraPages?: number }
): Promise<ExtractedPdfScheduleGrid & { numPages: number }> {
  const pdfjsLib =
    options?.pdfjsModule ??
    ((await (await import('./pdfJsLoader.ts')).loadPdfJs()) as unknown as PdfJsModuleLike);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  let doc: Awaited<typeof loadingTask.promise> | null = null;

  try {
    doc = await loadingTask.promise;
    const page1 = await doc.getPage(1);
    const [textContent, opList] = await Promise.all([
      page1.getTextContent(),
      page1.getOperatorList(),
    ]);

    const textItems: PdfTextBoxItem[] = [];
    for (const raw of textContent.items) {
      const it = raw as RawPdfTextItem;
      const str = typeof it.str === 'string' ? it.str.trim() : '';
      if (!str) continue;
      const t = Array.isArray(it.transform) && it.transform.length >= 6 ? it.transform : [1, 0, 0, 1, 0, 0];
      const h = typeof it.height === 'number' && it.height > 0 ? it.height : Math.abs(t[3]) || 8;
      const w = typeof it.width === 'number' && it.width >= 0 ? it.width : str.length * 4;
      textItems.push({
        str,
        x: t[4],
        y: t[5],
        w,
        h,
      });
    }

    const OPS = pdfjsLib.OPS;
    let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
    const stack: Matrix6[] = [];
    const boxes: PdfRectBox[] = [];

    const pushTransformedRect = (rx1: number, ry1: number, rx2: number, ry2: number) => {
      const [ax, ay] = transformPoint(ctm, rx1, ry1);
      const [bx, by] = transformPoint(ctm, rx2, ry2);
      const x1 = Math.min(ax, bx);
      const x2 = Math.max(ax, bx);
      const y1 = Math.min(ay, by);
      const y2 = Math.max(ay, by);
      const w = x2 - x1;
      const h = y2 - y1;
      if (w >= 25 && w <= 320 && h >= 7 && h <= 480) {
        boxes.push({ x1, y1, x2, y2 });
      }
    };

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i] as unknown[];
      if (fn === OPS.save) {
        stack.push([...ctm] as Matrix6);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, args as number[]);
      } else if (fn === OPS.constructPath && Array.isArray(args)) {
        const minMax = args[2] as ArrayLike<number> | undefined;
        if (minMax && typeof minMax.length === 'number' && minMax.length >= 4) {
          pushTransformedRect(minMax[0], minMax[1], minMax[2], minMax[3]);
        }
      } else if (OPS.rectangle !== undefined && fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        const [rx, ry, rw, rh] = args as number[];
        pushTransformedRect(rx, ry, rx + rw, ry + rh);
      }
    }

    // Collect text from extra pages (pages 2+) for multi-page training detail if any
    const extraPagesLimit = Math.min(doc.numPages, 1 + (options?.maxExtraPages ?? 6));
    const extraChunks: string[] = [];
    for (let p = 2; p <= extraPagesLimit; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const strs = tc.items
        .map((r) => (typeof (r as RawPdfTextItem).str === 'string' ? (r as RawPdfTextItem).str!.trim() : ''))
        .filter(Boolean);
      if (strs.length > 0) {
        extraChunks.push(strs.join(' '));
      }
    }

    const extracted = extractPdfScheduleFromPageGeometry({
      textItems,
      boxes,
      extraPagesText: extraChunks.join('\n'),
    });

    return {
      ...extracted,
      numPages: doc.numPages,
    };
  } finally {
    if (doc) {
      await doc.cleanup().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }
}

export async function extractScheduleGridFromPdfFile(
  file: File | Blob
): Promise<ExtractedPdfScheduleGrid & { numPages: number }> {
  const buf = await file.arrayBuffer();
  return extractScheduleGridFromPdfBytes(new Uint8Array(buf));
}
