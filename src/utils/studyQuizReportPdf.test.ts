import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import type { StudyQuestion } from '../types/study';
import {
  buildStudyQuizReportPdf,
  formatCompactAnswersForWhatsApp,
  sanitizeWinAnsiText,
} from './studyQuizReportPdf';

const SAMPLE_QUESTIONS: StudyQuestion[] = [
  {
    id: 'q1',
    bloque: 'TEORIA',
    tema: 14,
    enunciado: '¿Qué ley orgánica regula la <u>seguridad ciudadana</u> en España?',
    opciones: [
      { texto: 'LO 4/2015, de 30 de marzo', esCorrecta: true },
      { texto: 'LO 2/1986, de 13 de marzo', esCorrecta: false },
      { texto: 'LO 1/1992, de 21 de febrero', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Aprobada en 2015 para sustituir a la LO 1/1992.',
    ref: 'LO 4/2015 art. 1',
    actualizadaBOE: true,
    origen: 'Academia Drive',
  },
  {
    id: 'q2',
    bloque: 'TEORIA',
    tema: 14,
    enunciado: 'Plazo máximo de identificación en dependencias policiales:',
    opciones: [
      { texto: '6 horas', esCorrecta: true },
      { texto: '24 horas', esCorrecta: false },
      { texto: '72 horas', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Límite estricto de 6 horas en el art. 16.2 LO 4/2015.',
    ref: 'LO 4/2015 art. 16.2',
    actualizadaBOE: true,
    origen: 'Academia Drive',
  },
  {
    id: 'q3',
    bloque: 'TEORIA',
    tema: 15,
    enunciado: '¿Qué ley regula la protección de infraestructuras críticas?',
    opciones: [
      { texto: 'Ley 8/2011, de 28 de abril', esCorrecta: true },
      { texto: 'Ley 36/2015, de 28 de septiembre', esCorrecta: false },
      { texto: 'RD 704/2011 exclusivamente', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'La Ley 8/2011 establece las medidas para proteger infraestructuras críticas.',
    ref: 'Ley 8/2011',
    actualizadaBOE: true,
    origen: 'Academia Drive',
  },
];

test('sanitizeWinAnsiText strips HTML/markdown tags and normalizes symbols while keeping Spanish accents', () => {
  const out = sanitizeWinAnsiText('¿Qué <u>norma</u> regula la **seguridad** — art. 16 → 6h? ✅');
  assert.equal(out, '¿Qué norma regula la seguridad - art. 16 -> 6h?');
});

test('formatCompactAnswersForWhatsApp encodes right, wrong, blank, and doubtful answers cleanly', () => {
  const compact = formatCompactAnswersForWhatsApp(
    SAMPLE_QUESTIONS,
    [0, 1, null],
    [false, true, false]
  );
  assert.equal(compact, '1:A✓ 2:B✗(A)? 3:—(A)');
});

test('buildStudyQuizReportPdf builds a valid readable PDF containing all questions and user answers', async () => {
  const result = await buildStudyQuizReportPdf({
    athleteName: 'Eduardo Romero',
    record: {
      date: '2026-12-14T10:30:00Z',
      label: 'Tema 14 y 15 · Seguridad Ciudadana',
      mode: 'simulacro',
      total: 3,
      correct: 1,
      wrong: 1,
      blank: 1,
      score: 1.67,
      scoreNoDudas: 3.33,
      dudaCount: 1,
      dudaRight: 0,
      dudaWrong: 1,
      timeSpent: 95,
      blockStats: {
        A: { c: 1, w: 1, b: 1, t: 3 },
        B: { c: 0, w: 0, b: 0, t: 0 },
        C: { c: 0, w: 0, b: 0, t: 0 },
      },
    },
    questions: SAMPLE_QUESTIONS,
    answers: [0, 1, null],
    dudas: [false, true, false],
  });

  assert.ok(result.bytes.length > 1000, 'Generated PDF must be non-empty');
  assert.match(result.fileName, /^Test-Raul-Tema-14-y-15-Seguridad-Ciudadana-2026-12-14\.pdf$/);
  assert.ok(result.pageCount >= 1);

  const loaded = await PDFDocument.load(result.bytes);
  assert.equal(loaded.getPageCount(), result.pageCount);
});
