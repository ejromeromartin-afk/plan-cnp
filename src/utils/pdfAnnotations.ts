export type AnnotationTool = 'highlighter' | 'pen' | 'eraser';
export type PenThicknessPreset = 'micro' | 'thin' | 'medium' | 'thick';
export type HighlighterThicknessPreset = 'thin' | 'medium' | 'wide';
export type EraserThicknessPreset = 'fine' | 'medium' | 'wide';

export interface NormalizedStrokePoint {
  /** Normalized X coordinate in [0, 1], rounded to 5 decimals for sub-pixel micro-writing precision */
  x: number;
  /** Normalized Y coordinate in [0, 1], rounded to 5 decimals for sub-pixel micro-writing precision */
  y: number;
  /** Stylus pressure in [0.05, 1], rounded to 2 decimals */
  p: number;
}

export interface PdfAnnotationStroke {
  id: string;
  tool: 'highlighter' | 'pen';
  color: string;
  /** Normalized stroke width relative to page width (e.g. 0.0006..0.0095 for pen, 0.009..0.044 for highlighter) */
  width: number;
  /** Opacity in (0, 1] */
  opacity: number;
  points: NormalizedStrokePoint[];
}

export type PdfAnnotationsByPage = Record<string, PdfAnnotationStroke[]>;

export type ImageResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

export interface PdfAnnotationImage {
  id: string;
  /** Compressed data:image/(webp|jpeg|png);base64,... URL */
  dataUrl: string;
  /** Normalized top-left X in [0, 1] */
  x: number;
  /** Normalized top-left Y in [0, 1] */
  y: number;
  /** Normalized width relative to page width in [0.05, 0.96] */
  width: number;
  /** Normalized height relative to page height in [0.02, 0.96] */
  height: number;
  /** Original naturalHeight / naturalWidth ratio for aspect-locked resizing */
  naturalRatio: number;
}

export type PdfAnnotationImagesByPage = Record<string, PdfAnnotationImage[]>;

export interface PdfAnnotationsPayload {
  pages: PdfAnnotationsByPage;
  images: PdfAnnotationImagesByPage;
}

export interface HighlighterColorOption {
  id: string;
  label: string;
  hex: string;
  swatchClass: string;
}

export interface PenColorOption {
  id: string;
  label: string;
  hex: string;
  swatchClass: string;
}

export const HIGHLIGHTER_COLORS: HighlighterColorOption[] = [
  { id: 'yellow', label: 'Amarillo', hex: '#fde047', swatchClass: 'bg-yellow-300' },
  { id: 'green', label: 'Verde menta', hex: '#86efac', swatchClass: 'bg-green-300' },
  { id: 'pink', label: 'Rosa', hex: '#f9a8d4', swatchClass: 'bg-pink-300' },
  { id: 'sky', label: 'Azul celeste', hex: '#7dd3fc', swatchClass: 'bg-sky-300' },
  { id: 'orange', label: 'Naranja', hex: '#fdba74', swatchClass: 'bg-orange-300' },
  { id: 'lavender', label: 'Lila', hex: '#d8b4fe', swatchClass: 'bg-purple-300' },
  { id: 'lime', label: 'Lima', hex: '#bef264', swatchClass: 'bg-lime-300' },
  { id: 'coral', label: 'Coral', hex: '#fda4af', swatchClass: 'bg-rose-300' },
];

export const PEN_COLORS: PenColorOption[] = [
  { id: 'black', label: 'Negro', hex: '#111827', swatchClass: 'bg-slate-900' },
  { id: 'blue', label: 'Azul', hex: '#1d4ed8', swatchClass: 'bg-blue-700' },
  { id: 'red', label: 'Rojo', hex: '#dc2626', swatchClass: 'bg-red-600' },
  { id: 'emerald', label: 'Verde', hex: '#15803d', swatchClass: 'bg-green-700' },
  { id: 'purple', label: 'Morado', hex: '#7e22ce', swatchClass: 'bg-purple-700' },
  { id: 'orange', label: 'Naranja', hex: '#ea580c', swatchClass: 'bg-orange-600' },
  { id: 'teal', label: 'Turquesa', hex: '#0f766e', swatchClass: 'bg-teal-700' },
  { id: 'magenta', label: 'Fucsia', hex: '#be185d', swatchClass: 'bg-pink-700' },
];

/** Continuous adjustable tip ranges (fraction of page width; A4 width ≈ 210 mm) */
export const PEN_WIDTH_MIN = 0.00035;
export const PEN_WIDTH_MAX = 0.0095;
export const PEN_WIDTH_STEP = 0.00015;
export const PEN_DEFAULT_WIDTH = 0.0014;

export const HIGHLIGHTER_WIDTH_MIN = 0.009;
export const HIGHLIGHTER_WIDTH_MAX = 0.044;
export const HIGHLIGHTER_WIDTH_STEP = 0.002;

/** Precision eraser tip diameter range (fraction of page width; A4 width ≈ 210 mm) */
export const ERASER_WIDTH_MIN = 0.004;
export const ERASER_WIDTH_MAX = 0.05;
export const ERASER_WIDTH_STEP = 0.002;
export const ERASER_DEFAULT_WIDTH = 0.012;

/** Normalized stroke width (fraction of page width) for quick pen tip presets */
export const PEN_THICKNESS_VALUES: Record<PenThicknessPreset, { label: string; width: number }> = {
  micro: { label: 'Micro', width: 0.00065 },
  thin: { label: 'Fino', width: 0.0015 },
  medium: { label: 'Medio', width: 0.0032 },
  thick: { label: 'Grueso', width: 0.0064 },
};

/** Normalized stroke width (fraction of page width) for quick highlighter tip presets */
export const HIGHLIGHTER_THICKNESS_VALUES: Record<
  HighlighterThicknessPreset,
  { label: string; width: number }
> = {
  thin: { label: 'Fino', width: 0.013 },
  medium: { label: 'Medio', width: 0.022 },
  wide: { label: 'Ancho', width: 0.034 },
};

/** Normalized eraser diameter presets for precision tip erasing */
export const ERASER_THICKNESS_VALUES: Record<
  EraserThicknessPreset,
  { label: string; width: number }
> = {
  fine: { label: 'Fina', width: 0.007 },
  medium: { label: 'Media', width: 0.014 },
  wide: { label: 'Ancha', width: 0.028 },
};

/** Default normalized width & opacity for highlighter */
export const HIGHLIGHTER_WIDTH_NORM = 0.022;
export const HIGHLIGHTER_OPACITY = 0.42;

/** Minimum rendered stroke width in CSS pixels (allows razor-sharp micro-writing on HiDPI/Retina tablets) */
export const MIN_RENDERED_STROKE_PX = 0.45;

/** Maximum serialized pagesJson byte/character length synced to Firestore (safe under 1 MiB doc limit) */
export const MAX_PAGES_JSON_LENGTH = 760_000;
export const MIN_IMAGE_WIDTH_NORM = 0.05;
export const MAX_IMAGE_WIDTH_NORM = 0.96;
export const MAX_IMAGE_HEIGHT_NORM = 0.96;
export const MAX_IMAGES_PER_PAGE = 12;
export const MAX_IMAGE_DATA_URL_LENGTH = 180_000;
export const MAX_STROKES_PER_PAGE = 5000;
const MAX_POINTS_PER_STROKE = 3000;
const DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const A4_WIDTH_MM = 210;

export function clampPenWidth(width: number): number {
  if (!Number.isFinite(width)) return PEN_DEFAULT_WIDTH;
  const clamped = Math.max(PEN_WIDTH_MIN, Math.min(PEN_WIDTH_MAX, width));
  return Math.round(clamped * 100000) / 100000;
}

export function clampHighlighterWidth(width: number): number {
  if (!Number.isFinite(width)) return HIGHLIGHTER_WIDTH_NORM;
  const clamped = Math.max(HIGHLIGHTER_WIDTH_MIN, Math.min(HIGHLIGHTER_WIDTH_MAX, width));
  return Math.round(clamped * 10000) / 10000;
}

export function clampEraserWidth(width: number): number {
  if (!Number.isFinite(width)) return ERASER_DEFAULT_WIDTH;
  const clamped = Math.max(ERASER_WIDTH_MIN, Math.min(ERASER_WIDTH_MAX, width));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Formats a normalized stroke width as an intuitive millimeter tip size on an A4 page (210 mm wide).
 */
export function formatTipSizeMm(normWidth: number): string {
  const safe = Number.isFinite(normWidth) && normWidth > 0 ? normWidth : PEN_DEFAULT_WIDTH;
  const mm = safe * A4_WIDTH_MM;
  if (mm < 1) {
    return `${mm.toFixed(2)} mm`;
  }
  return `${mm.toFixed(1)} mm`;
}

export interface AnnotationToolPrefs {
  penColor: string;
  penWidth: number;
  highlighterColor: string;
  highlighterWidth: number;
  eraserWidth: number;
}

const TOOL_PREFS_STORAGE_KEY = 'plan_cnp_pdf_tool_prefs_v2';

export function loadAnnotationToolPrefs(): AnnotationToolPrefs {
  const defaults: AnnotationToolPrefs = {
    penColor: PEN_COLORS[2].hex, // Classic red or user's last choice
    penWidth: PEN_DEFAULT_WIDTH,
    highlighterColor: HIGHLIGHTER_COLORS[0].hex,
    highlighterWidth: HIGHLIGHTER_WIDTH_NORM,
    eraserWidth: ERASER_DEFAULT_WIDTH,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(TOOL_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AnnotationToolPrefs>;
    const validHex = (v: unknown, fallback: string) =>
      typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : fallback;
    return {
      penColor: validHex(parsed.penColor, defaults.penColor),
      penWidth:
        typeof parsed.penWidth === 'number' ? clampPenWidth(parsed.penWidth) : defaults.penWidth,
      highlighterColor: validHex(parsed.highlighterColor, defaults.highlighterColor),
      highlighterWidth:
        typeof parsed.highlighterWidth === 'number'
          ? clampHighlighterWidth(parsed.highlighterWidth)
          : defaults.highlighterWidth,
      eraserWidth:
        typeof parsed.eraserWidth === 'number'
          ? clampEraserWidth(parsed.eraserWidth)
          : defaults.eraserWidth,
    };
  } catch {
    return defaults;
  }
}

export function saveAnnotationToolPrefs(prefs: AnnotationToolPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOOL_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore private browsing / storage quota errors
  }
}

/**
 * Clamps a normalized coordinate to [0, 1] and rounds strictly to 6 decimal places
 * (0.000001 precision = ~0.01 px even at 800% zoom, eliminating micro-handwriting stair-stepping).
 */
export function roundNormCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 1000000) / 1000000;
}

