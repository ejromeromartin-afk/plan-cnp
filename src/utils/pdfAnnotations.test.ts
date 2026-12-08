import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendNormalizedPoint,
  hitTestStroke,
  MAX_PAGES_JSON_LENGTH,
  normalizePressure,
  parsePagesJson,
  roundNormCoord,
  sanitizeAnnotationDocId,
  serializePagesToJson,
  shouldAcceptPointerForDrawing,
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

test('roundNormCoord clamps to [0, 1] and rounds strictly to 4 decimals', () => {
  assert.equal(roundNormCoord(-0.2), 0);
  assert.equal(roundNormCoord(1.5), 1);
  assert.equal(roundNormCoord(0.123456), 0.1235);
  assert.equal(roundNormCoord(0.5), 0.5);
  assert.equal(roundNormCoord(Number.NaN), 0);
});

test('appendNormalizedPoint normalizes coordinates, pressure, and deduplicates micro-jitter', () => {
  let pts = appendNormalizedPoint([], 100, 200, 500, 1000, 0.734, 'pen');
  assert.equal(pts.length, 1);
  assert.deepEqual(pts[0], { x: 0.2, y: 0.2, p: 0.73 });

  // Micro-movement < 0.0016 should be skipped
  pts = appendNormalizedPoint(pts, 100.2, 200.2, 500, 1000, 0.74, 'pen');
  assert.equal(pts.length, 1);

  // Real movement should be appended
  pts = appendNormalizedPoint(pts, 250, 500, 500, 1000, 0.85, 'pen');
  assert.equal(pts.length, 2);
  assert.deepEqual(pts[1], { x: 0.5, y: 0.5, p: 0.85 });

  assert.equal(normalizePressure(0, 'touch'), 0.5);
  assert.equal(normalizePressure(1.4, 'pen'), 1);
});

test('shouldAcceptPointerForDrawing enforces palm rejection in pen_only mode and allows touch/mouse when toggled', () => {
  // Read-only mode rejects everything
  assert.equal(shouldAcceptPointerForDrawing('pen', 'pen_only', false), false);
  assert.equal(shouldAcceptPointerForDrawing('mouse', 'all', false), false);

  // Default pen_only mode: ONLY stylus draws; touch/palm and mouse do not stain PDF
  assert.equal(shouldAcceptPointerForDrawing('pen', 'pen_only', true), true);
  assert.equal(shouldAcceptPointerForDrawing('touch', 'pen_only', true), false);
  assert.equal(shouldAcceptPointerForDrawing('mouse', 'pen_only', true), false);

  // Optional "Permitir dedo/ratón" mode accepts pen, touch, and mouse
  assert.equal(shouldAcceptPointerForDrawing('pen', 'all', true), true);
  assert.equal(shouldAcceptPointerForDrawing('touch', 'all', true), true);
  assert.equal(shouldAcceptPointerForDrawing('mouse', 'all', true), true);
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

test('serializePagesToJson and parsePagesJson round-trip cleanly and enforce Firestore size cap', () => {
  const pages = {
    '1': [
      {
        id: 'st_1',
        tool: 'highlighter' as const,
        color: '#fde047',
        width: 0.024,
        opacity: 0.42,
        points: [
          { x: 0.123456, y: 0.25, p: 0.6 },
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
  assert.equal(parsed['1'][0].points[0].x, 0.1235);
  assert.deepEqual(parsePagesJson('invalid-json'), {});
});
