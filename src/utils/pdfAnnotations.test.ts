import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendNormalizedPoint,
  clampEraserWidth,
  clampHighlighterWidth,
  clampImageBox,
  clampPenWidth,
  computeAdaptiveCommitEpsilon,
  computeModulatedStrokeWidth,
  createCenteredImagePlacement,
  ERASER_WIDTH_MAX,
  ERASER_WIDTH_MIN,
  eraseStrokeByCircle,
  eraseStrokesAlongSegment,
  extractCoalescedPointerSamples,
  formatTipSizeMm,
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_WIDTH_MAX,
  HIGHLIGHTER_WIDTH_MIN,
  hitTestStroke,
  MAX_PAGES_JSON_LENGTH,
  MIN_IMAGE_WIDTH_NORM,
  MIN_RENDERED_STROKE_PX,
  moveImageBox,
  normalizePressure,
  parseAnnotationsPayload,
  parsePagesJson,
  PEN_COLORS,
  PEN_WIDTH_MAX,
  PEN_WIDTH_MIN,
  resizeImageBoxFromCorner,
  roundNormCoord,
  sanitizeAnnotationDocId,
  sanitizeAnnotationImage,
  scaleImageBoxCentered,
  serializeAnnotationsPayload,
  serializePagesToJson,
  shouldAcceptPointerForDrawing,
  simplifyStrokePoints,
  type PdfAnnotationImage,
  type PdfAnnotationStroke,
} from './pdfAnnotations';

test('sanitizeAnnotationDocId enforces strict ^[a-zA-Z0-9_\\-]+$ and prefers tema_<N>', () => {
  assert.equal(sanitizeAnnotationDocId(5, 'drive/id?bad=1', 'Tema 5 .pdf'), 'tema_5');
  assert.equal(sanitizeAnnotationDocId(45, 'abc', 'Tema 45.pdf'), 'tema_45');

  const fromDriveId = sanitizeAnnotationDocId(null, '1AbC_de-987?foo=bar', 'Doc.pdf');
  assert.match(fromDriveId, /^[a-zA-Z0-9_-]+$/);
  assert.equal(fromDriveId, '1AbC_de-987_foo_bar');

  const fromWeirdName = sanitizeAnnotationDocId(null, '', 'Simulacro Policía (44ª)!!.pdf');
  assert.match(fromWeirdName, /^[a-zA-Z0-9_-]+$/);

  const fromEmptySymbols = sanitizeAnnotationDocId(null, '///???', '');
  assert.match(fromEmptySymbols, /^[a-zA-Z0-9_-]+$/);
});

test('roundNormCoord clamps to [0, 1] and rounds strictly to 6 decimals for 800% micro-writing precision', () => {
  assert.equal(roundNormCoord(-0.2), 0);
  assert.equal(roundNormCoord(1.5), 1);
  assert.equal(roundNormCoord(0.1234567), 0.123457);
  assert.equal(roundNormCoord(0.5), 0.5);
  assert.equal(roundNormCoord(Number.NaN), 0);

  // Adaptive commit epsilon tightens at 800% zoom so sub-pixel handwriting hooks stay sharp
  const eps100 = computeAdaptiveCommitEpsilon('pen', 900);
  const eps800 = computeAdaptiveCommitEpsilon('pen', 8000);
  assert.ok(eps800 < eps100);
  assert.ok(eps800 * 8000 <= 0.3);
});

test('appendNormalizedPoint supports pixel-aware micro-sampling at high zoom and legacy norm delta', () => {
  let pts = appendNormalizedPoint([], 100, 200, 500, 1000, 0.734, 'pen');
  assert.equal(pts.length, 1);
  assert.deepEqual(pts[0], { x: 0.2, y: 0.2, p: 0.73 });

  // Micro-movement < 0.0016 norm should be skipped in legacy mode
  pts = appendNormalizedPoint(pts, 100.2, 200.2, 500, 1000, 0.74, 'pen');
  assert.equal(pts.length, 1);

  // Real movement should be appended
  pts = appendNormalizedPoint(pts, 250, 500, 500, 1000, 0.85, 'pen');
  assert.equal(pts.length, 2);
  assert.deepEqual(pts[1], { x: 0.5, y: 0.5, p: 0.85 });

  // Pixel-aware micro-sampling at 3000x4242 zoomed page: 1.1px vertical stroke MUST be recorded
  let microPts = appendNormalizedPoint([], 1500, 2100, 3000, 4242, 0.4, 'pen', { minDistPx: 0.65 });
  microPts = appendNormalizedPoint(microPts, 1500, 2100.2, 3000, 4242, 0.4, 'pen', { minDistPx: 0.65 });
  assert.equal(microPts.length, 1);
  microPts = appendNormalizedPoint(microPts, 1500, 2101.1, 3000, 4242, 0.4, 'pen', { minDistPx: 0.65 });
  assert.equal(microPts.length, 2);

  assert.equal(normalizePressure(0, 'touch'), 0.5);
  assert.equal(normalizePressure(1.4, 'pen'), 1);
});

