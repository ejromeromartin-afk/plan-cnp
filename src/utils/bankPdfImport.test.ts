import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCorrectOptionIndex,
  resolveFallbackTema,
  sanitizeImportedBankQuestions,
} from './bankPdfImport';
import { getCorrectOptionIndex } from './studyQuestionV2';

test('resolveFallbackTema honors explicit topic or detects topic from filename', () => {
  assert.equal(resolveFallbackTema(12, 'simulacro_general.pdf'), 12);
  assert.equal(resolveFallbackTema(null, 'TEMA 4 .pdf'), 4);
  assert.equal(resolveFallbackTema(undefined, 'Test_T15_Infraestructuras.pdf'), 15);
  assert.equal(resolveFallbackTema(null, 'banco_general.pdf'), 1);
});

test('parseCorrectOptionIndex supports numeric and letter answer keys', () => {
  assert.equal(parseCorrectOptionIndex(0), 0);
  assert.equal(parseCorrectOptionIndex(1), 1);
  assert.equal(parseCorrectOptionIndex(2), 2);
  assert.equal(parseCorrectOptionIndex('a'), 0);
  assert.equal(parseCorrectOptionIndex('B'), 1);
  assert.equal(parseCorrectOptionIndex(' c '), 2);
  assert.equal(parseCorrectOptionIndex(undefined), 0);
});

test('sanitizeImportedBankQuestions filters invalid rows and normalizes valid ones to Schema v2', () => {
  const out = sanitizeImportedBankQuestions({
    fallbackTema: 6,
    sourceLabel: 'PDF Test T6',
    rawQuestions: [
      {
        tema: 4,
        enunciado: '¿Cuál es el órgano ejecutivo de la Unión Europea?',
        opcionA: 'Comisión Europea',
        opcionB: 'Parlamento Europeo',
        opcionC: 'Tribunal de Cuentas',
        correcta: 'A',
        ref: 'Art. 17 TUE',
        exp: 'La Comisión promueve el interés general de la Unión.',
      },
      {
        enunciado: 'Demasiado corta',
        opcionA: 'A',
        opcionB: '',
        opcionC: 'C',
      },
      {
        tema: 99,
        enunciado: 'Según el TREBEP, los funcionarios de carrera se rigen por:',
        opciones: ['Derecho Administrativo', 'Derecho Mercantil', 'Derecho Civil'],
        correcta: 0,
      },
    ],
  });

  assert.equal(out.length, 2);
  assert.equal(out[0].bloque, 'TEORIA');
  assert.equal(out[0].tema, 4);
  assert.equal(getCorrectOptionIndex(out[0].opciones), 0);
  assert.equal(out[0].origen, 'PDF Test T6');
  assert.equal(out[1].tema, 6);
  assert.deepEqual(
    out[1].opciones.map((o) => o.texto),
    ['Derecho Administrativo', 'Derecho Mercantil', 'Derecho Civil']
  );
});