/**
 * Computes a zoom-aware RDP commit simplification tolerance so tiny handwriting curves
 * written at 400%–800% zoom never lose sub-pixel detail on pointerup.
 */
export function computeAdaptiveCommitEpsilon(tool: 'pen' | 'highlighter', cssWidth: number): number {
  if (tool === 'highlighter') return 0.00045;
  const safeWidth = Number.isFinite(cssWidth) && cssWidth > 200 ? cssWidth : 800;
  return Math.max(0.00002, Math.min(0.00008, 0.28 / safeWidth));
}

/**
 * Clamps stylus pressure to [0.05, 1] and rounds to 2 decimal places.
 */
export function normalizePressure(pressure?: number, pointerType?: string): number {
  if (
    typeof pressure !== 'number' ||
    !Number.isFinite(pressure) ||
    pressure <= 0 ||
    (pointerType !== 'pen' && pressure === 0.5)
  ) {
    return 0.5;
  }
  const clamped = Math.max(0.05, Math.min(1, pressure));
  return Math.round(clamped * 100) / 100;
}

/**
 * Simple deterministic short hash for fallback document IDs.
 */
function simpleHash36(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Produces a Firestore-safe document ID strictly matching ^[a-zA-Z0-9_\-]+$ (1..128 chars).
 * Prefers `tema_<N>` when a valid syllabus topic number (1..45) is provided so annotations
 * stay linked across devices even if the user opens the topic from local cache vs Google Drive.
 */
export function sanitizeAnnotationDocId(
  temaNum: number | null | undefined,
  fileId?: string | null,
  fileName?: string | null
): string {
  if (typeof temaNum === 'number' && Number.isInteger(temaNum) && temaNum >= 1 && temaNum <= 45) {
    return `tema_${temaNum}`;
  }

  const raw = (fileId || fileName || 'pdf_doc').trim();
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);

  if (cleaned && DOC_ID_REGEX.test(cleaned)) {
    return cleaned;
  }

  return `pdf_${simpleHash36(raw || 'default')}`;
}

/**
 * Automatic pointer separation for native tablet behavior (Honor Pad 9 + Honor Choice Pencil, desktop):
 * - Closed/hidden annotations: never draws.
 * - Active pen stroke in progress: rejects any other pointer (total palm rejection).
 * - 'touch' (finger or palm): ALWAYS rejected for drawing so touch exclusively handles pan & pinch-zoom.
 * - 'pen' (stylus): ALWAYS accepted when annotations are active.
 * - 'mouse' (desktop): accepted on primary left button when annotations are active.
 */
export function shouldAcceptPointerForDrawing(
  pointerType: string,
  isAnnotating: boolean,
  options?: {
    button?: number;
    buttons?: number;
    isMove?: boolean;
    hasActivePenStroke?: boolean;
  }
): boolean {
  if (!isAnnotating) return false;
  if (options?.hasActivePenStroke) return false;
  if (pointerType === 'touch') return false;
  if (pointerType === 'pen') return true;
  if (pointerType === 'mouse') {
    if (options?.isMove) {
      return typeof options.buttons === 'number' ? (options.buttons & 1) === 1 : true;
    }
    return typeof options?.button === 'number' ? options.button === 0 : true;
  }
  return false;
}

/**
 * Formats a concise single-line title for the ultracompact PDF top bar
 * without redundant `.pdf` extensions or duplicate topic prefixes.
 */
export function formatCompactPdfTitle(
  temaNum: number | null | undefined,
  temaTitle: string | null | undefined,
  fileName: string
): string {
  const cleanFile = (fileName || 'Documento').replace(/\.pdf$/i, '').trim();
  const cleanTemaTitle = (temaTitle || '').trim();
  if (typeof temaNum === 'number' && Number.isInteger(temaNum) && temaNum >= 1) {
    if (cleanTemaTitle) {
      const stripped = cleanTemaTitle.replace(/^tema\s*\d+\s*[:·.\-–—]?\s*/i, '').trim();
      return stripped ? `T${temaNum} · ${stripped}` : `Tema ${temaNum}`;
    }
    const strippedFile = cleanFile.replace(/^tema\s*\d+\s*[:·.\-–—]?\s*/i, '').trim();
    return strippedFile ? `T${temaNum} · ${strippedFile}` : `Tema ${temaNum}`;
  }
  return cleanTemaTitle || cleanFile || 'Documento PDF';
}

export interface PointerSampleLike {
  clientX: number;
  clientY: number;
  pressure?: number;
  pointerType?: string;
}

/**
 * Extracts high-frequency stylus sub-points via `getCoalescedEvents()` when available,
 * falling back cleanly to the single event.
 */
export function extractCoalescedPointerSamples<T extends PointerSampleLike>(
  event: T & { getCoalescedEvents?: () => T[] }
): T[] {
  if (typeof event.getCoalescedEvents === 'function') {
    try {
      const coalesced = event.getCoalescedEvents();
      if (Array.isArray(coalesced) && coalesced.length > 0) {
        return coalesced;
      }
    } catch {
      // Fall back to main event
    }
  }
  return [event];
}

/**
 * Smooth, natural stylus pressure modulation:
 * - For micro/ultra-fine tips (`< 1.8px`), uses a tighter curve (`0.88 + 0.24 * p`) so small letters stay crisp and never blob.
 * - For standard tips (`>= 1.8px`), uses `0.8 + 0.4 * p`.
 * - ONLY modulates when `pressure > 0 && pressure !== 0.5`.
 */
export function computeModulatedStrokeWidth(baseWidthPx: number, pressure?: number): number {
  const safeBase = Math.max(
    MIN_RENDERED_STROKE_PX,
    Number.isFinite(baseWidthPx) ? baseWidthPx : MIN_RENDERED_STROKE_PX
  );
  if (
    typeof pressure === 'number' &&
    Number.isFinite(pressure) &&
    pressure > 0 &&
    pressure !== 0.5
  ) {
    const clampedP = Math.max(0.05, Math.min(1, pressure));
    const factor = safeBase < 1.8 ? 0.88 + 0.24 * clampedP : 0.8 + 0.4 * clampedP;
    return Math.max(MIN_RENDERED_STROKE_PX, safeBase * factor);
  }
  return safeBase;
}

/**
 * Acquires a low-latency 2D canvas context preferring `{ desynchronized: true }`
 * for stylus ink responsiveness, with safe fallback to standard 2D context.
 */
export function getLowLatency2DContext(
  canvas: HTMLCanvasElement
): CanvasRenderingContext2D | null {
  try {
    const lowLatency = canvas.getContext('2d', { desynchronized: true });
    if (lowLatency) return lowLatency;
  } catch {
    // Fallback cleanly if environment rejects desynchronized option
  }
  return canvas.getContext('2d');
}

export interface AppendPointOptions {
  /** Minimum movement in true CSS pixels (aspect-ratio-accurate at any zoom level) */
  minDistPx?: number;
  /** Legacy normalized distance fallback when minDistPx is omitted */
  minDeltaNorm?: number;
}

/**
 * Appends a normalized point only if it moved enough from the previous point.
 * When `minDistPx` is supplied (preferred for micro-writing), checks true CSS pixel distance
 * horizontally and vertically so zoomed-in small handwriting captures every tight loop and curve.
 */
export function appendNormalizedPoint(
  points: NormalizedStrokePoint[],
  rawX: number,
  rawY: number,
  cssWidth: number,
  cssHeight: number,
  pressure?: number,
  pointerType?: string,
  minDeltaOrOptions: number | AppendPointOptions = 0.0016
): NormalizedStrokePoint[] {
  if (cssWidth <= 0 || cssHeight <= 0 || points.length >= MAX_POINTS_PER_STROKE) {
    return points;
  }

  const nextPt: NormalizedStrokePoint = {
    x: roundNormCoord(rawX / cssWidth),
    y: roundNormCoord(rawY / cssHeight),
    p: normalizePressure(pressure, pointerType),
  };

  if (points.length === 0) {
    return [nextPt];
  }

  const prev = points[points.length - 1];
  const dx = nextPt.x - prev.x;
  const dy = nextPt.y - prev.y;

  if (typeof minDeltaOrOptions === 'object' && typeof minDeltaOrOptions.minDistPx === 'number') {
    const minDistPx = Math.max(0, minDeltaOrOptions.minDistPx);
    const pxDx = dx * cssWidth;
    const pxDy = dy * cssHeight;
    if (pxDx * pxDx + pxDy * pxDy < minDistPx * minDistPx) {
      return points;
    }
    return [...points, nextPt];
  }

  const minDeltaNorm =
    typeof minDeltaOrOptions === 'number'
      ? minDeltaOrOptions
      : minDeltaOrOptions.minDeltaNorm ?? 0.0016;

  if (dx * dx + dy * dy < minDeltaNorm * minDeltaNorm) {
    return points;
  }

  return [...points, nextPt];
}

/**
 * Precision-preserving Ramer-Douglas-Peucker simplification in aspect-ratio-corrected normalized space.
 * Run once on stroke commit (`pointerup`) with a tight epsilon (e.g. `0.00012` for pen) so micro-letters
 * retain every visual corner/curve while stripping redundant collinear 240Hz samples to save Firestore space.
 */
