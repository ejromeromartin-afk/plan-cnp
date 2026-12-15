import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClampedPinchZoom,
  computePinchGeometry,
  computeSafeCanvasBackingScale,
  computeZoomedScrollPosition,
  createPalmRejectionTracker,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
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

test('createPalmRejectionTracker rejects palms before/during pen strokes while allowing fresh fingers immediately after pen lift', () => {
  const tracker = createPalmRejectionTracker();

  // Normal finger touch when no pen is active -> allowed
  assert.equal(tracker.onTouchDown(1), true);
  assert.equal(tracker.isTouchAllowedForNavigation(1), true);

  // Palm rests first (touch 2), then stylus touches down (pen 10) -> touch 1 & 2 become ignored palms
  assert.equal(tracker.onTouchDown(2), true);
  tracker.onPenDown(10);
  assert.equal(tracker.isPenActive(), true);
  assert.equal(tracker.isTouchAllowedForNavigation(1), false);
  assert.equal(tracker.isTouchAllowedForNavigation(2), false);

  // New palm touch (3) arriving while pen is down -> ignored
  assert.equal(tracker.onTouchDown(3), false);
  assert.equal(tracker.isTouchAllowedForNavigation(3), false);

  // Pen lifts -> resting palm (2, 3) MUST STILL stay ignored until lifted
  tracker.onPenUp(10);
  assert.equal(tracker.isPenActive(), false);
  assert.equal(tracker.isTouchAllowedForNavigation(2), false);
  assert.equal(tracker.isTouchAllowedForNavigation(3), false);

  // Fresh finger touch (4) after pen lift -> immediately allowed for scrolling/pinch-zoom!
  assert.equal(tracker.onTouchDown(4), true);
  assert.equal(tracker.isTouchAllowedForNavigation(4), true);

  // Once palm lifts and later re-touches as a finger, it is allowed again
  tracker.onTouchUp(2);
  assert.equal(tracker.onTouchDown(2), true);
  assert.equal(tracker.isTouchAllowedForNavigation(2), true);
});
