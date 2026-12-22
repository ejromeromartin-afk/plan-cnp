import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  computeCoverEmbedRect,
  computeCoverTitleBaselineY,
  resolveCustomCoverTitle,
  sanitizeCustomCoverStamp,
  validateCustomCoverPdfBytes,
} from './customCoverPdf';
import { buildPaperSimulacroPack } from './paperSimulacroBuilder';
import { generatePaperSimulacroPdf } from '../lib/paperSimulacroPdf';
import type { StudyQuestion, StudyStateData } from '../types/study';
import { A4_HEIGHT_PT, A4_WIDTH_PT } from './officialA9Layout';

const EMPTY_STATE: StudyStateData = {
  cutoff: 5,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

function makeSampleQuestions(count: number): StudyQuestion[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `cov_q_${n}`,
      bloque: 'TEORIA',
      tema: ((idx % 45) + 1),
      enunciado: `Según la normativa española vigente, ¿cuál es el principio aplicable en el supuesto número ${n}?`,
      opciones: [
        { texto: `Principio jurídico válido para el caso ${n}.`, esCorrecta: idx % 3 === 0 },
        { texto: `Regla alternativa secundaria del caso ${n}.`, esCorrecta: idx % 3 === 1 },
        { texto: `Excepción procedimental del caso ${n}.`, esCorrecta: idx % 3 === 2 },
      ],
      retroalimentacion: `Referencia legal del tema ${(idx % 45) + 1}.`,
      permitirBarajado: true,
      actualizadaBOE: true,
      origen: 'drive',
    };
  });
}

async function createSampleCoverPdfBytes(markerText: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(markerText, {
    x: 90,
    y: 720,
    size: 18,
    font,
    color: rgb(0, 0, 0),
  });
  return doc.save();
}

test('computeCoverEmbedRect preserves aspect ratio and centers inside A4', () => {
  const a4 = computeCoverEmbedRect(595.28, 841.89, 595.28, 841.89);
  assert.equal(Math.round(a4.x), 0);
  assert.equal(Math.round(a4.y), 0);
  assert.ok(Math.abs(a4.width - 595.28) < 0.01);

  // Landscape cover fits width and centers vertically
  const landscape = computeCoverEmbedRect(800, 400, 600, 800);
  assert.equal(landscape.width, 600);
  assert.equal(landscape.height, 300);
  assert.equal(landscape.x, 0);
  assert.equal(landscape.y, 250);
});

test('sanitizeCustomCoverStamp and computeCoverTitleBaselineY stay within safe bounds', () => {
  const clamped = sanitizeCustomCoverStamp({ yPercent: 2, fontSize: 99, titlePrefix: '  Simulacro # ' });
  assert.equal(clamped.yPercent, 8);
  assert.equal(clamped.fontSize, 42);
  assert.equal(clamped.titlePrefix, '  Simulacro # ');

  const topY = computeCoverTitleBaselineY(15, 22, A4_HEIGHT_PT);
  const bottomY = computeCoverTitleBaselineY(80, 22, A4_HEIGHT_PT);
  assert.ok(topY > bottomY, 'smaller yPercent (near top) must yield higher PDF bottom-up Y');
  assert.ok(topY < A4_HEIGHT_PT && bottomY > 0);
});

test('resolveCustomCoverTitle formats custom prefixes cleanly or defaults to examCode', () => {
  assert.equal(resolveCustomCoverTitle('Edupol sim-4', 4, ''), 'Edupol sim-4');
  assert.equal(resolveCustomCoverTitle('Edupol sim-4', 4, 'Simulacro Oficial #'), 'Simulacro Oficial #4');
  assert.equal(resolveCustomCoverTitle('Edupol sim-4', 4, 'Simulacro'), 'Simulacro 4');
  assert.equal(resolveCustomCoverTitle('Edupol sim-4', 4, 'CNP-'), 'CNP-4');
});

test('validateCustomCoverPdfBytes accepts real PDF and rejects invalid files', async () => {
  const validBytes = await createSampleCoverPdfBytes('PORTADA VALIDA');
  const okRes = await validateCustomCoverPdfBytes(validBytes);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.pageCount, 1);
  assert.ok(Math.abs(okRes.pageWidth - A4_WIDTH_PT) < 1);

  const invalidRes = await validateCustomCoverPdfBytes(new Uint8Array([1, 2, 3, 4, 5, 6]));
  assert.equal(invalidRes.ok, false);
  assert.ok(invalidRes.error && invalidRes.error.length > 0);
});

test('generatePaperSimulacroPdf embeds custom cover PDF and stamps ONLY the simulacro name on Page 1', async () => {
  const coverBytes = await createSampleCoverPdfBytes('MI PORTADA ACADEMIA PERSONALIZADA');
  const questions = makeSampleQuestions(100);
  const pack = buildPaperSimulacroPack(questions, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 7,
  });

  const generated = await generatePaperSimulacroPdf(pack, {
    coverTemplateBytes: coverBytes,
    customCoverStamp: { yPercent: 50, fontSize: 24, titlePrefix: '' },
  });

  assert.equal(generated.usedCustomCover, true);
  assert.ok(generated.pageCount >= 4);

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({ data: generated.pdfBytes, useSystemFonts: true });
  const doc = await loadingTask.promise;
  const page1 = await doc.getPage(1);
  const tc1 = await page1.getTextContent();
  const page1Text = tc1.items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ');

  assert.ok(
    page1Text.includes('MI PORTADA ACADEMIA PERSONALIZADA'),
    `Page 1 must contain uploaded cover content, got: ${page1Text}`
  );
  assert.ok(
    page1Text.includes('Edupol sim-7'),
    `Page 1 must contain stamped simulacro name, got: ${page1Text}`
  );
  assert.equal(
    page1Text.includes('44ª PROMOCIÓN'),
    false,
    'Page 1 must NOT include default official cover boilerplate'
  );
  assert.equal(
    page1Text.includes('NO PASE LA PÁGINA'),
    false,
    'Page 1 must NOT include default cover footer text'
  );
  assert.equal(
    page1Text.includes('MODELO A'),
    false,
    'Page 1 must NOT stamp extra model boxes when using custom cover'
  );

  // Page 2 must still contain questions
  const page2 = await doc.getPage(2);
  const tc2 = await page2.getTextContent();
  const page2Text = tc2.items.map((item) => ('str' in item ? item.str : '')).join(' ');
  assert.ok(page2Text.includes('1.'), 'Page 2 must start the question booklet');

  await loadingTask.destroy();
});