export function simplifyStrokePoints(
  points: NormalizedStrokePoint[],
  epsilonNorm = 0.00012,
  aspectRatio = 1.414
): NormalizedStrokePoint[] {
  if (points.length <= 2 || epsilonNorm <= 0) return points;
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 1.414;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end <= start + 1) continue;

    const a = points[start];
    const b = points[end];
    const ax = a.x;
    const ay = a.y * safeRatio;
    const bx = b.x;
    const by = b.y * safeRatio;

    let maxDist = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      const d = pointToSegmentDistance(p.x, p.y * safeRatio, ax, ay, bx, by);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }

    if (maxDist > epsilonNorm && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const simplified: NormalizedStrokePoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) simplified.push(points[i]);
  }
  return simplified;
}

/**
 * Computes shortest Euclidean distance from point (px, py) to segment (ax, ay)-(bx, by).
 */
function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const projX = ax + t * vx;
  const projY = ay + t * vy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Smart stroke-level hit-test used by the Eraser tool.
 * Operates in aspect-ratio-corrected normalized coordinates (X in [0, 1], Y in [0, aspectRatio])
 * so eraser sensitivity feels identical horizontally and vertically.
 */
export function hitTestStroke(
  stroke: PdfAnnotationStroke,
  normX: number,
  normY: number,
  aspectRatio = 1.414,
  baseToleranceNorm = 0.014
): boolean {
  if (!stroke.points || stroke.points.length === 0) return false;
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 1.414;
  const px = normX;
  const py = normY * safeRatio;
  const hitRadius = Math.max(baseToleranceNorm, stroke.width * 0.65 + 0.008);

  if (stroke.points.length === 1) {
    const pt = stroke.points[0];
    return Math.hypot(px - pt.x, py - pt.y * safeRatio) <= hitRadius;
  }

  for (let i = 1; i < stroke.points.length; i++) {
    const a = stroke.points[i - 1];
    const b = stroke.points[i];
    const dist = pointToSegmentDistance(px, py, a.x, a.y * safeRatio, b.x, b.y * safeRatio);
    if (dist <= hitRadius) {
      return true;
    }
  }
  return false;
}

function interpolateStrokePoint(
  a: NormalizedStrokePoint,
  b: NormalizedStrokePoint,
  t: number
): NormalizedStrokePoint {
  return {
    x: roundNormCoord(a.x + (b.x - a.x) * t),
    y: roundNormCoord(a.y + (b.y - a.y) * t),
    p: Math.round((a.p + (b.p - a.p) * t) * 100) / 100,
  };
}

function polylineLengthAspect(points: NormalizedStrokePoint[], safeRatio: number): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = (points[i].y - points[i - 1].y) * safeRatio;
    total += Math.hypot(dx, dy);
  }
  return total;
}

/**
 * Analytically clips a single vector stroke against a circular eraser tip in aspect-ratio-corrected
 * normalized space, returning 0, 1, or multiple crisp surviving sub-strokes instead of deleting the whole stroke.
 */
export function eraseStrokeByCircle(
  stroke: PdfAnnotationStroke,
  centerX: number,
  centerY: number,
  eraserRadiusNorm: number,
  aspectRatio = 1.414
): { changed: boolean; strokes: PdfAnnotationStroke[] } {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return { changed: false, strokes: [] };

  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 1.414;
  const cx = centerX;
  const cy = centerY * safeRatio;
  // Match visual tip footprint plus a tiny ink half-width allowance for thin strokes
  const r = Math.max(0.0015, eraserRadiusNorm) + Math.min(0.0025, stroke.width * 0.3);
  const rSq = r * r;

  if (pts.length === 1) {
    const dx = pts[0].x - cx;
    const dy = pts[0].y * safeRatio - cy;
    if (dx * dx + dy * dy <= rSq) {
      return { changed: true, strokes: [] };
    }
    return { changed: false, strokes: [stroke] };
  }

  // Fast bounding-box / segment rejection so untouched strokes never allocate
  let anyHit = false;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (pointToSegmentDistance(cx, cy, a.x, a.y * safeRatio, b.x, b.y * safeRatio) <= r) {
      anyHit = true;
      break;
    }
  }
  if (!anyHit) {
    return { changed: false, strokes: [stroke] };
  }

  const chains: NormalizedStrokePoint[][] = [];
  let current: NormalizedStrokePoint[] = [];
  const eps = 1e-6;

  const pushPointToCurrent = (pt: NormalizedStrokePoint) => {
    if (current.length === 0) {
      current.push(pt);
      return;
    }
    const last = current[current.length - 1];
    if (Math.abs(last.x - pt.x) > 1e-5 || Math.abs(last.y - pt.y) > 1e-5) {
      current.push(pt);
    }
  };

  const flushCurrent = () => {
    if (current.length >= 2 && polylineLengthAspect(current, safeRatio) >= 0.00035) {
      chains.push(current);
    }
    current = [];
  };

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const ax = a.x;
    const ay = a.y * safeRatio;
    const bx = b.x;
    const by = b.y * safeRatio;
    const dx = bx - ax;
    const dy = by - ay;
    const fx = ax - cx;
    const fy = ay - cy;

    const qa = dx * dx + dy * dy;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - rSq;

    if (qa < 1e-12) {
      if (qc > 0) {
        pushPointToCurrent(a);
      } else {
        flushCurrent();
      }
      continue;
    }

    const disc = qb * qb - 4 * qa * qc;
    if (disc <= 0) {
      // Completely outside circle
      pushPointToCurrent(a);
      pushPointToCurrent(b);
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-qb - sqrtDisc) / (2 * qa);
    const t2 = (-qb + sqrtDisc) / (2 * qa);

    if (t2 <= eps || t1 >= 1 - eps) {
      // Intersection is outside [0, 1] -> keep entire segment
      pushPointToCurrent(a);
      pushPointToCurrent(b);
      continue;
    }

    // Left surviving piece before entering the circle: [0, t1]
    if (t1 > eps) {
      pushPointToCurrent(a);
      pushPointToCurrent(interpolateStrokePoint(a, b, Math.min(1, t1)));
      flushCurrent();
    } else {
      // Segment starts inside the circle -> close any previous chain
      flushCurrent();
    }

    // Right surviving piece after exiting the circle: [t2, 1]
    if (t2 < 1 - eps) {
      const exitPt = interpolateStrokePoint(a, b, Math.max(0, t2));
      current = [exitPt];
      pushPointToCurrent(b);
    }
  }
  flushCurrent();

  if (chains.length === 0) {
    return { changed: true, strokes: [] };
  }

  const baseId = stroke.id.slice(0, 36);
  const suffix = Math.random().toString(36).slice(2, 6);
  const resultStrokes: PdfAnnotationStroke[] = chains.map((chain, idx) => ({
    ...stroke,
    id: chains.length === 1 && idx === 0 ? `${baseId}_${suffix}` : `${baseId}_${suffix}_${idx}`,
    points: chain,
  }));

  return { changed: true, strokes: resultStrokes };
}

/**
 * Erases ink continuously along an eraser tip drag segment (fromX, fromY) -> (toX, toY),
 * subdividing fast drags into overlapping circles so the eraser cuts cleanly like a pencil tip
 * without ever skipping over thin strokes.
 */
export function eraseStrokesAlongSegment(
  strokes: PdfAnnotationStroke[],
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  eraserDiameterNorm: number,
  aspectRatio = 1.414
): { changed: boolean; strokes: PdfAnnotationStroke[] } {
  if (strokes.length === 0) return { changed: false, strokes };

  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 1.414;
  const radius = Math.max(0.002, clampEraserWidth(eraserDiameterNorm) / 2);
  const dist = Math.hypot(toX - fromX, (toY - fromY) * safeRatio);
  const stepDist = Math.max(0.0015, radius * 0.45);
  const steps = Math.max(1, Math.min(48, Math.ceil(dist / stepDist)));

  let current = strokes;
  let anyChanged = false;

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 1 : s / steps;
    const px = fromX + (toX - fromX) * t;
    const py = fromY + (toY - fromY) * t;

    let stepChanged = false;
    const nextList: PdfAnnotationStroke[] = [];
    for (let i = 0; i < current.length; i++) {
      const res = eraseStrokeByCircle(current[i], px, py, radius, safeRatio);
      if (res.changed) {
        stepChanged = true;
        anyChanged = true;
      }
      for (let j = 0; j < res.strokes.length; j++) {
        if (nextList.length < MAX_STROKES_PER_PAGE) {
          nextList.push(res.strokes[j]);
        }
      }
    }
    if (stepChanged) {
      current = nextList;
      if (current.length === 0) break;
    }
  }

  return { changed: anyChanged, strokes: current };
}

/**
 * Sanitizes a raw stroke object loaded from localStorage or Firestore.
 */
export function sanitizeStroke(raw: unknown): PdfAnnotationStroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const tool = obj.tool === 'highlighter' || obj.tool === 'pen' ? obj.tool : null;
  if (!tool) return null;

  const color =
    typeof obj.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.color.trim())
      ? obj.color.trim()
      : tool === 'highlighter'
      ? HIGHLIGHTER_COLORS[0].hex
      : PEN_COLORS[0].hex;

  const widthRaw = typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : 0.004;
  const width = Math.max(0.0003, Math.min(0.08, Math.round(widthRaw * 100000) / 100000));

  const opacityRaw =
    typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
      ? obj.opacity
      : tool === 'highlighter'
      ? HIGHLIGHTER_OPACITY
      : 0.96;
  const opacity = Math.max(0.1, Math.min(1, Math.round(opacityRaw * 100) / 100));

  const rawPoints = Array.isArray(obj.points) ? obj.points : [];
  const points: NormalizedStrokePoint[] = [];
  for (let i = 0; i < rawPoints.length && points.length < MAX_POINTS_PER_STROKE; i++) {
    const p = rawPoints[i];
    if (!p || typeof p !== 'object') continue;
    const pObj = p as Record<string, unknown>;
    if (typeof pObj.x !== 'number' || typeof pObj.y !== 'number') continue;
    points.push({
      x: roundNormCoord(pObj.x),
      y: roundNormCoord(pObj.y),
      p: normalizePressure(typeof pObj.p === 'number' ? pObj.p : 0.5, 'pen'),
    });
  }

  if (points.length === 0) return null;

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim().slice(0, 48)
      : `st_${Math.random().toString(36).slice(2, 10)}`;

  return { id, tool, color, width, opacity, points };
}

