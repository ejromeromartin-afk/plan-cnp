export interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

export interface PinchGeometry {
  distance: number;
  midX: number;
  midY: number;
}

export const PDF_MIN_ZOOM = 0.6;
export const PDF_MAX_ZOOM = 8.0;

/** Clean progressive zoom stops for effortless 1-tap zooming from 60% up to 800% */
export const PDF_ZOOM_STEPS = [0.6, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8] as const;

/**
 * Steps cleanly to the next higher or lower zoom stop within [PDF_MIN_ZOOM, PDF_MAX_ZOOM].
 */
export function stepPdfZoom(currentZoom: number, direction: 'in' | 'out'): number {
  const safe = Number.isFinite(currentZoom) ? currentZoom : 1;
  if (direction === 'in') {
    for (let i = 0; i < PDF_ZOOM_STEPS.length; i++) {
      if (PDF_ZOOM_STEPS[i] > safe + 0.02) {
        return PDF_ZOOM_STEPS[i];
      }
    }
    return PDF_MAX_ZOOM;
  }
  for (let i = PDF_ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (PDF_ZOOM_STEPS[i] < safe - 0.02) {
      return PDF_ZOOM_STEPS[i];
    }
  }
  return PDF_MIN_ZOOM;
}

/**
 * Computes a safe canvas backing scale factor (DPR) that stays within browser/GPU texture limits
 * (max side & max pixel area) so deep zooming up to 800% never produces blank canvases or OOM crashes
 * on tablets (Honor Pad / iPad) or desktop Chrome.
 */
export function computeSafeCanvasBackingScale(
  cssWidth: number,
  cssHeight: number,
  desiredDpr = 2,
  maxDimension = 4096,
  maxArea = 14_500_000
): number {
  if (!Number.isFinite(cssWidth) || !Number.isFinite(cssHeight) || cssWidth <= 0 || cssHeight <= 0) {
    return 1;
  }
  const baseDpr = Math.max(0.25, Math.min(3, Number.isFinite(desiredDpr) ? desiredDpr : 1));
  const maxSide = Math.max(cssWidth, cssHeight);
  const dimLimit = maxSide * baseDpr > maxDimension ? maxDimension / maxSide : baseDpr;
  const area = cssWidth * cssHeight;
  const areaLimit = area * dimLimit * dimLimit > maxArea ? Math.sqrt(maxArea / area) : dimLimit;
  return Math.max(0.2, Math.min(baseDpr, dimLimit, areaLimit));
}

export interface ViewportTileRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** True when the tile covers the entire page without needing viewport clipping */
  isFullPage: boolean;
}

/**
 * Computes a GPU-safe viewport-clipped tile rectangle in page-local CSS coordinates so that
 * deep zooming (300%–800%) can render BOTH PDF text and stylus ink at full native Retina DPR (2x–3x)
 * without ever exceeding browser canvas texture limits.
 */
