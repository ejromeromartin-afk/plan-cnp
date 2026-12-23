import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClampedPinchZoom,
  computeFitToWidthPageWidth,
  computePageAnchoredScrollPosition,
  computePinchGeometry,
  computeSafeCanvasBackingScale,
  computeViewportTileRect,
  computeZoomedScrollPosition,
  createPalmRejectionTracker,
  DEFAULT_POST_PEN_COOLDOWN_MS,
  isLikelyPalmContact,
  isPalmPointerContact,
  isPalmTouchContact,
  PALM_POINTER_DIMENSION_THRESHOLD_PX,
  PALM_TOUCH_RADIUS_THRESHOLD_PX,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  shouldBlockTouchForPalmRejection,
  shouldUpdateViewportTile,
  stepPdfZoom,
} from './pdfTouchGestures';

test('computePinchGeometry and computeClampedPinchZoom scale and clamp zoom up to 800%', () => {
  assert.equal(PDF_MAX_ZOOM, 8.0);

  const geom = computePinchGeometry({ id: 1, x: 100, y: 200 }, { id: 2, x: 400, y: 600 });
  assert.equal(geom.distance, 500);
  assert.equal(geom.midX, 250);
  assert.equal(geom.midY, 400);

  assert.equal(computeClampedPinchZoom(1.0, 200, 300), 1.5);
  assert.equal(computeClampedPinchZoom(1.0, 200, 20), PDF_MIN_ZOOM);
  assert.equal(computeClampedPinchZoom(4.0, 100, 300), PDF_MAX_ZOOM);
  // Ignores degenerate tiny finger distance
  assert.equal(computeClampedPinchZoom(1.25, 5, 100), 1.25);
});

test('stepPdfZoom progresses cleanly up to 800% and back down to 60%', () => {
  assert.equal(stepPdfZoom(1.0, 'in'), 1.25);
  assert.equal(stepPdfZoom(3.0, 'in'), 4.0);
  assert.equal(stepPdfZoom(6.0, 'in'), 8.0);
  assert.equal(stepPdfZoom(8.0, 'in'), 8.0);
  assert.equal(stepPdfZoom(8.0, 'out'), 6.0);
  assert.equal(stepPdfZoom(1.0, 'out'), 0.75);
  assert.equal(stepPdfZoom(0.6, 'out'), 0.6);
});

test('computeFitToWidthPageWidth fills nearly 100% of available width with minimal padding', () => {
  // Honor Pad 9 landscape CSS viewport (~1280px) with 4px left + 4px right padding
  assert.equal(computeFitToWidthPageWidth(1280, 8), 1272);
  // Desktop 1440px fullscreen fits full width without artificial 960px cap
  assert.equal(computeFitToWidthPageWidth(1440, 8), 1432);
  // Small mobile viewport (390px) fits 382px
  assert.equal(computeFitToWidthPageWidth(390, 8), 382);
  // Never collapses below 240px
  assert.equal(computeFitToWidthPageWidth(100, 8), 240);
  // Optional max cap honored when explicitly supplied
  assert.equal(computeFitToWidthPageWidth(1440, 8, 1200), 1200);
});

test('computeSafeCanvasBackingScale preserves sharp Retina scale at 100% and protects GPU memory at 800%', () => {
  // Normal 100% page (800x1131 CSS px) keeps full 2x Retina backing scale
  const normalScale = computeSafeCanvasBackingScale(800, 1131, 2);
  assert.equal(normalScale, 2);

  // Huge 800% zoomed page (10240x14480 CSS px) clamps safely below 4096 max side and 14.5M pixel area
  const deepZoomScale = computeSafeCanvasBackingScale(10240, 14480, 2);
  assert.ok(deepZoomScale < 1);
  assert.ok(Math.floor(10240 * deepZoomScale) <= 4096);
  assert.ok(Math.floor(14480 * deepZoomScale) <= 4096);
  assert.ok(Math.floor(10240 * deepZoomScale) * Math.floor(14480 * deepZoomScale) <= 14_500_000);
});