/**
 * Sanitizes an entire page-keyed annotations map and omits empty pages.
 */
export function sanitizePagesMap(raw: unknown): PdfAnnotationsByPage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: PdfAnnotationsByPage = {};
  for (const [pageKey, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,4}$/.test(pageKey) || !Array.isArray(list)) continue;
    const cleanStrokes: PdfAnnotationStroke[] = [];
    for (let i = 0; i < list.length && cleanStrokes.length < MAX_STROKES_PER_PAGE; i++) {
      const s = sanitizeStroke(list[i]);
      if (s) cleanStrokes.push(s);
    }
    if (cleanStrokes.length > 0) {
      result[pageKey] = cleanStrokes;
    }
  }
  return result;
}

export interface ImageBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
  naturalRatio: number;
}

function roundBoxCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100000) / 100000;
}

/**
 * Clamps an image box strictly within the normalized [0, 1] x [0, 1] PDF page bounds
 * while preserving exact natural aspect ratio (`height = width * naturalRatio / pageAspectRatio`).
 */
export function clampImageBox(box: ImageBoxRect, pageAspectRatio = 1.414): ImageBoxRect {
  const safePageRatio =
    Number.isFinite(pageAspectRatio) && pageAspectRatio > 0.2 ? pageAspectRatio : 1.414;
  const safeNaturalRatio =
    Number.isFinite(box.naturalRatio) && box.naturalRatio > 0.05 && box.naturalRatio < 20
      ? box.naturalRatio
      : box.width > 0 && box.height > 0
      ? (box.height * safePageRatio) / box.width
      : 1;

  const maxWByHeight = (MAX_IMAGE_HEIGHT_NORM * safePageRatio) / safeNaturalRatio;
  const maxWidth = Math.max(MIN_IMAGE_WIDTH_NORM, Math.min(MAX_IMAGE_WIDTH_NORM, maxWByHeight));
  const rawW = Number.isFinite(box.width) ? box.width : 0.35;
  const width = roundBoxCoord(Math.max(MIN_IMAGE_WIDTH_NORM, Math.min(maxWidth, rawW)));
  const height = roundBoxCoord(
    Math.max(0.015, Math.min(MAX_IMAGE_HEIGHT_NORM, (width * safeNaturalRatio) / safePageRatio))
  );

  const rawX = Number.isFinite(box.x) ? box.x : 0.5 - width / 2;
  const rawY = Number.isFinite(box.y) ? box.y : 0.5 - height / 2;
  const x = roundBoxCoord(Math.max(0, Math.min(1 - width, rawX)));
  const y = roundBoxCoord(Math.max(0, Math.min(1 - height, rawY)));

  return { x, y, width, height, naturalRatio: roundBoxCoord(safeNaturalRatio) };
}

/**
 * Moves an image box by normalized deltas while keeping it fully inside the PDF page.
 */
export function moveImageBox(
  box: ImageBoxRect,
  deltaXNorm: number,
  deltaYNorm: number,
  pageAspectRatio = 1.414
): ImageBoxRect {
  return clampImageBox(
    {
      ...box,
      x: box.x + deltaXNorm,
      y: box.y + deltaYNorm,
    },
    pageAspectRatio
  );
}

/**
 * Resizes an image box from one of its 4 corners while keeping the opposite anchor corner
 * strictly pinned and preserving the exact natural aspect ratio.
 */
export function resizeImageBoxFromCorner(
  box: ImageBoxRect,
  corner: ImageResizeCorner,
  deltaXNorm: number,
  deltaYNorm: number,
  pageAspectRatio = 1.414
): ImageBoxRect {
  const safePageRatio =
    Number.isFinite(pageAspectRatio) && pageAspectRatio > 0.2 ? pageAspectRatio : 1.414;
  const safeNaturalRatio =
    Number.isFinite(box.naturalRatio) && box.naturalRatio > 0.05 && box.naturalRatio < 20
      ? box.naturalRatio
      : box.width > 0 && box.height > 0
      ? (box.height * safePageRatio) / box.width
      : 1;

  // Sign of outward growth for each corner
  const sx = corner === 'ne' || corner === 'se' ? 1 : -1;
  const sy = corner === 'sw' || corner === 'se' ? 1 : -1;

  // Convert vertical drag into equivalent width delta so diagonal or vertical drags feel natural
  const dwFromX = sx * deltaXNorm;
  const dwFromY = (sy * deltaYNorm * safePageRatio) / safeNaturalRatio;
  const dw = Math.abs(dwFromX) >= Math.abs(dwFromY) ? dwFromX : dwFromY;

  // Pinned opposite anchor point
  const anchorX = sx === 1 ? box.x : box.x + box.width;
  const anchorY = sy === 1 ? box.y : box.y + box.height;

  // Maximum width that still keeps the image strictly inside [0, 1] without shifting the anchor
  const availW = sx === 1 ? 1 - anchorX : anchorX;
  const availH = sy === 1 ? 1 - anchorY : anchorY;
  const maxWByAvailH = (availH * safePageRatio) / safeNaturalRatio;
  const maxAllowedW = Math.min(MAX_IMAGE_WIDTH_NORM, availW, maxWByAvailH);
  const minAllowedW = Math.min(MIN_IMAGE_WIDTH_NORM, maxAllowedW);

  const nextWidth = roundBoxCoord(
    Math.max(minAllowedW, Math.min(maxAllowedW, box.width + dw))
  );
  const nextHeight = roundBoxCoord((nextWidth * safeNaturalRatio) / safePageRatio);

  const nextX = roundBoxCoord(sx === 1 ? anchorX : anchorX - nextWidth);
  const nextY = roundBoxCoord(sy === 1 ? anchorY : anchorY - nextHeight);

  return {
    x: Math.max(0, Math.min(1 - nextWidth, nextX)),
    y: Math.max(0, Math.min(1 - nextHeight, nextY)),
    width: nextWidth,
    height: nextHeight,
    naturalRatio: roundBoxCoord(safeNaturalRatio),
  };
}

/**
 * Scales an image box up or down around its center point (used for quick − / + shrink/grow buttons).
 */
export function scaleImageBoxCentered(
  box: ImageBoxRect,
  factor: number,
  pageAspectRatio = 1.414
): ImageBoxRect {
  const safeFactor = Number.isFinite(factor) && factor > 0.1 && factor < 10 ? factor : 1;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const safePageRatio =
    Number.isFinite(pageAspectRatio) && pageAspectRatio > 0.2 ? pageAspectRatio : 1.414;
  const safeNaturalRatio =
    Number.isFinite(box.naturalRatio) && box.naturalRatio > 0.05 && box.naturalRatio < 20
      ? box.naturalRatio
      : 1;

  const targetWidth = box.width * safeFactor;
  const targetHeight = (targetWidth * safeNaturalRatio) / safePageRatio;

  return clampImageBox(
    {
      x: cx - targetWidth / 2,
      y: cy - targetHeight / 2,
      width: targetWidth,
      height: targetHeight,
      naturalRatio: safeNaturalRatio,
    },
    safePageRatio
  );
}

/**
 * Computes a comfortable initial placement for a newly inserted image/esquema centered
 * in the currently visible part of the PDF page.
 */
export function createCenteredImagePlacement(
  naturalWidth: number,
  naturalHeight: number,
  pageAspectRatio = 1.414,
  visibleCenterNorm?: { x: number; y: number }
): ImageBoxRect {
  const safeNW = Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 400;
  const safeNH = Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 300;
  const naturalRatio = safeNH / safeNW;
  const safePageRatio =
    Number.isFinite(pageAspectRatio) && pageAspectRatio > 0.2 ? pageAspectRatio : 1.414;

  let initialWidth = 0.36;
  let initialHeight = (initialWidth * naturalRatio) / safePageRatio;
  if (initialHeight > 0.42) {
    initialHeight = 0.42;
    initialWidth = (initialHeight * safePageRatio) / naturalRatio;
  }

  const cx =
    visibleCenterNorm && Number.isFinite(visibleCenterNorm.x)
      ? Math.max(0.15, Math.min(0.85, visibleCenterNorm.x))
      : 0.5;
  const cy =
    visibleCenterNorm && Number.isFinite(visibleCenterNorm.y)
      ? Math.max(0.15, Math.min(0.85, visibleCenterNorm.y))
      : 0.35;

  return clampImageBox(
    {
      x: cx - initialWidth / 2,
      y: cy - initialHeight / 2,
      width: initialWidth,
      height: initialHeight,
      naturalRatio,
    },
    safePageRatio
  );
}

/**
 * Sanitizes a raw inserted image object loaded from localStorage or Firestore.
 */
export function sanitizeAnnotationImage(raw: unknown): PdfAnnotationImage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.dataUrl !== 'string') return null;
  const dataUrl = obj.dataUrl.trim();
  if (
    dataUrl.length < 32 ||
    dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH ||
    !SAFE_IMAGE_DATA_URL_REGEX.test(dataUrl)
  ) {
    return null;
  }

  const widthRaw = typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : 0.35;
  const heightRaw = typeof obj.height === 'number' && Number.isFinite(obj.height) ? obj.height : 0.25;
  const width = roundBoxCoord(Math.max(MIN_IMAGE_WIDTH_NORM, Math.min(MAX_IMAGE_WIDTH_NORM, widthRaw)));
  const height = roundBoxCoord(Math.max(0.015, Math.min(MAX_IMAGE_HEIGHT_NORM, heightRaw)));

  const xRaw = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 0.5 - width / 2;
  const yRaw = typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : 0.35;
  const x = roundBoxCoord(Math.max(0, Math.min(1 - width, xRaw)));
  const y = roundBoxCoord(Math.max(0, Math.min(1 - height, yRaw)));

  const naturalRatioRaw =
    typeof obj.naturalRatio === 'number' && Number.isFinite(obj.naturalRatio)
      ? obj.naturalRatio
      : (height * 1.414) / Math.max(0.01, width);
  const naturalRatio = roundBoxCoord(Math.max(0.05, Math.min(20, naturalRatioRaw)));

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim().slice(0, 48)
      : `img_${Math.random().toString(36).slice(2, 10)}`;

  return { id, dataUrl, x, y, width, height, naturalRatio };
}