export function computeViewportTileRect(params: {
  pageWidth: number;
  pageHeight: number;
  visibleLeft: number;
  visibleTop: number;
  visibleWidth: number;
  visibleHeight: number;
  desiredDpr?: number;
  marginPx?: number;
  maxDimension?: number;
  maxArea?: number;
}): ViewportTileRect | null {
  const {
    pageWidth,
    pageHeight,
    visibleLeft,
    visibleTop,
    visibleWidth,
    visibleHeight,
    desiredDpr = 2,
    marginPx = 280,
    maxDimension = 4096,
    maxArea = 14_500_000,
  } = params;

  if (
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return null;
  }

  const targetDpr = Math.max(1, Math.min(3, Number.isFinite(desiredDpr) ? desiredDpr : 2));
  const fullSafeScale = computeSafeCanvasBackingScale(
    pageWidth,
    pageHeight,
    targetDpr,
    maxDimension,
    maxArea
  );

  // When the whole page already fits at full Retina resolution, keep a single full-page canvas
  if (fullSafeScale >= targetDpr - 0.02) {
    return {
      x: 0,
      y: 0,
      width: Math.ceil(pageWidth),
      height: Math.ceil(pageHeight),
      isFullPage: true,
    };
  }

  const visW = Math.max(1, Number.isFinite(visibleWidth) ? visibleWidth : pageWidth);
  const visH = Math.max(1, Number.isFinite(visibleHeight) ? visibleHeight : pageHeight);
  const visL = Number.isFinite(visibleLeft) ? visibleLeft : 0;
  const visT = Number.isFinite(visibleTop) ? visibleTop : 0;

  // Check if page intersects viewport (with overscan margin)
  const rawLeft = Math.max(0, Math.floor(visL - marginPx));
  const rawTop = Math.max(0, Math.floor(visT - marginPx));
  const rawRight = Math.min(Math.ceil(pageWidth), Math.ceil(visL + visW + marginPx));
  const rawBottom = Math.min(Math.ceil(pageHeight), Math.ceil(visT + visH + marginPx));

  if (rawRight <= rawLeft || rawBottom <= rawTop) {
    return null;
  }

  // Cap tile CSS dimensions so even on huge displays the tile renders at full targetDpr
  const maxTileCssSide = Math.max(256, Math.floor(maxDimension / targetDpr));
  let x = rawLeft;
  let y = rawTop;
  let width = rawRight - rawLeft;
  let height = rawBottom - rawTop;

  if (width > maxTileCssSide) {
    const centerX = Math.max(0, Math.min(pageWidth, visL + visW / 2));
    x = Math.max(0, Math.min(Math.ceil(pageWidth) - maxTileCssSide, Math.floor(centerX - maxTileCssSide / 2)));
    width = Math.min(maxTileCssSide, Math.ceil(pageWidth) - x);
  }
  if (height > maxTileCssSide) {
    const centerY = Math.max(0, Math.min(pageHeight, visT + visH / 2));
    y = Math.max(0, Math.min(Math.ceil(pageHeight) - maxTileCssSide, Math.floor(centerY - maxTileCssSide / 2)));
    height = Math.min(maxTileCssSide, Math.ceil(pageHeight) - y);
  }

  return {
    x,
    y,
    width: Math.max(1, width),
    height: Math.max(1, height),
    isFullPage: false,
  };
}

/**
 * Returns true only when the visible viewport approaches the overscan boundary of `currentTile`,
 * preventing needless tile re-renders during micro-writing or small pans.
 */
export function shouldUpdateViewportTile(params: {
  currentTile: ViewportTileRect | null;
  pageWidth: number;
  pageHeight: number;
  visibleLeft: number;
  visibleTop: number;
  visibleWidth: number;
  visibleHeight: number;
  edgeBufferPx?: number;
}): boolean {
  const {
    currentTile,
    pageWidth,
    pageHeight,
    visibleLeft,
    visibleTop,
    visibleWidth,
    visibleHeight,
    edgeBufferPx = 96,
  } = params;

  if (!currentTile) return true;
  if (currentTile.isFullPage) return false;

  const visLeft = Math.max(0, visibleLeft);
  const visTop = Math.max(0, visibleTop);
  const visRight = Math.min(pageWidth, visibleLeft + visibleWidth);
  const visBottom = Math.min(pageHeight, visibleTop + visibleHeight);

  if (visRight <= visLeft || visBottom <= visTop) {
    return false;
  }

  const tileRight = currentTile.x + currentTile.width;
  const tileBottom = currentTile.y + currentTile.height;

  const needLeft = currentTile.x > 0 && visLeft < currentTile.x + edgeBufferPx;
  const needTop = currentTile.y > 0 && visTop < currentTile.y + edgeBufferPx;
  const needRight = tileRight < pageWidth - 2 && visRight > tileRight - edgeBufferPx;
  const needBottom = tileBottom < pageHeight - 2 && visBottom > tileBottom - edgeBufferPx;

  return needLeft || needTop || needRight || needBottom;
}

/**
 * Computes Euclidean distance and midpoint between two finger contacts.
 */
export function computePinchGeometry(p1: TouchPoint, p2: TouchPoint): PinchGeometry {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return {
    distance: Math.hypot(dx, dy),
    midX: (p1.x + p2.x) / 2,
    midY: (p1.y + p2.y) / 2,
  };
}

/**
 * Computes the new clamped PDF zoom factor from a two-finger pinch ratio.
 */
