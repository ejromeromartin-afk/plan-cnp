import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClampedPinchZoom,
  computePageAnchoredScrollPosition,
  computePinchGeometry,
  computeSafeCanvasBackingScale,
  computeViewportTileRect,
  computeZoomedScrollPosition,
  createPalmRejectionTracker,
  DEFAULT_POST_PEN_COOLDOWN_MS,
  isLikelyPalmContact,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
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
  // At 100% zoom (800x1131), full page fits at 2x DPR -> isFullPage = true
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

  // At 800% zoom (7600x10746), tile clips cleanly around viewport so 2x Retina backing scale stays 100% sharp!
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

  // Hysteresis: small pan inside overscan margin does NOT trigger tile re-render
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

  // Panning close to tile edge DOES trigger tile re-render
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
  // Content point (400, 600) moves to (800, 1200) -> scroll becomes (500, 800)
  assert.deepEqual(next, { scrollLeft: 500, scrollTop: 800 });
});

test('computePageAnchoredScrollPosition pins multi-page focal words with zero centering snap or vertical drift', () => {
  // Scenario: 1400px wide viewport; at 100% zoom, Page 2 (960x1357) is centered at left=220, top=1420.
  // User zooms to 300% (page becomes 2880x4071, left=12, top=4150 including fixed gaps/labels).
  // The exact word at (normX=0.5, normY=0.35) under focal (700, 400) MUST land back at (700, 400)!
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
  // 12 + 1440 - 700 = 752; 4150 + 1424.85 - 400 = 5175
  assert.deepEqual(pos, { scrollLeft: 752, scrollTop: 5175 });

  // Clamps cleanly when zooming back out to 100% where maxScrollLeft = 0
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

test('isLikelyPalmContact filters large wrist/palm contacts while accepting normal fingertips', () => {
  assert.equal(isLikelyPalmContact(1, 1), false);
  assert.equal(isLikelyPalmContact(16, 18), false);
  assert.equal(isLikelyPalmContact(32, 18), true);
  assert.equal(isLikelyPalmContact(14, 48), true);
  assert.equal(isLikelyPalmContact(undefined, undefined), false);
});

test('createPalmRejectionTracker rejects palms before/during pen strokes, during post-pen cooldown, and on pen hover', () => {
  const tracker = createPalmRejectionTracker({ postPenCooldownMs: DEFAULT_POST_PEN_COOLDOWN_MS });
  let t = 1000;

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

  // Pen lifts -> resting palms (2, 3) stay ignored AND cooldown blocks accidental palm shift (4) right after lift
  tracker.onPenUp(10, t + 100);
  assert.equal(tracker.isPenActive(), false);
  assert.equal(tracker.isInPenCooldown(t + 200), true);
  assert.equal(tracker.onTouchDown(4, t + 200), false);
  assert.equal(tracker.isTouchAllowedForNavigation(4, t + 200), false);

  // After cooldown elapses -> resting palm (2) STILL ignored until lifted, but fresh finger (5) is allowed!
  const afterCooldown = t + 100 + DEFAULT_POST_PEN_COOLDOWN_MS + 20;
  assert.equal(tracker.isInPenCooldown(afterCooldown), false);
  assert.equal(tracker.isTouchAllowedForNavigation(2, afterCooldown), false);
  assert.equal(tracker.onTouchDown(5, afterCooldown), true);
  assert.equal(tracker.isTouchAllowedForNavigation(5, afterCooldown), true);

  // Stylus hover immediately suppresses active finger/palm navigation before tip touches screen
  tracker.onPenHover(afterCooldown + 10);
  assert.equal(tracker.isTouchAllowedForNavigation(5, afterCooldown + 20), false);
  assert.equal(tracker.onTouchDown(6, afterCooldown + 50), false);

  // Once palm lifts and cooldown passes, finger touch works cleanly again
  const later = afterCooldown + 10 + DEFAULT_POST_PEN_COOLDOWN_MS + 50;
  tracker.onTouchUp(2);
  assert.equal(tracker.onTouchDown(2, later), true);
  assert.equal(tracker.isTouchAllowedForNavigation(2, later), true);
});