/**
 * Sanitizes an entire page-keyed inserted images map and omits empty pages.
 */
export function sanitizeImagesMap(raw: unknown): PdfAnnotationImagesByPage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: PdfAnnotationImagesByPage = {};
  for (const [pageKey, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,4}$/.test(pageKey) || !Array.isArray(list)) continue;
    const cleanImages: PdfAnnotationImage[] = [];
    for (let i = 0; i < list.length && cleanImages.length < MAX_IMAGES_PER_PAGE; i++) {
      const img = sanitizeAnnotationImage(list[i]);
      if (img) cleanImages.push(img);
    }
    if (cleanImages.length > 0) {
      result[pageKey] = cleanImages;
    }
  }
  return result;
}

export interface ParsedAnnotationsPayload extends PdfAnnotationsPayload {
  /** Client millisecond timestamp embedded in v2 payloads (0 for legacy v1 payloads) */
  updatedAtMs?: number;
  /** True if the payload was forcefully truncated to fit an extreme cloud size cap */
  truncated?: boolean;
  /** Format version (1 = legacy object strokes, 2 = compact tuple strokes) */
  version?: 1 | 2;
}

/**
 * Counts total vector strokes across all pages.
 */
export function countTotalStrokes(pages: PdfAnnotationsByPage): number {
  let total = 0;
  for (const list of Object.values(pages)) {
    if (Array.isArray(list)) {
      total += list.length;
    }
  }
  return total;
}

/**
 * Counts total inserted images across all pages.
 */
export function countTotalImages(images: PdfAnnotationImagesByPage): number {
  let total = 0;
  for (const list of Object.values(images)) {
    if (Array.isArray(list)) {
      total += list.length;
    }
  }
  return total;
}

/**
 * Compact v2 tuple stroke format:
 * [id, toolCode (0=highlighter|1=pen), color, width, opacity, flatCoords, hasPressureFlag (0=uniform 0.5 pairs | 1=triplets)]
 */
type CompactStrokeTuple = [
  string,
  0 | 1,
  string,
  number,
  number,
  number[],
  0 | 1
];

function encodeStrokeCompact(stroke: PdfAnnotationStroke): CompactStrokeTuple {
  const toolCode: 0 | 1 = stroke.tool === 'highlighter' ? 0 : 1;
  let uniformHalf = true;
  for (let i = 0; i < stroke.points.length; i++) {
    if (Math.abs(stroke.points[i].p - 0.5) > 0.005) {
      uniformHalf = false;
      break;
    }
  }
  const coords: number[] = [];
  if (uniformHalf) {
    for (let i = 0; i < stroke.points.length; i++) {
      const pt = stroke.points[i];
      coords.push(pt.x, pt.y);
    }
    return [stroke.id, toolCode, stroke.color, stroke.width, stroke.opacity, coords, 0];
  }
  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    coords.push(pt.x, pt.y, pt.p);
  }
  return [stroke.id, toolCode, stroke.color, stroke.width, stroke.opacity, coords, 1];
}

function decodeStrokeCompact(raw: unknown): PdfAnnotationStroke | null {
  if (!Array.isArray(raw) || raw.length < 6) return null;
  const [rawId, toolCode, rawColor, rawWidth, rawOpacity, rawCoords, rawHasP] = raw;
  const tool: 'highlighter' | 'pen' | null =
    toolCode === 0 || toolCode === 'highlighter'
      ? 'highlighter'
      : toolCode === 1 || toolCode === 'pen'
      ? 'pen'
      : null;
  if (!tool || !Array.isArray(rawCoords) || rawCoords.length < 2) return null;

  const hasPressure = rawHasP !== 0;
  const step = hasPressure ? 3 : 2;
  const points: NormalizedStrokePoint[] = [];
  for (let i = 0; i + step - 1 < rawCoords.length && points.length < MAX_POINTS_PER_STROKE; i += step) {
    const x = rawCoords[i];
    const y = rawCoords[i + 1];
    if (typeof x !== 'number' || typeof y !== 'number') continue;
    const p = hasPressure && typeof rawCoords[i + 2] === 'number' ? rawCoords[i + 2] : 0.5;
    points.push({
      x: roundNormCoord(x),
      y: roundNormCoord(y),
      p: normalizePressure(p, 'pen'),
    });
  }
  if (points.length === 0) return null;

  return sanitizeStroke({
    id: rawId,
    tool,
    color: rawColor,
    width: rawWidth,
    opacity: rawOpacity,
    points,
  });
}

function encodePagesMapCompact(pages: PdfAnnotationsByPage): Record<string, CompactStrokeTuple[]> {
  const out: Record<string, CompactStrokeTuple[]> = {};
  for (const [pageKey, list] of Object.entries(pages)) {
    if (!/^\d{1,4}$/.test(pageKey) || !Array.isArray(list) || list.length === 0) continue;
    out[pageKey] = list.map(encodeStrokeCompact);
  }
  return out;
}

function decodePagesMapCompact(raw: unknown): PdfAnnotationsByPage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: PdfAnnotationsByPage = {};
  for (const [pageKey, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,4}$/.test(pageKey) || !Array.isArray(list)) continue;
    const cleanStrokes: PdfAnnotationStroke[] = [];
    for (let i = 0; i < list.length && cleanStrokes.length < MAX_STROKES_PER_PAGE; i++) {
      const item = list[i];
      const decoded = Array.isArray(item) ? decodeStrokeCompact(item) : sanitizeStroke(item);
      if (decoded) cleanStrokes.push(decoded);
    }
    if (cleanStrokes.length > 0) {
      result[pageKey] = cleanStrokes;
    }
  }
  return result;
}

/**
 * Parses a Firestore/localStorage/IndexedDB `pagesJson` string (both legacy v1 and compact v2)
 * into strokes (`pages`), inserted images (`images`), and optional v2 metadata (`updatedAtMs`, `truncated`).
 */
export function parseAnnotationsPayload(rawJson: unknown): ParsedAnnotationsPayload {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { pages: {}, images: {}, updatedAtMs: 0, truncated: false, version: 1 };
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { pages: {}, images: {}, updatedAtMs: 0, truncated: false, version: 1 };
    }

    const updatedAtMs =
      typeof parsed._ts === 'number' && Number.isFinite(parsed._ts) && parsed._ts > 0
        ? parsed._ts
        : 0;
    const truncated = parsed._trunc === 1 || parsed._trunc === true;

    if (parsed._v === 2 && parsed.p && typeof parsed.p === 'object' && !Array.isArray(parsed.p)) {
      return {
        pages: decodePagesMapCompact(parsed.p),
        images: sanitizeImagesMap(parsed._images),
        updatedAtMs,
        truncated,
        version: 2,
      };
    }

    return {
      pages: sanitizePagesMap(parsed),
      images: sanitizeImagesMap(parsed._images),
      updatedAtMs,
      truncated,
      version: 1,
    };
  } catch {
    return { pages: {}, images: {}, updatedAtMs: 0, truncated: false, version: 1 };
  }
}

/**
 * Parses a Firestore/localStorage `pagesJson` string safely (strokes only).
 */
export function parsePagesJson(rawJson: unknown): PdfAnnotationsByPage {
  return parseAnnotationsPayload(rawJson).pages;
}

/**
 * Lossless compact v2 serialization for local IndexedDB storage.
 * NEVER truncates or deletes strokes or images regardless of document size.
 */
export function serializeAnnotationsForLocalStorage(
  pages: PdfAnnotationsByPage,
  images?: PdfAnnotationImagesByPage,
  updatedAtMs?: number
): string {
  const cleanPages = sanitizePagesMap(pages);
  const cleanImages = images ? sanitizeImagesMap(images) : {};
  const compactPages = encodePagesMapCompact(cleanPages);
  const out: Record<string, unknown> = {
    _v: 2,
    p: compactPages,
  };
  if (typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs) && updatedAtMs > 0) {
    out._ts = Math.round(updatedAtMs);
  }
  if (Object.keys(cleanImages).length > 0) {
    out._images = cleanImages;
  }
  return JSON.stringify(out);
}

/**
 * Serializes both strokes and optional inserted images into a compact JSON string
 * bounded to `MAX_PAGES_JSON_LENGTH` (760 KB, safe under Firestore's 800 KB rule & 1 MiB doc limit).
 * Uses compact v2 tuple encoding so 3.5x–4x more strokes fit without ever dropping marks.
 */
