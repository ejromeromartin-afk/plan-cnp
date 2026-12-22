import { PDFDocument } from 'pdf-lib';

export const MAX_CUSTOM_COVER_PDF_BYTES = 12 * 1024 * 1024; // 12 MB local IndexedDB limit

export interface CustomCoverStampConfig {
  /** Vertical center position from the top of the A4 page (8–92%) */
  yPercent: number;
  /** Font size in PDF points on A4 (10–42 pt) */
  fontSize: number;
  /**
   * Optional custom prefix for the stamped simulacro name (e.g. "Simulacro Oficial #").
   * When blank, uses the correlative examCode (e.g. "Edupol sim-1").
   */
  titlePrefix?: string;
}

export interface StoredCustomCoverPdf {
  fileName: string;
  bytes: Uint8Array;
  sizeBytes: number;
  pageWidth: number;
  pageHeight: number;
  uploadedAt: string;
  stamp: CustomCoverStampConfig;
}

export const DEFAULT_CUSTOM_COVER_STAMP: CustomCoverStampConfig = {
  yPercent: 52,
  fontSize: 22,
  titlePrefix: '',
};

export interface CoverEmbedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

export interface CustomCoverPdfValidationResult {
  ok: boolean;
  pageCount: number;
  pageWidth: number;
  pageHeight: number;
  error?: string;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeCustomCoverStamp(
  raw?: Partial<CustomCoverStampConfig> | null
): CustomCoverStampConfig {
  return {
    yPercent: Math.round(clamp(Number(raw?.yPercent ?? DEFAULT_CUSTOM_COVER_STAMP.yPercent), 8, 92)),
    fontSize: Math.round(clamp(Number(raw?.fontSize ?? DEFAULT_CUSTOM_COVER_STAMP.fontSize), 10, 42)),
    titlePrefix: typeof raw?.titlePrefix === 'string' ? raw.titlePrefix.slice(0, 60) : '',
  };
}

/**
 * Resolves the exact text to stamp onto the user's uploaded PDF cover.
 * Uses only the simulacro name—no extra model boxes, dates, or boilerplate.
 */
export function resolveCustomCoverTitle(
  examCode: string,
  simNumber?: number,
  titlePrefix?: string
): string {
  const cleanPrefix = (titlePrefix || '').trim();
  const parsedFromCode = Number(examCode.match(/(\d+)\s*$/)?.[1] || NaN);
  const resolvedNum =
    typeof simNumber === 'number' && Number.isFinite(simNumber) && simNumber > 0
      ? Math.floor(simNumber)
      : Number.isFinite(parsedFromCode) && parsedFromCode > 0
      ? Math.floor(parsedFromCode)
      : null;

  if (cleanPrefix) {
    if (resolvedNum !== null) {
      if (/[#-]$/.test(cleanPrefix)) {
        return `${cleanPrefix}${resolvedNum}`;
      }
      return `${cleanPrefix} ${resolvedNum}`;
    }
    return cleanPrefix;
  }
  const fallback = (examCode || '').trim();
  if (fallback) return fallback;
  if (resolvedNum !== null) {
    return `Simulacro #${resolvedNum}`;
  }
  return 'Simulacro';
}

/**
 * Computes an aspect-ratio-preserving centered rectangle to embed Page 1
 * of any uploaded PDF onto an A4 sheet without cropping or distortion.
 */
export function computeCoverEmbedRect(
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number
): CoverEmbedRect {
  const safeSrcW = Number.isFinite(srcWidth) && srcWidth > 0 ? srcWidth : targetWidth;
  const safeSrcH = Number.isFinite(srcHeight) && srcHeight > 0 ? srcHeight : targetHeight;
  const scale = Math.min(targetWidth / safeSrcW, targetHeight / safeSrcH);
  const width = safeSrcW * scale;
  const height = safeSrcH * scale;
  const x = (targetWidth - width) / 2;
  const y = (targetHeight - height) / 2;
  return { x, y, width, height, scale };
}

/**
 * Converts a top-down percentage (matching CSS `top: ${yPercent}%` centered)
 * into a PDF bottom-up baseline Y coordinate so live HTML preview and exported PDF align.
 */
export function computeCoverTitleBaselineY(
  yPercent: number,
  fontSize: number,
  pageHeight: number
): number {
  const safeYPercent = clamp(yPercent, 8, 92);
  const safeFont = clamp(fontSize, 10, 42);
  const centerFromBottom = pageHeight * (1 - safeYPercent / 100);
  // Times/Helvetica bold cap height is ~0.68–0.70 of font size -> shift down half cap height
  const rawBaseline = centerFromBottom - safeFont * 0.34;
  return clamp(rawBaseline, safeFont * 0.5, pageHeight - safeFont);
}

export function formatBytesCompact(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '0 KB';
  if (sizeBytes >= 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const scanLen = Math.min(bytes.byteLength, 1024);
  for (let i = 0; i <= scanLen - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that raw bytes represent a readable, non-encrypted PDF with at least 1 page.
 */
export async function validateCustomCoverPdfBytes(
  bytes: Uint8Array
): Promise<CustomCoverPdfValidationResult> {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, pageCount: 0, pageWidth: 0, pageHeight: 0, error: 'El archivo PDF está vacío.' };
  }
  if (bytes.byteLength > MAX_CUSTOM_COVER_PDF_BYTES) {
    return {
      ok: false,
      pageCount: 0,
      pageWidth: 0,
      pageHeight: 0,
      error: `El archivo supera el límite máximo de ${Math.round(MAX_CUSTOM_COVER_PDF_BYTES / (1024 * 1024))} MB.`,
    };
  }
  if (!hasPdfMagicHeader(bytes)) {
    return {
      ok: false,
      pageCount: 0,
      pageWidth: 0,
      pageHeight: 0,
      error: 'El archivo seleccionado no es un PDF válido.',
    };
  }

  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const pageCount = doc.getPageCount();
    if (pageCount < 1) {
      return {
        ok: false,
        pageCount: 0,
        pageWidth: 0,
        pageHeight: 0,
        error: 'El PDF no contiene ninguna página.',
      };
    }
    const { width, height } = doc.getPage(0).getSize();
    return {
      ok: true,
      pageCount,
      pageWidth: width,
      pageHeight: height,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isEncrypted = /encrypt/i.test(msg);
    return {
      ok: false,
      pageCount: 0,
      pageWidth: 0,
      pageHeight: 0,
      error: isEncrypted
        ? 'Este PDF está protegido con contraseña. Guarda una copia sin contraseña y vuelve a subirlo.'
        : 'No se pudo leer el archivo PDF. Prueba a exportarlo de nuevo como PDF estándar.',
    };
  }
}