test('computeViewportTileRect keeps full-page at 100% and switches to full-Retina clipped tile at 800%', () => {
  const normalTile = computeViewportTileRect({
    pageWidth: 800,
    pageHeight: 1131,
    visibleLeft: 0,
    visibleTop: 0,
    visibleWidth: 1200,
    visibleHeight: 800,
    desiredDpr: 2,
  });
  assert.ok(normalTile);
  assert.equal(normalTile.isFullPage, true);
  assert.equal(normalTile.width, 800);

  const deepTile = computeViewportTileRect({
    pageWidth: 7600,
    pageHeight: 10746,
    visibleLeft: 2500,
    visibleTop: 3200,
    visibleWidth: 1200,
    visibleHeight: 700,
    desiredDpr: 2,
    marginPx: 250,
  });
  assert.ok(deepTile);
  assert.equal(deepTile.isFullPage, false);
  const tileBackingScale = computeSafeCanvasBackingScale(deepTile.width, deepTile.height, 2);
  assert.equal(tileBackingScale, 2);
  assert.ok(deepTile.width * tileBackingScale <= 4096);
  assert.ok(deepTile.height * tileBackingScale <= 4096);

  assert.equal(
    shouldUpdateViewportTile({
      currentTile: deepTile,
      pageWidth: 7600,
      pageHeight: 10746,
      visibleLeft: 2550,
      visibleTop: 3240,
      visibleWidth: 1200,
      visibleHeight: 700,
    }),
    false
  );

  assert.equal(
    shouldUpdateViewportTile({
      currentTile: deepTile,
      pageWidth: 7600,
      pageHeight: 10746,
      visibleLeft: 2950,
      visibleTop: 3240,
      visibleWidth: 1200,
      visibleHeight: 700,
    }),
    true
  );
});

test('computeZoomedScrollPosition keeps the pinch focal point anchored', () => {
  const next = computeZoomedScrollPosition({
    oldScrollLeft: 100,
    oldScrollTop: 200,
    focalX: 300,
    focalY: 400,
    oldZoom: 1.0,
    newZoom: 2.0,
  });
  assert.deepEqual(next, { scrollLeft: 500, scrollTop: 800 });
});

test('computePageAnchoredScrollPosition pins multi-page focal words with zero centering snap or vertical drift', () => {
  const pos = computePageAnchoredScrollPosition({
    pageOffsetLeftInScroll: 12,
    pageOffsetTopInScroll: 4150,
    pageWidth: 2880,
    pageHeight: 4071,
    normX: 0.5,
    normY: 0.35,
    focalX: 700,
    focalY: 400,
    maxScrollLeft: 1600,
    maxScrollTop: 12000,
  });
  assert.deepEqual(pos, { scrollLeft: 752, scrollTop: 5175 });

  const backOut = computePageAnchoredScrollPosition({
    pageOffsetLeftInScroll: 220,
    pageOffsetTopInScroll: 1420,
    pageWidth: 960,
    pageHeight: 1357,
    normX: 0.5,
    normY: 0.35,
    focalX: 700,
    focalY: 400,
    maxScrollLeft: 0,
    maxScrollTop: 4500,
  });
  assert.equal(backOut.scrollLeft, 0);
  assert.equal(backOut.scrollTop, 1495);
});

test('palm contact filters enforce radius > 20px on TouchEvent and width/height > 34px on PointerEvent', () => {
  assert.equal(PALM_TOUCH_RADIUS_THRESHOLD_PX, 20);
  assert.equal(PALM_POINTER_DIMENSION_THRESHOLD_PX, 34);

  // PointerEvent dimension filter (> 34px)
  assert.equal(isPalmPointerContact(1, 1), false);
  assert.equal(isPalmPointerContact(34, 34), false);
  assert.equal(isPalmPointerContact(35, 18), true);
  assert.equal(isPalmPointerContact(14, 48), true);
  assert.equal(isLikelyPalmContact(undefined, undefined), false);

  // TouchEvent radius filter (> 20px)
  assert.equal(isPalmTouchContact({ radiusX: 12, radiusY: 14 }), false);
  assert.equal(isPalmTouchContact({ radiusX: 20, radiusY: 20 }), false);
  assert.equal(isPalmTouchContact({ radiusX: 21, radiusY: 12 }), true);
  assert.equal(isPalmTouchContact({ radiusX: 10, radiusY: 26 }), true);
  assert.equal(isPalmTouchContact(null), false);
});

