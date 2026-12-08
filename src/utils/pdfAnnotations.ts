export type AnnotationTool = 'highlighter' | 'pen' | 'eraser';
export type PenThicknessPreset = 'thin' | 'medium' | 'thick';

export interface NormalizedStrokePoint {
  /** Normalized X coordinate in [0, 1], rounded to 4 decimals */
  x: number;
  /** Normalized Y coordinate in [0, 1], rounded to 4 decimals */
  y: number;
  /** Stylus pressure in [0.05, 1], rounded to 2 decimals */
  p: number;
}

export interface PdfAnnotationStroke {
  id: string;
  tool: 'highlighter' | 'pen';
  color: string;
  /** Normalized stroke width relative to page width (e.g. 0.024 for highlighter, 0.0025..0.007 for pen) */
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
  { id: 'green', label: 'Verde', hex: '#86efac', swatchClass: 'bg-green-300' },
  { id: 'pink', label: 'Rosa', hex: '#f9a8d4', swatchClass: 'bg-pink-300' },
  { id: 'sky', label: 'Azul celeste', hex: '#7dd3fc', swatchClass: 'bg-sky-300' },
];

export const PEN_COLORS: PenColorOption[] = [
  { id: 'red', label: 'Rojo', hex: '#dc2626', swatchClass: 'bg-red-600' },
  { id: 'blue', label: 'Azul', hex: '#1d4ed8', swatchClass: 'bg-blue-700' },
  { id: 'black', label: 'Negro', hex: '#111827', swatchClass: 'bg-slate-900' },
];

/** Normalized stroke width (fraction of page width) for pen presets */
export const PEN_THICKNESS_VALUES: Record<PenThicknessPreset, { label: string; width: number }> = {
  thin: { label: 'Fino', width: 0.0024 },
  medium: { label: 'Medio', width: 0.0044 },
  thick: { label: 'Grueso', width: 0.0074 },
};

/** Default normalized width & opacity for highlighter */
export const HIGHLIGHTER_WIDTH_NORM = 0.024;
export const HIGHLIGHTER_OPACITY = 0.42;

/** Maximum serialized pagesJson byte/character length synced to Firestore (safe under 1 MiB doc limit) */
export const MAX_PAGES_JSON_LENGTH = 780_000;
const MAX_STROKES_PER_PAGE = 400;
const MAX_POINTS_PER_STROKE = 600;
const DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Clamps a normalized coordinate to [0, 1] and rounds strictly to 4 decimal places.
 */
export function roundNormCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 10000) / 10000;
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
 * `baseWidthPx * (0.8 + 0.4 * pressure)` ONLY when `pressure > 0 && pressure !== 0.5`.
 * Prevents abrupt width jumps when writing fast or when pressure is unreported (0 or 0.5).
 */
export function computeModulatedStrokeWidth(baseWidthPx: number, pressure?: number): number {
  const safeBase = Math.max(1.2, Number.isFinite(baseWidthPx) ? baseWidthPx : 1.2);
  if (
    typeof pressure === 'number' &&
    Number.isFinite(pressure) &&
    pressure > 0 &&
    pressure !== 0.5
  ) {
    const clampedP = Math.max(0.05, Math.min(1, pressure));
    return Math.max(1.2, safeBase * (0.8 + 0.4 * clampedP));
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

/**
 * Appends a normalized point only if it moved enough from the previous point, keeping
 * serialized JSON compact without losing visual fidelity.
 */
export function appendNormalizedPoint(
  points: NormalizedStrokePoint[],
  rawX: number,
  rawY: number,
  cssWidth: number,
  cssHeight: number,
  pressure?: number,
  pointerType?: string,
  minDeltaNorm = 0.0016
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
  if (dx * dx + dy * dy < minDeltaNorm * minDeltaNorm) {
    return points;
  }

  return [...points, nextPt];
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
  const width = Math.max(0.001, Math.min(0.08, Math.round(widthRaw * 10000) / 10000));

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

  const basePxWidth = Math.max(1.2, stroke.width * cssWidth);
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

  const basePxWidth = Math.max(1.2, stroke.width * cssWidth);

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
    ctx.arc(x, y, w / 2, 0, Math.PI * 2);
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

  // Opaque pen: smooth midpoint-to-midpoint quadratic curves with gently low-pass-filtered pressure modulation
  if (pts.length === 2) {
    ctx.lineWidth = computeModulatedStrokeWidth(basePxWidth, pts[1].p);
    ctx.beginPath();
    ctx.moveTo(pts[0].x * cssWidth, pts[0].y * cssHeight);
    ctx.lineTo(pts[1].x * cssWidth, pts[1].y * cssHeight);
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
  const safeDpr = Math.max(1, Math.min(3, Number.isFinite(dpr) ? dpr : 1));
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
