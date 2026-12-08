import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDraftFechaAnalisis,
  normalizeExternalExamDraft,
  parseDraftPreguntasJson,
  sortPendingExamDrafts,
  type ExternalExamDraft,
} from './examDraftInbox.ts';
import { CURRENT_AUDIT_VERSION, type StudyQuestion } from '../types/study.ts';

function makeBankQuestion(id: string, enunciado: string): StudyQuestion {
  return {
    id,
    bloque: 'TEORIA',
    tema: 1,
    enunciado,
    opciones: [
      { texto: 'Opción A', esCorrecta: true },
      { texto: 'Opción B', esCorrecta: false },
      { texto: 'Opción C', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Art. 1 CE.',
    actualizadaBOE: false,
    origen: 'Banco base',
    ts: 1700000000000,
  };
}

test('normalizeExternalExamDraft handles ISO strings, Firestore-like timestamps, and resumen defaults', () => {
  const fromIso = normalizeExternalExamDraft('draft_1', {
    fileId: '1AbC_driveFileId',
    nombreArchivo: 'Simulacro_CNP_01.pdf',
    estado: 'LISTO_PARA_REVISION',
    fechaAnalisis: '2026-06-15T09:45:00.000Z',
    resumen: { total: 3, verdes: 1, amarillas: 1, rojas: 1 },
    preguntasJson: '[]',
  });

  assert.ok(fromIso);
  assert.equal(fromIso.id, 'draft_1');
  assert.equal(fromIso.fileId, '1AbC_driveFileId');
  assert.equal(fromIso.nombreArchivo, 'Simulacro_CNP_01.pdf');
  assert.equal(fromIso.estado, 'LISTO_PARA_REVISION');
  assert.equal(fromIso.resumen.total, 3);
  assert.equal(fromIso.resumen.verdes, 1);
  assert.equal(fromIso.resumen.amarillas, 1);
  assert.equal(fromIso.resumen.rojas, 1);

  const fromTimestamp = normalizeExternalExamDraft('draft_2', {
    fileId: 'drive_2',
    nombreArchivo: 'Tema_10_Test.pdf',
    estado: 'IMPORTADO',
    fechaAnalisis: { toDate: () => new Date('2026-06-16T11:30:00.000Z') },
    resumen: { verdes: 4, amarillas: 2, rojas: 0 },
    preguntasJson: [],
  });

  assert.ok(fromTimestamp);
  assert.equal(fromTimestamp.estado, 'IMPORTADO');
  assert.equal(fromTimestamp.fechaAnalisis, '2026-06-16T11:30:00.000Z');
  assert.equal(fromTimestamp.resumen.total, 6);
  assert.equal(fromTimestamp.preguntasJson, '[]');
});

test('sortPendingExamDrafts filters only LISTO_PARA_REVISION and orders newest first', () => {
  const drafts: ExternalExamDraft[] = [
    {
      id: 'old',
      fileId: 'f1',
      nombreArchivo: 'Viejo.pdf',
      estado: 'LISTO_PARA_REVISION',
      fechaAnalisis: '2026-06-10T08:00:00.000Z',
      resumen: { total: 5, verdes: 5, amarillas: 0, rojas: 0 },
      preguntasJson: '[]',
    },
    {
      id: 'imported',
      fileId: 'f2',
      nombreArchivo: 'Importado.pdf',
      estado: 'IMPORTADO',
      fechaAnalisis: '2026-06-20T08:00:00.000Z',
      resumen: { total: 5, verdes: 5, amarillas: 0, rojas: 0 },
      preguntasJson: '[]',
    },
    {
      id: 'new',
      fileId: 'f3',
      nombreArchivo: 'Nuevo.pdf',
      estado: 'LISTO_PARA_REVISION',
      fechaAnalisis: '2026-06-18T14:00:00.000Z',
      resumen: { total: 10, verdes: 8, amarillas: 1, rojas: 1 },
      preguntasJson: '[]',
    },
    {
      id: 'discarded',
      fileId: 'f4',
      nombreArchivo: 'Descartado.pdf',
      estado: 'DESCARTADO',
      fechaAnalisis: '2026-06-19T14:00:00.000Z',
      resumen: { total: 2, verdes: 0, amarillas: 0, rojas: 2 },
      preguntasJson: '[]',
    },
  ];

  const pending = sortPendingExamDrafts(drafts);
  assert.deepEqual(
    pending.map((d) => d.id),
    ['new', 'old']
  );
});

test('parseDraftPreguntasJson parses audited array, classifies green/yellow/red, detects duplicates, and stamps 2026-v2', () => {
  const existingBank = [
    makeBankQuestion(
      'q_existing_1',
      '¿Cuál es la forma política del Estado español según la Constitución?'
    ),
  ];

  const payload = [
    {
      bloque: 'TEORIA',
      tema: 2,
      enunciado: '¿Cuántos miembros componen el Tribunal Constitucional español?',
      opciones: [
        { texto: '12 miembros', esCorrecta: true },
        { texto: '15 miembros', esCorrecta: false },
        { texto: '20 miembros', esCorrecta: false },
      ],
      retroalimentacion: 'Art. 159.1 CE: El Tribunal Constitucional se compone de 12 miembros.',
      actualizadaBOE: false,
      anulable: false,
    },
    {
      bloque: 'TEORIA',
      tema: 1,
      enunciado: '¿Cuál es el plazo máximo de detención preventiva según la Constitución?',
      opciones: ['24 horas', '48 horas', '72 horas'],
      correcta: 2,
      pdfOriginalCorrecta: 1,
      respuestaCorregida: true,
      motivoCambioRespuesta: 'Art. 17.2 CE fija un máximo de 72 horas.',
      retroalimentacion: 'Art. 17.2 CE: máximo 72 horas.',
      actualizadaBOE: true,
      notaActualizacion: 'Verificado BOE 2026.',
      anulable: false,
    },
    {
      bloque: 'TEORIA',
      tema: 4,
      enunciado: 'Pregunta con dos respuestas válidas que debe marcarse anulable.',
      opciones: [
        { texto: 'Opción cierta 1', esCorrecta: true },
        { texto: 'Opción cierta 2', esCorrecta: false },
        { texto: 'Opción falsa', esCorrecta: false },
      ],
      retroalimentacion: 'Dos literales correctos.',
      actualizadaBOE: false,
      anulable: true,
      motivoAnulable: 'Tanto a) como b) son correctas.',
    },
    {
      bloque: 'TEORIA',
      tema: 1,
      enunciado: '¿Cuál es la forma política del Estado español según la Constitución?',
      opciones: [
        { texto: 'Monarquía parlamentaria', esCorrecta: true },
        { texto: 'República federal', esCorrecta: false },
        { texto: 'Estado confederado', esCorrecta: false },
      ],
      retroalimentacion: 'Art. 1.3 CE.',
      actualizadaBOE: false,
      anulable: false,
    },
  ];

  const res = parseDraftPreguntasJson({
    preguntasJson: JSON.stringify(payload),
    sourceFileName: 'Simulacro_Worker_01.pdf',
    existingBank,
  });

  assert.equal(res.parseError, undefined);
  assert.equal(res.items.length, 4);

  // 1st: Verde, selected, stamped 2026-v2
  assert.equal(res.items[0].status, 'verde');
  assert.equal(res.items[0].selected, true);
  assert.equal(res.items[0].question.auditVersion, CURRENT_AUDIT_VERSION);

  // 2nd: Amarilla (RESPUESTA_CORREGIDA + ACTUALIZADA_BOE), selected
  assert.equal(res.items[1].status, 'amarilla');
  assert.equal(res.items[1].selected, true);
  assert.ok(res.items[1].flags.includes('RESPUESTA_CORREGIDA'));
  assert.ok(res.items[1].flags.includes('ACTUALIZADA_BOE'));
  assert.equal(res.items[1].question.auditVersion, CURRENT_AUDIT_VERSION);

  // 3rd: Roja (ANULABLE), unchecked by default
  assert.equal(res.items[2].status, 'roja');
  assert.equal(res.items[2].selected, false);
  assert.ok(res.items[2].flags.includes('ANULABLE'));

  // 4th: Roja (DUPLICADA against existingBank), unchecked by default
  assert.equal(res.items[3].status, 'roja');
  assert.equal(res.items[3].selected, false);
  assert.ok(res.items[3].flags.includes('DUPLICADA'));
  assert.equal(res.items[3].duplicateMatchId, 'q_existing_1');
});

test('parseDraftPreguntasJson supports fenced markdown JSON, wrapper objects, pre-staged items, and invalid JSON errors', () => {
  const fencedWrapped = '```json\n' +
    JSON.stringify({
      preguntas: [
        {
          question: {
            bloque: 'TEORIA',
            tema: 10,
            enunciado: '¿Qué principio rige la actuación de las Fuerzas y Cuerpos de Seguridad?',
            opciones: [
              { texto: 'Congruencia, oportunidad y proporcionalidad', esCorrecta: true },
              { texto: 'Arbitrariedad y sigilo', esCorrecta: false },
              { texto: 'Discrecionalidad absoluta', esCorrecta: false },
            ],
            retroalimentacion: 'Art. 5.2.c LO 2/1986.',
            actualizadaBOE: false,
          },
          anulable: false,
        },
      ],
    }) +
    '\n```';

  const ok = parseDraftPreguntasJson({
    preguntasJson: fencedWrapped,
    sourceFileName: 'Tema10.pdf',
    existingBank: [],
  });
  assert.equal(ok.parseError, undefined);
  assert.equal(ok.items.length, 1);
  assert.equal(ok.items[0].status, 'verde');
  assert.equal(ok.items[0].question.tema, 10);
  assert.equal(ok.items[0].question.auditVersion, CURRENT_AUDIT_VERSION);

  const bad = parseDraftPreguntasJson({
    preguntasJson: '{ invalid json',
    sourceFileName: 'Corrupto.pdf',
    existingBank: [],
  });
  assert.equal(bad.items.length, 0);
  assert.ok(bad.parseError && bad.parseError.includes('JSON'));

  assert.equal(formatDraftFechaAnalisis(''), 'Reciente');
  assert.ok(formatDraftFechaAnalisis('2026-06-15T09:45:00.000Z').includes('·'));
});