test('shouldAcceptPointerForDrawing automatically separates pen, touch (palm/scroll), and desktop left mouse without mode toggles', () => {
  // Closed/hidden annotations reject everything
  assert.equal(shouldAcceptPointerForDrawing('pen', false), false);
  assert.equal(shouldAcceptPointerForDrawing('mouse', false, { button: 0 }), false);
  assert.equal(shouldAcceptPointerForDrawing('touch', false), false);

  // When annotation bar is open:
  // - touch (finger or palm) is ALWAYS ignored so native scroll & pinch-zoom work freely
  assert.equal(shouldAcceptPointerForDrawing('touch', true), false);
  // - pen (stylus) ALWAYS draws immediately
  assert.equal(shouldAcceptPointerForDrawing('pen', true), true);
  // - mouse (desktop) draws with left button only
  assert.equal(shouldAcceptPointerForDrawing('mouse', true, { button: 0 }), true);
  assert.equal(shouldAcceptPointerForDrawing('mouse', true, { button: 2 }), false);
  assert.equal(shouldAcceptPointerForDrawing('mouse', true, { buttons: 1, isMove: true }), true);
  assert.equal(shouldAcceptPointerForDrawing('mouse', true, { buttons: 0, isMove: true }), false);

  // Total palm rejection while an active pen stroke is in progress
  assert.equal(
    shouldAcceptPointerForDrawing('touch', true, { hasActivePenStroke: true }),
    false
  );
  assert.equal(
    shouldAcceptPointerForDrawing('pen', true, { hasActivePenStroke: true }),
    false
  );

  // Optional finger / passive-stylus drawing mode accepts single touch unless a pen stroke is active
  assert.equal(
    shouldAcceptPointerForDrawing('touch', true, { allowTouchDrawing: true }),
    true
  );
  assert.equal(
    shouldAcceptPointerForDrawing('touch', true, {
      allowTouchDrawing: true,
      hasActivePenStroke: true,
    }),
    false
  );
});

test('computeModulatedStrokeWidth supports ultra-fine micro tips and smooth pressure curves', () => {
  assert.equal(computeModulatedStrokeWidth(4, 0), 4);
  assert.equal(computeModulatedStrokeWidth(4, 0.5), 4);
  assert.equal(computeModulatedStrokeWidth(4, undefined), 4);
  assert.ok(Math.abs(computeModulatedStrokeWidth(4, 0.25) - 3.6) < 1e-6);
  assert.ok(Math.abs(computeModulatedStrokeWidth(4, 1.0) - 4.8) < 1e-6);
  // Ultra-fine micro tip stays razor-sharp down to MIN_RENDERED_STROKE_PX (0.45px) instead of clamping to 1.2px
  assert.ok(Math.abs(computeModulatedStrokeWidth(0.9, 0.5) - 0.9) < 1e-6);
  assert.equal(computeModulatedStrokeWidth(0.2, 0.1), MIN_RENDERED_STROKE_PX);
});

test('expanded palettes and adjustable tip bounds work for pen, highlighter, and eraser', () => {
  assert.ok(PEN_COLORS.length >= 8);
  assert.ok(HIGHLIGHTER_COLORS.length >= 8);

  assert.equal(clampPenWidth(0.0001), PEN_WIDTH_MIN);
  assert.equal(clampPenWidth(0.05), PEN_WIDTH_MAX);
  assert.equal(clampPenWidth(0.0014), 0.0014);

  assert.equal(clampHighlighterWidth(0.001), HIGHLIGHTER_WIDTH_MIN);
  assert.equal(clampHighlighterWidth(0.1), HIGHLIGHTER_WIDTH_MAX);
  assert.equal(clampHighlighterWidth(0.022), 0.022);

  assert.equal(clampEraserWidth(0.0001), ERASER_WIDTH_MIN);
  assert.equal(clampEraserWidth(0.2), ERASER_WIDTH_MAX);
  assert.equal(clampEraserWidth(0.012), 0.012);

  assert.equal(formatTipSizeMm(0.001), '0.21 mm');
  assert.equal(formatTipSizeMm(0.022), '4.6 mm');
});

