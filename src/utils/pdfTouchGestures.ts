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

export interface PalmRejectionTracker {
  onPenDown: (penId: number) => void;
  onPenUp: (penId: number) => void;
  onTouchDown: (touchId: number) => boolean;
  onTouchUp: (touchId: number) => void;
  isPenActive: () => boolean;
  isTouchAllowedForNavigation: (touchId: number) => boolean;
  reset: () => void;
}

/**
 * Hardware-grade palm rejection state machine:
 * - While a stylus (`pen`) is down, ALL existing and new `touch` pointers are marked as palms
 *   and blocked from scrolling/zooming until they lift.
 * - If a palm lands BEFORE the stylus, the instant the stylus touches down that touch ID is
 *   promoted to an ignored palm so writing never fights with palm scrolling.
 * - Lifting the stylus immediately allows any FRESH finger touch to scroll or pinch-zoom with 0ms lag.
 */
export function createPalmRejectionTracker(): PalmRejectionTracker {
  let activePenId: number | null = null;
  const activeTouchIds = new Set<number>();
  const ignoredPalmIds = new Set<number>();

  return {
    onPenDown(penId: number) {
      activePenId = penId;
      for (const tid of activeTouchIds) {
        ignoredPalmIds.add(tid);
      }
      activeTouchIds.clear();
    },

    onPenUp(penId: number) {
      if (activePenId === penId) {
        activePenId = null;
      }
    },

    onTouchDown(touchId: number): boolean {
      if (activePenId !== null) {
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

    isTouchAllowedForNavigation(touchId: number): boolean {
      return activePenId === null && !ignoredPalmIds.has(touchId);
    },

    reset() {
      activePenId = null;
      activeTouchIds.clear();
      ignoredPalmIds.clear();
    },
  };
}