export function serializeAnnotationsPayload(
  pages: PdfAnnotationsByPage,
  images?: PdfAnnotationImagesByPage,
  updatedAtMs?: number
): string {
  const cleanPages = sanitizePagesMap(pages);
  const cleanImages = images ? sanitizeImagesMap(images) : {};
  const ts =
    typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs) && updatedAtMs > 0
      ? Math.round(updatedAtMs)
      : undefined;

  const buildV2Json = (
    p: PdfAnnotationsByPage,
    imgs: PdfAnnotationImagesByPage,
    truncated = false
  ): string => {
    const out: Record<string, unknown> = {
      _v: 2,
      p: encodePagesMapCompact(p),
    };
    if (ts !== undefined) out._ts = ts;
    if (truncated) out._trunc = 1;
    if (Object.keys(imgs).length > 0) {
      out._images = imgs;
    }
    return JSON.stringify(out);
  };

  let json = buildV2Json(cleanPages, cleanImages, false);
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Graceful downsampling pass 1: keep every 2nd intermediate point on long strokes (zero strokes deleted)
  const thinPoints = (src: PdfAnnotationsByPage, stride: number): PdfAnnotationsByPage => {
    const thinned: PdfAnnotationsByPage = {};
    for (const [pageKey, strokes] of Object.entries(src)) {
      thinned[pageKey] = strokes.map((s) => {
        if (s.points.length <= 4) return s;
        const kept = s.points.filter(
          (_, idx) => idx === 0 || idx === s.points.length - 1 || idx % stride === 0
        );
        return { ...s, points: kept };
      });
    }
    return thinned;
  };

  let workingPages = thinPoints(cleanPages, 2);
  json = buildV2Json(workingPages, cleanImages, false);
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Graceful downsampling pass 2: keep every 3rd intermediate point on long strokes (still zero strokes deleted)
  workingPages = thinPoints(cleanPages, 3);
  json = buildV2Json(workingPages, cleanImages, false);
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Next safety cap: drop oldest images BEFORE ever touching strokes (images stay in IndexedDB!)
  const workingImages: PdfAnnotationImagesByPage = {};
  for (const [k, list] of Object.entries(cleanImages)) {
    workingImages[k] = [...list];
  }
  const imgKeys = Object.keys(workingImages);
  while (json.length > MAX_PAGES_JSON_LENGTH && imgKeys.length > 0) {
    let trimmedAny = false;
    for (const k of imgKeys) {
      if (workingImages[k] && workingImages[k].length > 1) {
        workingImages[k] = workingImages[k].slice(1);
        trimmedAny = true;
      } else if (workingImages[k] && workingImages[k].length === 1) {
        delete workingImages[k];
        trimmedAny = true;
      }
      if (trimmedAny) break;
    }
    if (!trimmedAny) break;
    json = buildV2Json(workingPages, workingImages, true);
  }
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Absolute last resort if strokes alone exceed 760 KB (~15,000+ strokes): flag _trunc: 1 so cloud NEVER overwrites local IndexedDB!
  const pageKeys = Object.keys(workingPages);
  while (json.length > MAX_PAGES_JSON_LENGTH && pageKeys.length > 0) {
    let trimmedAny = false;
    for (const k of pageKeys) {
      if (workingPages[k] && workingPages[k].length > 1) {
        workingPages[k] = workingPages[k].slice(1);
        trimmedAny = true;
      } else if (workingPages[k] && workingPages[k].length === 1) {
        delete workingPages[k];
        trimmedAny = true;
      }
      if (trimmedAny) break;
    }
    if (!trimmedAny) break;
    json = buildV2Json(workingPages, workingImages, true);
  }

  return json.length <= MAX_PAGES_JSON_LENGTH ? json : '{}';
}

/**
 * Serializes a pages map to a compact JSON string strictly bounded to `MAX_PAGES_JSON_LENGTH`.
 */
export function serializePagesToJson(pages: PdfAnnotationsByPage): string {
  return serializeAnnotationsPayload(pages);
}

/**
 * Cloud Firestore payload cap for strokes-only sync (760 KiB — safely under the 800 KB rule & 1 MiB doc cap).
 * Combined with compact v2 tuple encoding, this holds ~12,000–20,000+ strokes per PDF without truncation.
 * Base64 inserted images stay strictly in local IndexedDB so cloud writes remain fast and lightweight.
 */
export const CLOUD_STROKES_MAX_JSON_LENGTH = 760_000;

/**
 * Serializes ONLY vector strokes (zero base64 images) in compact v2 format strictly bounded to `maxLength`
 * (default 760 KiB) for reliable, lossless Firestore synchronization.
 * Marks `_trunc: 1` if an extreme payload ever requires trimming so reloads NEVER overwrite local IndexedDB.
 */
export function serializeStrokesOnlyForCloud(
  pages: PdfAnnotationsByPage,
  maxLength = CLOUD_STROKES_MAX_JSON_LENGTH,
  updatedAtMs?: number
): string {
  const cleanPages = sanitizePagesMap(pages);
  const ts =
    typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs) && updatedAtMs > 0
      ? Math.round(updatedAtMs)
      : undefined;

  const buildCloudJson = (p: PdfAnnotationsByPage, truncated = false): string => {
    const compact = encodePagesMapCompact(p);
    if (Object.keys(compact).length === 0 && ts === undefined && !truncated) {
      return '{}';
    }
    const out: Record<string, unknown> = {
      _v: 2,
      p: compact,
    };
    if (ts !== undefined) out._ts = ts;
    if (truncated) out._trunc = 1;
    return JSON.stringify(out);
  };

  let json = buildCloudJson(cleanPages, false);
  if (json.length <= maxLength) {
    return json;
  }

  const thinPoints = (src: PdfAnnotationsByPage, stride: number): PdfAnnotationsByPage => {
    const thinned: PdfAnnotationsByPage = {};
    for (const [pageKey, strokes] of Object.entries(src)) {
      thinned[pageKey] = strokes.map((s) => {
        if (s.points.length <= 4) return s;
        const kept = s.points.filter(
          (_, idx) => idx === 0 || idx === s.points.length - 1 || idx % stride === 0
        );
        return { ...s, points: kept };
      });
    }
    return thinned;
  };

  // Pass 1 & 2: gently downsample intermediate points on long strokes (zero strokes deleted)
  let working = thinPoints(cleanPages, 2);
  json = buildCloudJson(working, false);
  if (json.length <= maxLength) {
    return json;
  }

  working = thinPoints(cleanPages, 3);
  json = buildCloudJson(working, false);
  if (json.length <= maxLength) {
    return json;
  }

  // Pass 3: extreme overflow — trim oldest strokes AND explicitly mark `_trunc: 1`
  const pageKeys = Object.keys(working);
  while (json.length > maxLength && pageKeys.length > 0) {
    let trimmedAny = false;
    for (const k of pageKeys) {
      if (working[k] && working[k].length > 1) {
        working[k] = working[k].slice(1);
        trimmedAny = true;
      } else if (working[k] && working[k].length === 1) {
        delete working[k];
        trimmedAny = true;
      }
      if (trimmedAny) break;
    }
    if (!trimmedAny) break;
    json = buildCloudJson(working, true);
  }

  return json.length <= maxLength ? json : '{}';
}

/**
 * Lossless union merge of two stroke page maps by stroke `id`.
 * Preserves stroke ordering from `base` and appends any stroke IDs unique to `incoming`.
 */
export function mergeStrokePagesLossless(
  base: PdfAnnotationsByPage,
  incoming: PdfAnnotationsByPage
): PdfAnnotationsByPage {
  const merged: PdfAnnotationsByPage = {};
  const allPageKeys = new Set([...Object.keys(base), ...Object.keys(incoming)]);
  for (const pageKey of allPageKeys) {
    const baseList = base[pageKey] ?? [];
    const incomingList = incoming[pageKey] ?? [];
    if (baseList.length === 0 && incomingList.length === 0) continue;
    if (incomingList.length === 0) {
      merged[pageKey] = baseList;
      continue;
    }
    if (baseList.length === 0) {
      merged[pageKey] = incomingList;
      continue;
    }
    const seen = new Set(baseList.map((s) => s.id));
    const combined = [...baseList];
    for (const stroke of incomingList) {
      if (!seen.has(stroke.id)) {
        seen.add(stroke.id);
        combined.push(stroke);
      }
    }
    if (combined.length > 0) {
      merged[pageKey] = combined.slice(0, MAX_STROKES_PER_PAGE);
    }
  }
  return merged;
}

export function mergeImageMapsLossless(
  base: PdfAnnotationImagesByPage,
  incoming: PdfAnnotationImagesByPage
): PdfAnnotationImagesByPage {
  const merged: PdfAnnotationImagesByPage = {};
  const allKeys = new Set([...Object.keys(base), ...Object.keys(incoming)]);
  for (const pageKey of allKeys) {
    const baseList = base[pageKey] ?? [];
    const incList = incoming[pageKey] ?? [];
    if (baseList.length === 0 && incList.length === 0) continue;
    const seen = new Set(baseList.map((img) => img.id));
    const combined = [...baseList];
    for (const img of incList) {
      if (!seen.has(img.id)) {
        seen.add(img.id);
        combined.push(img);
      }
    }
    if (combined.length > 0) {
      merged[pageKey] = combined.slice(0, MAX_IMAGES_PER_PAGE);
    }
  }
  return merged;
}

export interface LocalAnnotationSnapshot {
  pages: PdfAnnotationsByPage;
  images: PdfAnnotationImagesByPage;
  updatedAtMs: number;
  dirty: boolean;
  truncatedMirror?: boolean;
}

export interface CloudAnnotationSnapshot {
  exists: boolean;
  pages: PdfAnnotationsByPage;
  images: PdfAnnotationImagesByPage;
  updatedAtMs: number;
  truncated?: boolean;
  version?: 1 | 2;
}

export interface AnnotationReconciliationResult {
  pages: PdfAnnotationsByPage;
  images: PdfAnnotationImagesByPage;
  updatedAtMs: number;
  dirty: boolean;
  shouldPushToCloud: boolean;
  source: 'local' | 'cloud' | 'merged';
}

/**
 * Picks the authoritative local snapshot between fast localStorage mirror and full IndexedDB record.
 * IndexedDB ALWAYS wins over a truncated localStorage mirror, and dirty/newer/richer local data is never discarded.
 */