test('simplifyStrokePoints preserves sharp micro-corners while removing redundant collinear samples', () => {
  const straight = [
    { x: 0.1, y: 0.1, p: 0.5 },
    { x: 0.2, y: 0.1, p: 0.5 },
    { x: 0.3, y: 0.1, p: 0.5 },
    { x: 0.4, y: 0.1, p: 0.5 },
  ];
  const simplifiedStraight = simplifyStrokePoints(straight, 0.00012, 1.414);
  assert.equal(simplifiedStraight.length, 2);
  assert.deepEqual(simplifiedStraight[0], straight[0]);
  assert.deepEqual(simplifiedStraight[1], straight[3]);

  // Tiny "V" corner (height 0.002) MUST be preserved!
  const microCorner = [
    { x: 0.2, y: 0.2, p: 0.5 },
    { x: 0.201, y: 0.202, p: 0.5 },
    { x: 0.202, y: 0.2, p: 0.5 },
  ];
  const simplifiedCorner = simplifyStrokePoints(microCorner, 0.00012, 1.414);
  assert.equal(simplifiedCorner.length, 3);
});

test('extractCoalescedPointerSamples uses getCoalescedEvents when available and falls back safely', () => {
  const s1 = { clientX: 10, clientY: 20, pressure: 0.4, pointerType: 'pen' };
  const s2 = { clientX: 14, clientY: 24, pressure: 0.6, pointerType: 'pen' };
  const withCoalesced = {
    ...s2,
    getCoalescedEvents: () => [s1, s2],
  };
  assert.deepEqual(extractCoalescedPointerSamples(withCoalesced), [s1, s2]);

  const emptyCoalesced = {
    ...s1,
    getCoalescedEvents: (): Array<typeof s1> => [],
  };
  assert.deepEqual(extractCoalescedPointerSamples(emptyCoalesced), [emptyCoalesced]);

  const noMethod = { clientX: 5, clientY: 8, pressure: 0.5, pointerType: 'mouse' };
  assert.deepEqual(extractCoalescedPointerSamples(noMethod), [noMethod]);
});

test('hitTestStroke detects touches along the full segment for smart stroke erasing', () => {
  const stroke: PdfAnnotationStroke = {
    id: 's1',
    tool: 'highlighter',
    color: '#fde047',
    width: 0.024,
    opacity: 0.42,
    points: [
      { x: 0.1, y: 0.2, p: 0.5 },
      { x: 0.6, y: 0.2, p: 0.5 },
    ],
  };

  // Middle of stroke -> hit!
  assert.equal(hitTestStroke(stroke, 0.35, 0.2, 1.414), true);
  // Slightly above within stroke thickness -> hit!
  assert.equal(hitTestStroke(stroke, 0.35, 0.21, 1.414), true);
  // Far away -> miss!
  assert.equal(hitTestStroke(stroke, 0.35, 0.55, 1.414), false);
  // Beyond right endpoint -> miss!
  assert.equal(hitTestStroke(stroke, 0.8, 0.2, 1.414), false);
});

