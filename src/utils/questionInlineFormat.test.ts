import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  hasInlineFormatMarkup,
  isPendingVisualFormatQuestion,
  mentionsVisualFormat,
  parseInlineFormattedRuns,
  stripInlineFormatTags,
} from './questionInlineFormat';
import { wrapStyledTextLines } from '../lib/paperSimulacroPdf';
import type { StudyQuestion } from '../types/study';

function makeQ(enunciado: string, opciones: [string, string, string]): StudyQuestion {
  return {
    id: 'q_fmt_1',
    bloque: 'TEORIA',
    tema: 1,
    enunciado,
    opciones: [
      { texto: opciones[0], esCorrecta: true },
      { texto: opciones[1], esCorrecta: false },
      { texto: opciones[2], esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: true,
    origen: 'Test',
  };
}

test('mentionsVisualFormat detects visual cues case- and accent-insensitively', () => {
  assert.equal(mentionsVisualFormat('Indique la palabra subrayada en el texto.'), true);
  assert.equal(mentionsVisualFormat('¿Qué significa el término en NEGRITA?'), true);
  assert.equal(mentionsVisualFormat('El vocablo en cursiva hace referencia a:'), true);
  assert.equal(mentionsVisualFormat('Las palabras resaltadas corresponden a:'), true);
  assert.equal(mentionsVisualFormat('La expresión tachada es incorrecta porque:'), true);
  assert.equal(mentionsVisualFormat('Según el art. 17 de la Constitución Española:'), false);
});

test('hasInlineFormatMarkup detects HTML & Markdown formatting without matching blanks', () => {
  assert.equal(hasInlineFormatMarkup('Palabra <u>subrayada</u> aquí'), true);
  assert.equal(hasInlineFormatMarkup('Término <b>clave</b> del artículo'), true);
  assert.equal(hasInlineFormatMarkup('Término <i>latino</i> del precepto'), true);
  assert.equal(hasInlineFormatMarkup('Palabra **en negrita** aquí'), true);
  assert.equal(hasInlineFormatMarkup('Palabra __subrayada__ aquí'), true);
  // Fill-in-the-blank underscores MUST NOT count as inline underline markup
  assert.equal(hasInlineFormatMarkup('Complete el hueco ______ en la frase'), false);
  assert.equal(hasInlineFormatMarkup('Texto normal sin etiquetas'), false);
});

test('isPendingVisualFormatQuestion flags visual-dependent questions lacking markup', () => {
  const broken = makeQ('Indique el significado de la palabra subrayada en el párrafo siguiente.', [
    'Competencia estatal',
    'Competencia autonómica',
    'Competencia municipal',
  ]);
  assert.equal(isPendingVisualFormatQuestion(broken), true);

  const validWithU = makeQ('Indique el significado de la palabra <u>subrayada</u> en el párrafo.', [
    'Competencia estatal',
    'Competencia autonómica',
    'Competencia municipal',
  ]);
  assert.equal(isPendingVisualFormatQuestion(validWithU), false);

  const validInOption = makeQ('¿En qué opción aparece correctamente el término en negrita?', [
    'El **habeas corpus** protege la libertad',
    'El amparo ordinario',
    'La cuestión de inconstitucionalidad',
  ]);
  assert.equal(isPendingVisualFormatQuestion(validInOption), false);

  const blankOnly = makeQ('Complete la palabra subrayada en el hueco ______. ', [
    'Opción A',
    'Opción B',
    'Opción C',
  ]);
  assert.equal(isPendingVisualFormatQuestion(blankOnly), true);
});

test('parseInlineFormattedRuns parses nested HTML, markdown, and preserves blanks safely', () => {
  const runs = parseInlineFormattedRuns('El <b><u>derecho</u></b> y <i>deber</i> **esencial** con __subrayado__ y ______');
  assert.deepEqual(runs, [
    { text: 'El ' },
    { text: 'derecho', bold: true, underline: true },
    { text: ' y ' },
    { text: 'deber', italic: true },
    { text: ' ' },
    { text: 'esencial', bold: true },
    { text: ' con ' },
    { text: 'subrayado', underline: true },
    { text: ' y ______' },
  ]);

  // XSS payloads are treated as plain literal text, never executable HTML
  const xss = parseInlineFormattedRuns('<script>alert(1)</script> <u>seguro</u>');
  assert.equal(xss[0].text, '<script>alert(1)</script> ');
  assert.deepEqual(xss[1], { text: 'seguro', underline: true });
});

test('stripInlineFormatTags removes markup while keeping visible text intact', () => {
  assert.equal(
    stripInlineFormatTags('El <u>artículo 17</u> y **detención** en <i>flagrante</i>'),
    'El artículo 17 y detención en flagrante'
  );
});

test('wrapStyledTextLines preserves styles and punctuation across PDF line wraps', async () => {
  const doc = await PDFDocument.create();
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
  };

  const lines = wrapStyledTextLines(
    'Señale la palabra <u>subrayada</u>, el término **en negrita** y la locución <i>in dubio pro reo</i>.',
    fonts,
    10.6,
    240
  );
  assert.ok(lines.length >= 2, 'Should wrap onto multiple lines for narrow width');
  const flat = lines.flat();
  assert.ok(flat.some((s) => s.underline && s.text.includes('subrayada')));
  assert.ok(flat.some((s) => s.bold && s.text.includes('negrita')));
  assert.ok(flat.some((s) => s.italic && s.text.includes('dubio')));
});