export function computeClampedPinchZoom(
  startZoom: number,
  startDistance: number,
  currentDistance: number,
  minZoom = PDF_MIN_ZOOM,
  maxZoom = PDF_MAX_ZOOM
): number {
  if (!Number.isFinite(startZoom) || startZoom <= 0) return 1;
  if (!Number.isFinite(startDistance) || startDistance < 10) return startZoom;
  if (!Number.isFinite(currentDistance) || currentDistance <= 0) return startZoom;

  const raw = startZoom * (currentDistance / startDistance);
  const clamped = Math.max(minZoom, Math.min(maxZoom, raw));
  return Number(clamped.toFixed(3));
}

/**
 * Computes scrollLeft/scrollTop after committing a zoom change so the focal point
 * under the user's fingers stays visually anchored.
 */
export function computeZoomedScrollPosition(params: {
  oldScrollLeft: number;
  oldScrollTop: number;
  focalX: number;
  focalY: number;
  oldZoom: number;
  newZoom: number;
}): { scrollLeft: number; scrollTop: number } {
  const { oldScrollLeft, oldScrollTop, focalX, focalY, oldZoom, newZoom } = params;
  if (!Number.isFinite(oldZoom) || oldZoom <= 0 || !Number.isFinite(newZoom) || newZoom <= 0) {
    return {
      scrollLeft: Math.max(0, oldScrollLeft),
      scrollTop: Math.max(0, oldScrollTop),
    };
  }
  const ratio = newZoom / oldZoom;
  const contentX = oldScrollLeft + focalX;
  const contentY = oldScrollTop + focalY;
  return {
    scrollLeft: Math.max(0, Math.round(contentX * ratio - focalX)),
    scrollTop: Math.max(0, Math.round(contentY * ratio - focalY)),
  };
}

export interface PageZoomAnchor {
  pageNumber: number;
  normX: number;
  normY: number;
  focalX: number;
  focalY: number;
}

/**
 * Computes exact scrollLeft/scrollTop after a zoom layout commit so a specific normalized point
 * `(normX, normY)` on a PDF page stays visually pinned to `(focalX, focalY)` in the viewport.
 * Unlike ratio-based scroll scaling, this eliminates BOTH horizontal centering snaps (100% -> 125%+)
 * and cumulative vertical drift caused by non-scaling inter-page gaps and page labels.
 */
export function computePageAnchoredScrollPosition(params: {
  pageOffsetLeftInScroll: number;
  pageOffsetTopInScroll: number;
  pageWidth: number;
  pageHeight: number;
  normX: number;
  normY: number;
  focalX: number;
  focalY: number;
  maxScrollLeft?: number;
  maxScrollTop?: number;
}): { scrollLeft: number; scrollTop: number } {
  const {
    pageOffsetLeftInScroll,
    pageOffsetTopInScroll,
    pageWidth,
    pageHeight,
    normX,
    normY,
    focalX,
    focalY,
    maxScrollLeft,
    maxScrollTop,
  } = params;

  if (
    !Number.isFinite(pageOffsetLeftInScroll) ||
    !Number.isFinite(pageOffsetTopInScroll) ||
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    return { scrollLeft: 0, scrollTop: 0 };
  }

  const rawLeft = pageOffsetLeftInScroll + normX * pageWidth - focalX;
  const rawTop = pageOffsetTopInScroll + normY * pageHeight - focalY;

  const clampedLeft =
    typeof maxScrollLeft === 'number' && Number.isFinite(maxScrollLeft)
      ? Math.max(0, Math.min(Math.max(0, maxScrollLeft), rawLeft))
      : Math.max(0, rawLeft);
  const clampedTop =
    typeof maxScrollTop === 'number' && Number.isFinite(maxScrollTop)
      ? Math.max(0, Math.min(Math.max(0, maxScrollTop), rawTop))
      : Math.max(0, rawTop);

  return {
    scrollLeft: Math.round(clampedLeft),
    scrollTop: Math.round(clampedTop),
  };
}

/**
 * Detects large-area palm/wrist contact footprints reported by tablet digitizers
 * (Android Chrome / Honor Pad / iPadOS) so resting hands never drag the PDF page.
 */