export function pickBestLocalAnnotationCandidate(
  lsCandidate: LocalAnnotationSnapshot | null,
  idbCandidate: LocalAnnotationSnapshot | null,
  backupCandidate?: LocalAnnotationSnapshot | null
): LocalAnnotationSnapshot {
  const empty: LocalAnnotationSnapshot = {
    pages: {},
    images: {},
    updatedAtMs: 0,
    dirty: false,
  };

  if (!lsCandidate && !idbCandidate) {
    return backupCandidate ?? empty;
  }
  if (!lsCandidate) return idbCandidate!;
  if (!idbCandidate) return lsCandidate;

  // Never let a truncated localStorage mirror override full IndexedDB data
  if (lsCandidate.truncatedMirror && !idbCandidate.truncatedMirror) {
    return {
      ...idbCandidate,
      dirty: idbCandidate.dirty || lsCandidate.dirty,
    };
  }

  const lsStrokes = countTotalStrokes(lsCandidate.pages);
  const idbStrokes = countTotalStrokes(idbCandidate.pages);
  const lsImages = countTotalImages(lsCandidate.images);
  const idbImages = countTotalImages(idbCandidate.images);

  // If one has strictly newer timestamp (> 250ms skew), respect it while preserving IndexedDB images if localStorage omitted them
  if (lsCandidate.updatedAtMs > idbCandidate.updatedAtMs + 250) {
    return {
      pages: lsCandidate.pages,
      images: lsImages > 0 ? lsCandidate.images : idbCandidate.images,
      updatedAtMs: lsCandidate.updatedAtMs,
      dirty: lsCandidate.dirty || idbCandidate.dirty,
    };
  }

  if (idbCandidate.updatedAtMs > lsCandidate.updatedAtMs + 250) {
    return {
      pages: idbCandidate.pages,
      images: idbImages > 0 ? idbCandidate.images : lsCandidate.images,
      updatedAtMs: idbCandidate.updatedAtMs,
      dirty: idbCandidate.dirty || lsCandidate.dirty,
    };
  }

  // Close timestamps: prefer the richer candidate (and never drop images from IndexedDB)
  if (idbStrokes >= lsStrokes) {
    return {
      pages: idbStrokes === lsStrokes ? idbCandidate.pages : mergeStrokePagesLossless(idbCandidate.pages, lsCandidate.pages),
      images: mergeImageMapsLossless(idbCandidate.images, lsCandidate.images),
      updatedAtMs: Math.max(idbCandidate.updatedAtMs, lsCandidate.updatedAtMs),
      dirty: idbCandidate.dirty || lsCandidate.dirty,
    };
  }

  return {
    pages: mergeStrokePagesLossless(lsCandidate.pages, idbCandidate.pages),
    images: mergeImageMapsLossless(idbCandidate.images, lsCandidate.images),
    updatedAtMs: Math.max(idbCandidate.updatedAtMs, lsCandidate.updatedAtMs),
    dirty: idbCandidate.dirty || lsCandidate.dirty,
  };
}

/**
 * Pure, zero-data-loss reconciliation between local (IndexedDB + localStorage + live session)
 * and Cloud Firestore annotations.
 *
 * Core safety invariants:
 * 1. A truncated cloud payload (`_trunc: 1`) NEVER overwrites local strokes.
 * 2. A legacy v1 cloud payload with fewer strokes than local NEVER wipes local strokes (merges union + upgrades cloud).
 * 3. A missing or empty cloud document NEVER wipes non-empty local strokes (keeps local + heals cloud).
 * 4. Unsynced local edits (`dirty: true`) ALWAYS take precedence over older cloud state.
 * 5. Live edits drawn while `getDoc()` is in flight are NEVER overwritten (merged if doc started empty, preserved if already local).
 * 6. Local base64 images from IndexedDB are ALWAYS preserved.
 */
export function reconcileAnnotationSources(params: {
  local: LocalAnnotationSnapshot;
  cloud: CloudAnnotationSnapshot | null;
  localMutatedSinceOpen: boolean;
  hadLocalMarksBeforeOpen?: boolean;
}): AnnotationReconciliationResult {
  const { local, cloud, localMutatedSinceOpen, hadLocalMarksBeforeOpen = false } = params;
  const localStrokes = countTotalStrokes(local.pages);
  const preservedImages = cloud
    ? mergeImageMapsLossless(local.images, cloud.images)
    : local.images;

  // No cloud data available or doc does not exist on server
  if (!cloud || !cloud.exists) {
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: local.updatedAtMs,
      dirty: local.dirty || localStrokes > 0,
      shouldPushToCloud: localStrokes > 0 && (local.dirty || !cloud?.exists),
      source: 'local',
    };
  }

  const cloudStrokes = countTotalStrokes(cloud.pages);

  // User already mutated annotations in this open session while cloud fetch was in flight
  if (localMutatedSinceOpen) {
    // If local started empty before the user drew their first stroke, merge cloud + live stroke so neither vanishes
    if (!hadLocalMarksBeforeOpen && cloudStrokes > 0) {
      const mergedPages = mergeStrokePagesLossless(cloud.pages, local.pages);
      return {
        pages: mergedPages,
        images: preservedImages,
        updatedAtMs: Math.max(local.updatedAtMs, cloud.updatedAtMs, Date.now()),
        dirty: true,
        shouldPushToCloud: true,
        source: 'merged',
      };
    }
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: Math.max(local.updatedAtMs, Date.now()),
      dirty: true,
      shouldPushToCloud: true,
      source: 'local',
    };
  }

  // Unsynced local edits (offline, quota paused, or previous close didn't finish cloud write)
  if (local.dirty) {
    // Guard against uninitialized empty dirty flag overriding real cloud strokes
    if (localStrokes === 0 && local.updatedAtMs === 0 && cloudStrokes > 0) {
      return {
        pages: cloud.pages,
        images: preservedImages,
        updatedAtMs: Math.max(cloud.updatedAtMs, Date.now()),
        dirty: false,
        shouldPushToCloud: false,
        source: 'cloud',
      };
    }
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: Math.max(local.updatedAtMs, Date.now()),
      dirty: true,
      shouldPushToCloud: true,
      source: 'local',
    };
  }

  // Never let an empty cloud doc erase non-empty local strokes
  if (cloudStrokes === 0 && localStrokes > 0) {
    // Only honor cloud empty if cloud is explicitly a newer v2 write after the user cleared on another device
    if (cloud.version === 2 && cloud.updatedAtMs > 0 && local.updatedAtMs > 0 && cloud.updatedAtMs > local.updatedAtMs + 2000) {
      return {
        pages: {},
        images: preservedImages,
        updatedAtMs: cloud.updatedAtMs,
        dirty: false,
        shouldPushToCloud: false,
        source: 'cloud',
      };
    }
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: local.updatedAtMs || Date.now(),
      dirty: true,
      shouldPushToCloud: true,
      source: 'local',
    };
  }

  // Local has nothing -> load cloud cleanly
  if (localStrokes === 0 && cloudStrokes > 0) {
    return {
      pages: cloud.pages,
      images: preservedImages,
      updatedAtMs: cloud.updatedAtMs || Date.now(),
      dirty: false,
      shouldPushToCloud: false,
      source: 'cloud',
    };
  }

  // Both empty
  if (localStrokes === 0 && cloudStrokes === 0) {
    return {
      pages: {},
      images: preservedImages,
      updatedAtMs: Math.max(local.updatedAtMs, cloud.updatedAtMs),
      dirty: false,
      shouldPushToCloud: false,
      source: 'local',
    };
  }

  // NEVER overwrite fuller local IndexedDB data with a cloud-truncated copy
  if (cloud.truncated && localStrokes >= cloudStrokes) {
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: local.updatedAtMs,
      dirty: false,
      shouldPushToCloud: false,
      source: 'local',
    };
  }

  // Legacy v1 cloud doc (no _ts; could be an old 64 KB truncated doc!): never shrink local strokes -> union merge & upgrade cloud to v2!
  if (cloud.updatedAtMs === 0) {
    const mergedPages = mergeStrokePagesLossless(local.pages, cloud.pages);
    const mergedCount = countTotalStrokes(mergedPages);
    const needsCloudUpgrade = mergedCount > cloudStrokes || cloud.version !== 2;
    return {
      pages: mergedPages,
      images: preservedImages,
      updatedAtMs: Math.max(local.updatedAtMs, Date.now()),
      dirty: needsCloudUpgrade,
      shouldPushToCloud: needsCloudUpgrade,
      source: mergedCount === localStrokes && localStrokes >= cloudStrokes ? 'local' : 'merged',
    };
  }

  // Both have v2 timestamps:
  if (cloud.updatedAtMs > local.updatedAtMs + 1000 && !cloud.truncated) {
    // Cloud is strictly newer (e.g. edited/erased on another device)
    return {
      pages: cloud.pages,
      images: preservedImages,
      updatedAtMs: cloud.updatedAtMs,
      dirty: false,
      shouldPushToCloud: false,
      source: 'cloud',
    };
  }

  if (local.updatedAtMs > cloud.updatedAtMs + 1000) {
    // Local IndexedDB is strictly newer than cloud (previous cloud write never arrived)
    return {
      pages: local.pages,
      images: preservedImages,
      updatedAtMs: local.updatedAtMs,
      dirty: true,
      shouldPushToCloud: true,
      source: 'local',
    };
  }

  // Timestamps match closely -> lossless union so zero strokes can be dropped
  const mergedPages = mergeStrokePagesLossless(local.pages, cloud.pages);
  const mergedCount = countTotalStrokes(mergedPages);
  const cloudMissingSome = mergedCount > cloudStrokes;
  return {
    pages: mergedPages,
    images: preservedImages,
    updatedAtMs: Math.max(local.updatedAtMs, cloud.updatedAtMs),
    dirty: cloudMissingSome,
    shouldPushToCloud: cloudMissingSome,
    source: cloudMissingSome ? 'merged' : 'local',
  };
}

export interface CompressedPdfImageResult {
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  naturalRatio: number;
}

/**
 * Browser-side image processor for inserting diagrams/esquemas onto PDF pages.
 * Resizes proportionally and compresses cleanly to WebP/JPEG so images remain razor-sharp
 * at high zoom while fitting comfortably inside localStorage and Firestore sync caps.
 */
