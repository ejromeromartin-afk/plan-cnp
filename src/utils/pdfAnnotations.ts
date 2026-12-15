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
export const PEN_WIDTH_MIN = 0.0006;
export const PEN_WIDTH_MAX = 0.0095;
export const PEN_WIDTH_STEP = 0.0002;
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
  micro: { label: 'Micro', width: 0.0009 },
  thin: { label: 'Fino', width: 0.0018 },
  medium: { label: 'Medio', width: 0.0036 },
  thick: { label: 'Grueso', width: 0.0066 },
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
export const MAX_PAGES_JSON_LENGTH = 780_000;
const MAX_STROKES_PER_PAGE = 450;
const MAX_POINTS_PER_STROKE = 1800;
const DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const A4_WIDTH_MM = 210;

export function clampPenWidth(width: number): number {
  if (!Number.isFinite(width)) return PEN_DEFAULT_WIDTH;
  const clamped = Math.max(PEN_WIDTH_MIN, Math.min(PEN_WIDTH_MAX, width));
  return Math.round(clamped * 10000) / 10000;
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
 * Clamps a normalized coordinate to [0, 1] and rounds strictly to 5 decimal places
 * (0.00001 precision = ~0.05 px even at 400% zoom, eliminating micro-handwriting stair-stepping).
 */
export function roundNormCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100000) / 100000;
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
 * Automatic pointer separation for native tablet behavior (Honor Pad 9 + stylus, iPad, desktop):
 * - Closed/hidden annotations: never draws.
 * - Active pen stroke in progress: rejects any other pointer (total palm rejection).
 * - 'touch' (finger or palm): ALWAYS rejected so the browser natively handles scroll & pinch-zoom.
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
 * Acquires a reliable, synchronized 2D canvas context.
 * Avoids `{ desynchronized: true }` which causes severe flickering, dropped ink, and broken
 * CSS `mix-blend-mode: multiply` compositing on Chrome Android mobile GPUs (e.g. Adreno / Honor Pad).
 */
export function getLowLatency2DContext(
  canvas: HTMLCanvasElement
): CanvasRenderingContext2D | null {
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
  const width = Math.max(0.0005, Math.min(0.08, Math.round(widthRaw * 10000) / 10000));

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

/**
 * Parses a Firestore/localStorage `pagesJson` string safely.
 */
export function parsePagesJson(rawJson: unknown): PdfAnnotationsByPage {
  if (typeof rawJson !== 'string' || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return sanitizePagesMap(parsed);
  } catch {
    return {};
  }
}

/**
 * Serializes a pages map to a compact JSON string strictly bounded to `MAX_PAGES_JSON_LENGTH`.
 * If an unusually dense document exceeds the byte cap, it trims oldest points/strokes gracefully
 * rather than failing the Firestore write.
 */
export function serializePagesToJson(pages: PdfAnnotationsByPage): string {
  const clean = sanitizePagesMap(pages);
  let json = JSON.stringify(clean);
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Graceful downsampling fallback: halve intermediate points on long strokes
  const thinned: PdfAnnotationsByPage = {};
  for (const [pageKey, strokes] of Object.entries(clean)) {
    thinned[pageKey] = strokes.map((s) => {
      if (s.points.length <= 4) return s;
      const kept = s.points.filter((_, idx) => idx === 0 || idx === s.points.length - 1 || idx % 2 === 0);
      return { ...s, points: kept };
    });
  }
  json = JSON.stringify(thinned);
  if (json.length <= MAX_PAGES_JSON_LENGTH) {
    return json;
  }

  // Final safety cap: drop oldest strokes across pages until under Firestore limit
  const pageKeys = Object.keys(thinned);
  while (json.length > MAX_PAGES_JSON_LENGTH && pageKeys.length > 0) {
    let trimmedAny = false;
    for (const k of pageKeys) {
      if (thinned[k] && thinned[k].length > 1) {
        thinned[k] = thinned[k].slice(1);
        trimmedAny = true;
      } else if (thinned[k] && thinned[k].length === 1) {
        delete thinned[k];
        trimmedAny = true;
      }
      if (trimmedAny) break;
    }
    if (!trimmedAny) break;
    json = JSON.stringify(thinned);
  }

  return json.length <= MAX_PAGES_JSON_LENGTH ? json : '{}';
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

/**
 * Renders all strokes (committed + optional active in-progress stroke) onto a Retina-scaled canvas.
 */
export function renderPageAnnotations(
  canvas: HTMLCanvasElement,
  strokes: PdfAnnotationStroke[],
  activeStroke: PdfAnnotationStroke | null,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  visible: boolean,
  existingCtx?: CanvasRenderingContext2D | null
): void {
  const safeDpr = Math.max(0.2, Math.min(3, Number.isFinite(dpr) ? dpr : 1));
  const pixelWidth = Math.max(1, Math.floor(cssWidth * safeDpr));
  const pixelHeight = Math.max(1, Math.floor(cssHeight * safeDpr));

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  const ctx = existingCtx || getLowLatency2DContext(canvas);
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);

  if (visible) {
    ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    for (let i = 0; i < strokes.length; i++) {
      drawStrokeOnContext(ctx, strokes[i], cssWidth, cssHeight);
    }
    if (activeStroke) {
      drawStrokeOnContext(ctx, activeStroke, cssWidth, cssHeight);
    }
  }
  ctx.restore();
}