export function isLikelyPalmContact(
  contactWidth?: number,
  contactHeight?: number,
  thresholdPx = 28
): boolean {
  const w = typeof contactWidth === 'number' && Number.isFinite(contactWidth) ? contactWidth : 0;
  const h = typeof contactHeight === 'number' && Number.isFinite(contactHeight) ? contactHeight : 0;
  return w >= thresholdPx || h >= thresholdPx;
}

export interface PalmRejectionTracker {
  onPenDown: (penId: number, nowMs?: number) => void;
  onPenUp: (penId: number, nowMs?: number) => void;
  onPenHover: (nowMs?: number) => void;
  onTouchDown: (touchId: number, nowMs?: number) => boolean;
  onTouchUp: (touchId: number) => void;
  isPenActive: () => boolean;
  isInPenCooldown: (nowMs?: number) => boolean;
  isTouchAllowedForNavigation: (touchId: number, nowMs?: number) => boolean;
  reset: () => void;
}

export const DEFAULT_POST_PEN_COOLDOWN_MS = 450;

/**
 * Hardware-grade palm rejection state machine:
 * - While a stylus (`pen`) is down, ALL existing and new `touch` pointers are marked as palms
 *   and blocked from scrolling/zooming until they physically lift.
 * - Stylus proximity/hover (`onPenHover`) and recent stylus lift (`onPenUp`) maintain a short
 *   post-pen cooldown (default 450ms) so resting palms shifting between letters NEVER scroll the page.
 * - Once the cooldown elapses, any fresh finger touch immediately navigates or pinch-zooms smoothly.
 */
export function createPalmRejectionTracker(options?: {
  postPenCooldownMs?: number;
}): PalmRejectionTracker {
  const cooldownMs =
    typeof options?.postPenCooldownMs === 'number' && Number.isFinite(options.postPenCooldownMs)
      ? Math.max(0, options.postPenCooldownMs)
      : DEFAULT_POST_PEN_COOLDOWN_MS;

  let activePenId: number | null = null;
  let lastPenActivityMs = -Infinity;
  const activeTouchIds = new Set<number>();
  const ignoredPalmIds = new Set<number>();

  const getNow = (nowMs?: number) =>
    typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();

  const isCooldownActive = (now: number) =>
    cooldownMs > 0 && lastPenActivityMs > -Infinity && now - lastPenActivityMs < cooldownMs;

  return {
    onPenDown(penId: number, nowMs?: number) {
      activePenId = penId;
      lastPenActivityMs = getNow(nowMs);
      for (const tid of activeTouchIds) {
        ignoredPalmIds.add(tid);
      }
      activeTouchIds.clear();
    },

    onPenUp(penId: number, nowMs?: number) {
      lastPenActivityMs = getNow(nowMs);
      if (activePenId === penId) {
        activePenId = null;
      }
    },

    onPenHover(nowMs?: number) {
      lastPenActivityMs = getNow(nowMs);
      for (const tid of activeTouchIds) {
        ignoredPalmIds.add(tid);
      }
      activeTouchIds.clear();
    },

    onTouchDown(touchId: number, nowMs?: number): boolean {
      const now = getNow(nowMs);
      if (activePenId !== null || isCooldownActive(now)) {
        ignoredPalmIds.add(touchId);
        return false;
      }
      ignoredPalmIds.delete(touchId);
      activeTouchIds.add(touchId);
      return true;
    },

    onTouchUp(touchId: number) {
      activeTouchIds.delete(touchId);
      ignoredPalmIds.delete(touchId);
    },

    isPenActive(): boolean {
      return activePenId !== null;
    },

    isInPenCooldown(nowMs?: number): boolean {
      return activePenId !== null || isCooldownActive(getNow(nowMs));
    },

    isTouchAllowedForNavigation(touchId: number, nowMs?: number): boolean {
      const now = getNow(nowMs);
      return activePenId === null && !isCooldownActive(now) && !ignoredPalmIds.has(touchId);
    },

    reset() {
      activePenId = null;
      lastPenActivityMs = -Infinity;
      activeTouchIds.clear();
      ignoredPalmIds.clear();
    },
  };
}