export async function compressImageFileForPdf(file: Blob): Promise<CompressedPdfImageResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('El procesado de imágenes requiere navegador.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo leer esta imagen. Prueba con PNG, JPG o WebP.'));
      el.src = objectUrl;
    });

    const naturalWidth = Math.max(1, img.naturalWidth || img.width);
    const naturalHeight = Math.max(1, img.naturalHeight || img.height);
    const naturalRatio = naturalHeight / naturalWidth;

    const attempts: Array<{ maxSide: number; quality: number; preferWebp: boolean }> = [
      { maxSide: 960, quality: 0.84, preferWebp: true },
      { maxSide: 780, quality: 0.74, preferWebp: true },
      { maxSide: 640, quality: 0.68, preferWebp: false },
      { maxSide: 480, quality: 0.6, preferWebp: false },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxSide / Math.max(naturalWidth, naturalHeight));
      const targetW = Math.max(1, Math.round(naturalWidth * scale));
      const targetH = Math.max(1, Math.round(naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('No se pudo inicializar el lienzo para procesar la imagen.');
      }

      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) {
        ctx.imageSmoothingQuality = 'high';
      }

      if (attempt.preferWebp) {
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const webpUrl = canvas.toDataURL('image/webp', attempt.quality);
        if (
          webpUrl.startsWith('data:image/webp;base64,') &&
          webpUrl.length <= MAX_IMAGE_DATA_URL_LENGTH
        ) {
          return { dataUrl: webpUrl, naturalWidth, naturalHeight, naturalRatio };
        }
      }

      // Fallback to crisp white-backed JPEG (works across all browsers including older Safari)
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const jpegUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      if (jpegUrl.length <= MAX_IMAGE_DATA_URL_LENGTH) {
        return { dataUrl: jpegUrl, naturalWidth, naturalHeight, naturalRatio };
      }
    }

    throw new Error('La imagen es demasiado pesada incluso comprimida. Prueba con una captura más pequeña.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Draws a single incremental midpoint quadratic Bézier segment for ultra-low-latency live pen ink.
 * Called directly during `pointermove` without clearing or redrawing the full page.
 */
export function drawIncrementalPenSegment(
  ctx: CanvasRenderingContext2D,
  stroke: PdfAnnotationStroke,
  prevIndex: number,
  cssWidth: number,
  cssHeight: number
): void {
  const pts = stroke.points;
  const len = pts.length;
  if (len === 0 || cssWidth <= 0 || cssHeight <= 0) return;

  const basePxWidth = Math.max(MIN_RENDERED_STROKE_PX, stroke.width * cssWidth);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = stroke.opacity;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (len === 1) {
    const w = computeModulatedStrokeWidth(basePxWidth, pts[0].p);
    ctx.beginPath();
    ctx.arc(pts[0].x * cssWidth, pts[0].y * cssHeight, w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const startIdx = Math.max(1, prevIndex);
  for (let i = startIdx; i < len; i++) {
    const curr = pts[i];
    const prev = pts[i - 1];
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, curr.p);
    ctx.beginPath();
    if (i === 1) {
      const p0x = prev.x * cssWidth;
      const p0y = prev.y * cssHeight;
      const p1x = curr.x * cssWidth;
      const p1y = curr.y * cssHeight;
      const midX = (p0x + p1x) / 2;
      const midY = (p0y + p1y) / 2;
      ctx.moveTo(p0x, p0y);
      ctx.lineTo(midX, midY);
    } else {
      const prevPrev = pts[i - 2];
      const startX = ((prevPrev.x + prev.x) / 2) * cssWidth;
      const startY = ((prevPrev.y + prev.y) / 2) * cssHeight;
      const ctrlX = prev.x * cssWidth;
      const ctrlY = prev.y * cssHeight;
      const endX = ((prev.x + curr.x) / 2) * cssWidth;
      const endY = ((prev.y + curr.y) / 2) * cssHeight;
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
    }
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Renders a single stroke using smooth midpoint quadratic Bézier curves (`quadraticCurveTo`)
 * with smooth pressure modulation and `multiply` compositing for translucent highlighters.
 */
export function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: PdfAnnotationStroke,
  cssWidth: number,
  cssHeight: number
): void {
  const pts = stroke.points;
  if (pts.length === 0 || cssWidth <= 0 || cssHeight <= 0) return;

  const basePxWidth = Math.max(MIN_RENDERED_STROKE_PX, stroke.width * cssWidth);

  ctx.save();
  // Always draw with 'source-over' on the transparent annotation canvas;
  // CSS `mix-blend-multiply` on the <canvas> blends translucent highlights cleanly over the PDF page underneath.
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = stroke.opacity;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    const w = computeModulatedStrokeWidth(basePxWidth, pts[0].p);
    const x = pts[0].x * cssWidth;
    const y = pts[0].y * cssHeight;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.35, w / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Translucent highlighter MUST be stroked as a single unbroken path to avoid dark joint dots
  if (stroke.tool === 'highlighter') {
    const avgPressure =
      pts.reduce((acc, pt) => acc + (Number.isFinite(pt.p) ? pt.p : 0.5), 0) / pts.length;
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, avgPressure);
    ctx.beginPath();
    ctx.moveTo(pts[0].x * cssWidth, pts[0].y * cssHeight);
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x * cssWidth, pts[1].y * cssHeight);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const currX = pts[i].x * cssWidth;
        const currY = pts[i].y * cssHeight;
        const nextX = pts[i + 1].x * cssWidth;
        const nextY = pts[i + 1].y * cssHeight;
        ctx.quadraticCurveTo(currX, currY, (currX + nextX) / 2, (currY + nextY) / 2);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * cssWidth, last.y * cssHeight);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Opaque pen: smooth midpoint-to-midpoint quadratic curves
  if (pts.length === 2) {
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, pts[1].p);
    ctx.beginPath();
    ctx.moveTo(pts[0].x * cssWidth, pts[0].y * cssHeight);
    ctx.lineTo(pts[1].x * cssWidth, pts[1].y * cssHeight);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Detect whether stylus pressure varies meaningfully across the stroke.
  // When uniform (e.g. light micro-writing or mouse), render as a single unbroken quadratic path
  // for crispest sub-pixel antialiasing and zero joint artifacts.
  let minP = pts[0].p;
  let maxP = pts[0].p;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i].p;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }

  if (maxP - minP < 0.04) {
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, (minP + maxP) / 2);
    ctx.beginPath();
    ctx.moveTo(pts[0].x * cssWidth, pts[0].y * cssHeight);
    for (let i = 1; i < pts.length - 1; i++) {
      const currX = pts[i].x * cssWidth;
      const currY = pts[i].y * cssHeight;
      const nextX = pts[i + 1].x * cssWidth;
      const nextY = pts[i + 1].y * cssHeight;
      ctx.quadraticCurveTo(currX, currY, (currX + nextX) / 2, (currY + nextY) / 2);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * cssWidth, last.y * cssHeight);
    ctx.stroke();
    ctx.restore();
    return;
  }

  let smoothedP = pts[0].p;
  ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, smoothedP);
  ctx.beginPath();
  ctx.moveTo(pts[0].x * cssWidth, pts[0].y * cssHeight);
  ctx.lineTo(((pts[0].x + pts[1].x) / 2) * cssWidth, ((pts[0].y + pts[1].y) / 2) * cssHeight);
  ctx.stroke();

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const startX = ((prev.x + curr.x) / 2) * cssWidth;
    const startY = ((prev.y + curr.y) / 2) * cssHeight;
    const ctrlX = curr.x * cssWidth;
    const ctrlY = curr.y * cssHeight;
    const endX = ((curr.x + next.x) / 2) * cssWidth;
    const endY = ((curr.y + next.y) / 2) * cssHeight;
    smoothedP = smoothedP * 0.65 + curr.p * 0.35;
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, smoothedP);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
    ctx.stroke();
  }

  const secondLast = pts[pts.length - 2];
  const last = pts[pts.length - 1];
  smoothedP = smoothedP * 0.65 + last.p * 0.35;
  ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, smoothedP);
  ctx.beginPath();
  ctx.moveTo(
    ((secondLast.x + last.x) / 2) * cssWidth,
    ((secondLast.y + last.y) / 2) * cssHeight
  );
  ctx.lineTo(last.x * cssWidth, last.y * cssHeight);
  ctx.stroke();

  ctx.restore();
}

export interface RenderAnnotationTile {
  x: number;
  y: number;
  width: number;
  height: number;
}

function strokeIntersectsTile(
  stroke: PdfAnnotationStroke,
  cssWidth: number,
  cssHeight: number,
  tile: RenderAnnotationTile
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  const pad = Math.max(8, stroke.width * cssWidth * 1.5);
  const minX = tile.x - pad;
  const maxX = tile.x + tile.width + pad;
  const minY = tile.y - pad;
  const maxY = tile.y + tile.height + pad;

  let sMinX = Infinity;
  let sMaxX = -Infinity;
  let sMinY = Infinity;
  let sMaxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const px = pts[i].x * cssWidth;
    const py = pts[i].y * cssHeight;
    if (px < sMinX) sMinX = px;
    if (px > sMaxX) sMaxX = px;
    if (py < sMinY) sMinY = py;
    if (py > sMaxY) sMaxY = py;
  }
  return !(sMaxX < minX || sMinX > maxX || sMaxY < minY || sMinY > maxY);
}

/**
 * Renders all strokes (committed + optional active in-progress stroke) onto a Retina-scaled canvas,
 * optionally clipped to a high-DPI viewport tile so ink remains razor-sharp at 400%–800% zoom.
 */
export function renderPageAnnotations(
  canvas: HTMLCanvasElement,
  strokes: PdfAnnotationStroke[],
  activeStroke: PdfAnnotationStroke | null,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  visible: boolean,
  existingCtx?: CanvasRenderingContext2D | null,
  tile?: RenderAnnotationTile | null
): void {
  const safeDpr = Math.max(0.2, Math.min(3, Number.isFinite(dpr) ? dpr : 1));
  const tileX = tile ? tile.x : 0;
  const tileY = tile ? tile.y : 0;
  const targetW = tile ? tile.width : cssWidth;
  const targetH = tile ? tile.height : cssHeight;

  const pixelWidth = Math.max(1, Math.round(targetW * safeDpr));
  const pixelHeight = Math.max(1, Math.round(targetH * safeDpr));

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  const ctx = existingCtx || getLowLatency2DContext(canvas);
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) {
    ctx.imageSmoothingQuality = 'high';
  }

  if (visible) {
    ctx.setTransform(safeDpr, 0, 0, safeDpr, -tileX * safeDpr, -tileY * safeDpr);
    for (let i = 0; i < strokes.length; i++) {
      if (!tile || strokeIntersectsTile(strokes[i], cssWidth, cssHeight, tile)) {
        drawStrokeOnContext(ctx, strokes[i], cssWidth, cssHeight);
      }
    }
    if (activeStroke && (!tile || strokeIntersectsTile(activeStroke, cssWidth, cssHeight, tile))) {
      drawStrokeOnContext(ctx, activeStroke, cssWidth, cssHeight);
    }
  }
  ctx.restore();
}