test('eraseStrokeByCircle splits pen and highlighter strokes cleanly instead of deleting the whole stroke', () => {
  const penStroke: PdfAnnotationStroke = {
    id: 'pen_1',
    tool: 'pen',
    color: '#1d4ed8',
    width: 0.002,
    opacity: 1,
    points: [
      { x: 0.1, y: 0.3, p: 0.5 },
      { x: 0.7, y: 0.3, p: 0.5 },
    ],
  };

  // Erase middle at x=0.4 with radius 0.02 -> should split into 2 surviving halves with a gap!
  const splitPen = eraseStrokeByCircle(penStroke, 0.4, 0.3, 0.02, 1.414);
  assert.equal(splitPen.changed, true);
  assert.equal(splitPen.strokes.length, 2);
  const [leftHalf, rightHalf] = splitPen.strokes;
  assert.equal(leftHalf.points[0].x, 0.1);
  assert.ok(leftHalf.points[leftHalf.points.length - 1].x < 0.39);
  assert.ok(rightHalf.points[0].x > 0.41);
  assert.equal(rightHalf.points[rightHalf.points.length - 1].x, 0.7);
  assert.notEqual(leftHalf.id, rightHalf.id);

  // Trim only right end -> should leave 1 shorter surviving stroke
  const trimmed = eraseStrokeByCircle(penStroke, 0.69, 0.3, 0.025, 1.414);
  assert.equal(trimmed.changed, true);
  assert.equal(trimmed.strokes.length, 1);
  assert.equal(trimmed.strokes[0].points[0].x, 0.1);
  assert.ok(trimmed.strokes[0].points[trimmed.strokes[0].points.length - 1].x < 0.67);

  // Highlighter stroke split cleanly
  const hlStroke: PdfAnnotationStroke = {
    id: 'hl_1',
    tool: 'highlighter',
    color: '#fde047',
    width: 0.022,
    opacity: 0.42,
    points: [
      { x: 0.2, y: 0.5, p: 0.5 },
      { x: 0.8, y: 0.5, p: 0.5 },
    ],
  };
  const splitHl = eraseStrokeByCircle(hlStroke, 0.5, 0.5, 0.015, 1.414);
  assert.equal(splitHl.changed, true);
  assert.equal(splitHl.strokes.length, 2);
  assert.equal(splitHl.strokes[0].tool, 'highlighter');

  // Single-point dot: miss keeps intact, hit removes
  const dotStroke: PdfAnnotationStroke = {
    id: 'dot_1',
    tool: 'pen',
    color: '#111827',
    width: 0.002,
    opacity: 1,
    points: [{ x: 0.5, y: 0.5, p: 0.5 }],
  };
  assert.equal(eraseStrokeByCircle(dotStroke, 0.2, 0.2, 0.01, 1.414).changed, false);
  const dotHit = eraseStrokeByCircle(dotStroke, 0.5, 0.5, 0.01, 1.414);
  assert.equal(dotHit.changed, true);
  assert.equal(dotHit.strokes.length, 0);
});

test('eraseStrokesAlongSegment continuously sweeps across thin strokes during fast drags without skipping', () => {
  const strokes: PdfAnnotationStroke[] = [
    {
      id: 'h_line',
      tool: 'pen',
      color: '#dc2626',
      width: 0.0015,
      opacity: 1,
      points: [
        { x: 0.15, y: 0.4, p: 0.5 },
        { x: 0.85, y: 0.4, p: 0.5 },
      ],
    },
    {
      id: 'untouched',
      tool: 'pen',
      color: '#15803d',
      width: 0.0015,
      opacity: 1,
      points: [
        { x: 0.15, y: 0.8, p: 0.5 },
        { x: 0.85, y: 0.8, p: 0.5 },
      ],
    },
  ];

  // Fast vertical swipe from y=0.25 straight through y=0.40 down to y=0.55 at x=0.5
  const swept = eraseStrokesAlongSegment(strokes, 0.5, 0.25, 0.5, 0.55, 0.014, 1.414);
  assert.equal(swept.changed, true);
  // h_line splits into 2 halves + untouched stays intact = 3 strokes total!
  assert.equal(swept.strokes.length, 3);
  assert.equal(swept.strokes.some((s) => s.id === 'untouched'), true);
});

test('serializePagesToJson and parsePagesJson preserve ultra-micro pen width and 6-decimal precision', () => {
  const pages = {
    '1': [
      {
        id: 'st_1',
        tool: 'pen' as const,
        color: '#15803d',
        width: 0.00045,
        opacity: 0.98,
        points: [
          { x: 0.1234567, y: 0.25, p: 0.6 },
          { x: 0.75, y: 0.25, p: 0.65 },
        ],
      },
    ],
    '2': [],
  };

  const json = serializePagesToJson(pages);
  assert.ok(json.length <= MAX_PAGES_JSON_LENGTH);
  const parsed = parsePagesJson(json);

  // Empty page 2 should be omitted
  assert.equal(parsed['2'], undefined);
  assert.equal(parsed['1'].length, 1);
  assert.equal(parsed['1'][0].width, 0.00045);
  assert.equal(parsed['1'][0].points[0].x, 0.123457);
  assert.deepEqual(parsePagesJson('invalid-json'), {});
});

