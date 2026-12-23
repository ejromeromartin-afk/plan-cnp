import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCorrectOptionIndex,
  resolveFallbackTema,
  sanitizeImportedBankQuestions,
} from './bankPdfImport';
import { getCorrectOptionIndex } from './studyQuestionV2';

test('resolveFallbackTema honors explicit topic or detects topic from filename and returns 0 when absent', () => {
  assert.equal(resolveFallbackTema(12, 'simulacro_general.pdf'), 12);
  assert.equal(resolveFallbackTema(null, 'TEMA 4 .pdf'), 4);
  assert.equal(resolveFallbackTema(undefined, 'Test_T15_Infraestructuras.pdf'), 15);
  assert.equal(resolveFallbackTema(null, 'banco_general.pdf'), 0);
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

test('sanitizeImportedBankQuestions preserves Priority 1 tags, applies Priority 2 deterministic rules, and never defaults to Tema 1', () => {
  const out = sanitizeImportedBankQuestions({
    fallbackTema: 0,
    sourceLabel: 'PDF Test',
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
        enunciado: 'Conforme a la Ley 4/2015 del Estatuto de la Víctima del delito, ¿qué derecho asiste a la víctima?',
        opciones: ['Derecho de información y protección', 'Ninguno', 'Solo indemnización civil'],
        correcta: 0,
      },
      {
        enunciado: 'Pregunta genérica sin pista normativa suficiente sobre un supuesto indeterminado.',
        opciones: ['Primera opción', 'Segunda opción', 'Tercera opción'],
        correcta: 1,
      },
    ],
  });

  assert.equal(out.length, 3);
  assert.equal(out[0].bloque, 'TEORIA');
  assert.equal(out[0].tema, 4);
  assert.equal(out[0].topicNumber, 4);
  assert.equal(getCorrectOptionIndex(out[0].opciones), 0);
  assert.equal(out[0].origen, 'PDF Test');
  // Priority 2 deterministic disambiguation: Ley 4/2015 Estatuto de la Víctima -> Tema 22
  assert.equal(out[1].tema, 22);
  assert.equal(out[1].topicNumber, 22);
  // Uncertain question with no explicit topic -> 0 (Sin clasificar), NEVER 1
  assert.equal(out[2].tema, 0);
  assert.equal(out[2].topicNumber, 0);
});