test('shouldBlockTouchForPalmRejection blocks during pen lock, 700ms cooldown, or single large palm while allowing normal finger pan & 2-finger pinch', () => {
  // 1. Blocked whenever penLock is active
  assert.equal(
    shouldBlockTouchForPalmRejection({
      penLocked: true,
      nowMs: 2000,
      cooldownUntilMs: 1000,
      touches: [{ radiusX: 8, radiusY: 8 }],
    }),
    true
  );

  // 2. Blocked during 700ms cooldown even if penLocked just released
  assert.equal(
    shouldBlockTouchForPalmRejection({
      penLocked: false,
      nowMs: 1500,
      cooldownUntilMs: 1700,
      touches: [{ radiusX: 8, radiusY: 8 }],
    }),
    true
  );

  // 3. After cooldown expires: single palm contact (radiusX > 20 or radiusY > 20) is STILL blocked
  assert.equal(
    shouldBlockTouchForPalmRejection({
      penLocked: false,
      nowMs: 2500,
      cooldownUntilMs: 1700,
      touches: [{ radiusX: 24, radiusY: 15 }],
    }),
    true
  );

  // 4. After cooldown expires: normal single fingertip scrolls freely
  assert.equal(
    shouldBlockTouchForPalmRejection({
      penLocked: false,
      nowMs: 2500,
      cooldownUntilMs: 1700,
      touches: [{ radiusX: 11, radiusY: 12 }],
    }),
    false
  );

  // 5. After cooldown expires: two fingers pinch-zoom freely
  assert.equal(
    shouldBlockTouchForPalmRejection({
      penLocked: false,
      nowMs: 2500,
      cooldownUntilMs: 1700,
      touches: [
        { radiusX: 12, radiusY: 12 },
        { radiusX: 14, radiusY: 14 },
      ],
    }),
    false
  );
});

test('createPalmRejectionTracker enforces 700ms cooldown on hover, stroke lift, and pen leave', () => {
  assert.equal(DEFAULT_POST_PEN_COOLDOWN_MS, 700);
  const tracker = createPalmRejectionTracker();
  const t = 1000;

  // Normal finger touch when no pen is active -> allowed
  assert.equal(tracker.onTouchDown(1, t), true);
  assert.equal(tracker.isTouchAllowedForNavigation(1, t), true);

  // Palm rests first (touch 2), then stylus touches down (pen 10) -> touch 1 & 2 become ignored palms
  assert.equal(tracker.onTouchDown(2, t + 10), true);
  tracker.onPenDown(10, t + 20);
  assert.equal(tracker.isPenActive(), true);
  assert.equal(tracker.isTouchAllowedForNavigation(1, t + 25), false);
  assert.equal(tracker.isTouchAllowedForNavigation(2, t + 25), false);

  // New palm touch (3) arriving while pen is down -> ignored
  assert.equal(tracker.onTouchDown(3, t + 30), false);
  assert.equal(tracker.isTouchAllowedForNavigation(3, t + 35), false);

  // Pen lifts -> stays locked for 700ms cooldown (blocked at +650ms, released at +720ms)
  tracker.onPenUp(10, t + 100);
  assert.equal(tracker.isPenActive(), false);
  assert.equal(tracker.getCooldownUntilMs(), t + 800);
  assert.equal(tracker.isInPenCooldown(t + 750), true);
  assert.equal(tracker.onTouchDown(4, t + 750), false);

  // After 700ms cooldown elapses -> resting palm (2) STILL ignored until lifted, fresh finger (5) allowed
  const afterCooldown = t + 820;
  assert.equal(tracker.isInPenCooldown(afterCooldown), false);
  assert.equal(tracker.isTouchAllowedForNavigation(2, afterCooldown), false);
  assert.equal(tracker.onTouchDown(5, afterCooldown), true);
  assert.equal(tracker.isTouchAllowedForNavigation(5, afterCooldown), true);

  // Stylus hover immediately suppresses active finger navigation & resets 700ms window
  tracker.onPenHover(afterCooldown + 10);
  assert.equal(tracker.isTouchAllowedForNavigation(5, afterCooldown + 20), false);
  assert.equal(tracker.onTouchDown(6, afterCooldown + 600), false);

  // Pen leave also extends 700ms window
  tracker.onPenLeave(afterCooldown + 200);
  assert.equal(tracker.isInPenCooldown(afterCooldown + 850), true);
  assert.equal(tracker.isInPenCooldown(afterCooldown + 950), false);

  // Once palm lifts and cooldown passes, finger touch works cleanly again
  tracker.onTouchUp(2);
  assert.equal(tracker.onTouchDown(2, afterCooldown + 960), true);
  assert.equal(tracker.isTouchAllowedForNavigation(2, afterCooldown + 960), true);
});