test('image box geometry clamps, moves, scales centered, and resizes from corners with locked aspect ratio', () => {
  const pageRatio = 1.414;
  // 4:3 diagram (naturalRatio = 0.75)
  const initial = createCenteredImagePlacement(800, 600, pageRatio, { x: 0.5, y: 0.4 });
  assert.ok(initial.width >= 0.3 && initial.width <= 0.4);
  assert.ok(Math.abs(initial.height - (initial.width * 0.75) / pageRatio) < 0.001);
  assert.ok(initial.x >= 0 && initial.x + initial.width <= 1);
  assert.ok(initial.y >= 0 && initial.y + initial.height <= 1);

  // Shrink via SE corner inward: top-left anchor (x, y) MUST stay pinned
  const shrunkSe = resizeImageBoxFromCorner(initial, 'se', -0.15, -0.05, pageRatio);
  assert.ok(shrunkSe.width < initial.width);
  assert.ok(Math.abs(shrunkSe.x - initial.x) < 1e-4);
  assert.ok(Math.abs(shrunkSe.y - initial.y) < 1e-4);
  assert.ok(Math.abs((shrunkSe.height * pageRatio) / shrunkSe.width - 0.75) < 0.002);

  // Shrink via NW corner inward: bottom-right anchor MUST stay pinned
  const origRight = initial.x + initial.width;
  const origBottom = initial.y + initial.height;
  const shrunkNw = resizeImageBoxFromCorner(initial, 'nw', 0.12, 0.05, pageRatio);
  assert.ok(shrunkNw.width < initial.width);
  assert.ok(Math.abs(shrunkNw.x + shrunkNw.width - origRight) < 1e-4);
  assert.ok(Math.abs(shrunkNw.y + shrunkNw.height - origBottom) < 1e-4);

  // Extreme shrink respects MIN_IMAGE_WIDTH_NORM (5% of page width)
  const tiny = resizeImageBoxFromCorner(initial, 'se', -0.9, -0.9, pageRatio);
  assert.equal(tiny.width, MIN_IMAGE_WIDTH_NORM);

  // Centered shrink button (0.8x) keeps center aligned
  const cxBefore = initial.x + initial.width / 2;
  const cyBefore = initial.y + initial.height / 2;
  const centeredSmaller = scaleImageBoxCentered(initial, 0.8, pageRatio);
  assert.ok(centeredSmaller.width < initial.width);
  assert.ok(Math.abs(centeredSmaller.x + centeredSmaller.width / 2 - cxBefore) < 0.001);
  assert.ok(Math.abs(centeredSmaller.y + centeredSmaller.height / 2 - cyBefore) < 0.001);

  // Move clamps cleanly inside [0, 1]
  const movedOffEdge = moveImageBox(initial, 2.0, -2.0, pageRatio);
  assert.ok(Math.abs(movedOffEdge.x + movedOffEdge.width - 1) < 1e-4);
  assert.equal(movedOffEdge.y, 0);

  // clampImageBox guards tall portraits
  const tallClamped = clampImageBox(
    { x: 0.2, y: 0.2, width: 0.9, height: 1.5, naturalRatio: 3.0 },
    pageRatio
  );
  assert.ok(tallClamped.height <= 0.96);
  assert.ok(tallClamped.y + tallClamped.height <= 1);
});

test('serializeAnnotationsPayload and parseAnnotationsPayload round-trip strokes and _images with backwards compatibility', () => {
  const validPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  // Rejects non-image or javascript: data URLs
  assert.equal(
    sanitizeAnnotationImage({
      id: 'bad',
      dataUrl: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      x: 0.1,
      y: 0.1,
      width: 0.3,
      height: 0.2,
      naturalRatio: 1,
    }),
    null
  );

  const pages = {
    '1': [
      {
        id: 'st_1',
        tool: 'pen' as const,
        color: '#1d4ed8',
        width: 0.0015,
        opacity: 1,
        points: [
          { x: 0.1, y: 0.1, p: 0.5 },
          { x: 0.2, y: 0.2, p: 0.5 },
        ],
      },
    ],
  };
  const images: Record<string, PdfAnnotationImage[]> = {
    '1': [
      {
        id: 'img_esquema_1',
        dataUrl: validPngDataUrl,
        x: 0.55,
        y: 0.12,
        width: 0.24,
        height: 0.15,
        naturalRatio: 0.88,
      },
    ],
  };

  const json = serializeAnnotationsPayload(pages, images);
  assert.ok(json.length <= MAX_PAGES_JSON_LENGTH);

  // Legacy stroke-only parser still reads strokes cleanly without breaking on _images
  const legacyParsed = parsePagesJson(json);
  assert.equal(legacyParsed['1'].length, 1);
  assert.equal((legacyParsed as Record<string, unknown>)._images, undefined);

  // Full payload parser recovers both strokes and images
  const full = parseAnnotationsPayload(json);
  assert.equal(full.pages['1'].length, 1);
  assert.equal(full.images['1'].length, 1);
  assert.equal(full.images['1'][0].id, 'img_esquema_1');
  assert.equal(full.images['1'][0].width, 0.24);

  // When there are no images, `_images` key is omitted completely
  const strokesOnlyJson = serializeAnnotationsPayload(pages, {});
  assert.equal(strokesOnlyJson.includes('_images'), false);
});

