import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAiVerificationVerdicts,
  filterAndSanitizeQuestions,
  hasPositionalOptionReference,
  sanitizeOptionText,
  sanitizeQuestionStem,
} from './simulacroQualityFilter.ts';
import type { StudyQuestion, StudyQuestionOption } from '../types/study.ts';
import { getCorrectOptionIndex } from './studyQuestionV2.ts';

function mkQ(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  const defaultOpts: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
    { texto: '48 horas.', esCorrecta: false },
    { texto: '72 horas.', esCorrecta: true },
    { texto: '24 horas.', esCorrecta: false },
  ];
  return {
    id: overrides.id || 'q_1',
    bloque: overrides.bloque ?? 'TEORIA',
    tema: overrides.tema !== undefined ? overrides.tema : 2,
    enunciado: overrides.enunciado ?? 'Según el art. 17.2 CE, la detención preventiva durará como máximo:',
    opciones: overrides.opciones ?? defaultOpts,
    permitirBarajado: overrides.permitirBarajado ?? true,
    retroalimentacion: overrides.retroalimentacion ?? 'Art. 17.2 CE — Máximo 72 horas.',
    actualizadaBOE: overrides.actualizadaBOE ?? true,
    origen: overrides.origen ?? 'Test',
    ts: overrides.ts ?? 1700000000000,
  };
}

test('sanitizes stray question numbers, double option prefixes, and OCR hyphenation', () => {
  assert.equal(
    sanitizeQuestionStem('42.- Según la Constitu- ción Española, ¿qué órgano dicta leyes?'),
    'Según la Constitución Española, ¿qué órgano dicta leyes?'
  );
  assert.equal(sanitizeOptionText('a) Las Cortes Generales.'), 'Las Cortes Generales.');
  assert.equal(sanitizeOptionText('B. El Tribunal Supremo.'), 'El Tribunal Supremo.');
});

test('detects positional option references so they are never shuffled into nonsense', () => {
  assert.equal(
    hasPositionalOptionReference(['Opción uno', 'Opción dos', 'Todas las anteriores son correctas.']),
    true
  );
  assert.equal(
    hasPositionalOptionReference(['Opción uno', 'Opción dos', 'a) y b) son correctas.']),
    true
  );
  assert.equal(
    hasPositionalOptionReference(['Opción uno', 'Opción dos', 'Ninguna de las anteriores.']),
    true
  );
  assert.equal(
    hasPositionalOptionReference(['10 años.', '5 años.', '2 años.']),
    false
  );
});

test('filterAndSanitizeQuestions rejects duplicate options, short stems, OCR corruption, and duplicates', () => {
  const input: StudyQuestion[] = [
    mkQ({
      id: 'valid_clean',
      enunciado: '15. ¿Cuál es el plazo máximo de detención preventiva según la CE?',
      opciones: [
        { texto: 'a) 72 horas.', esCorrecta: true },
        { texto: 'b) 48 horas.', esCorrecta: false },
        { texto: 'c) 24 horas.', esCorrecta: false },
      ],
    }),
    // Exact duplicate stem (even with different punctuation/accents)
    mkQ({
      id: 'dup_stem',
      enunciado: 'Cual es el plazo maximo de detencion preventiva segun la CE',
      opciones: [
        { texto: '72 horas.', esCorrecta: true },
        { texto: '48 horas.', esCorrecta: false },
        { texto: '24 horas.', esCorrecta: false },
      ],
    }),
    // Duplicate options inside the same question
    mkQ({
      id: 'dup_opts',
      enunciado: 'Pregunta con dos opciones iguales que provoca ambigüedad:',
      opciones: [
        { texto: 'Ley Orgánica 2/1986', esCorrecta: true },
        { texto: 'Ley Orgánica 2/1986.', esCorrecta: false },
        { texto: 'Ley 40/2015', esCorrecta: false },
      ],
    }),
    // Too short
    mkQ({
      id: 'too_short',
      enunciado: '¿Plazo?',
    }),
    // Visual figure dependency
    mkQ({
      id: 'visual_dep',
      enunciado: 'Como se observa en la figura siguiente, indique la señal correcta:',
    }),
    // OCR corruption
    mkQ({
      id: 'corrupt_ocr',
      enunciado: 'Según el artículo 14 [ilegible] de la normativa vigente:',
    }),
  ];

  const result = filterAndSanitizeQuestions(input);
  assert.equal(result.cleanQuestions.length, 1);
  assert.equal(result.cleanQuestions[0].id, 'valid_clean');
  assert.equal(result.cleanQuestions[0].enunciado, '¿Cuál es el plazo máximo de detención preventiva según la CE?');
  assert.deepEqual(
    result.cleanQuestions[0].opciones.map((o) => o.texto),
    ['72 horas.', '48 horas.', '24 horas.']
  );
  assert.equal(getCorrectOptionIndex(result.cleanQuestions[0].opciones), 0);
  assert.equal(result.autoSanitizedCount, 1);
  assert.equal(result.duplicatesRemovedCount, 1);
  assert.equal(result.rejectedCount, 4);
});

test('applyAiVerificationVerdicts applies valid fixes and replaces rejected questions from reserve', () => {
  const q1 = mkQ({
    id: 'q1',
    enunciado: '¿Cuál es el límite máximo en un CIE según la LO 4/2000?',
    opciones: [
      { texto: '40 días.', esCorrecta: true },
      { texto: '60 días.', esCorrecta: false },
      { texto: '90 días.', esCorrecta: false },
    ],
  });
  const q2 = mkQ({ id: 'q2', enunciado: 'Pregunta ambigua con normativa derogada del año 2005.' });
  const q3 = mkQ({
    id: 'q3',
    enunciado: '¿Dónde tiene su sede Europol actualmente?',
    opciones: [
      { texto: 'La Haya.', esCorrecta: true },
      { texto: 'Lyon.', esCorrecta: false },
      { texto: 'París.', esCorrecta: false },
    ],
  });
  const reserve = mkQ({
    id: 'q_res',
    enunciado: '¿Qué puerto TCP usa HTTPS de forma estándar?',
    opciones: [
      { texto: '443.', esCorrecta: true },
      { texto: '80.', esCorrecta: false },
      { texto: '22.', esCorrecta: false },
    ],
  });

  const applied = applyAiVerificationVerdicts(
    [q1, q2, q3],
    [
      {
        id: 'q1',
        status: 'fix',
        correctedCorrecta: 1,
        reason: 'El máximo legal de internamiento en un CIE son 60 días (art. 62.2 LO 4/2000).',
      },
      {
        id: 'q2',
        status: 'reject',
        reason: 'Normativa derogada e imprecisa.',
      },
      {
        id: 'q3',
        status: 'ok',
      },
    ],
    [reserve]
  );

  assert.equal(applied.verifiedQuestions.length, 3);
  assert.equal(applied.fixedCount, 1);
  assert.equal(applied.rejectedCount, 1);
  assert.equal(applied.replacedCount, 1);
  assert.equal(getCorrectOptionIndex(applied.verifiedQuestions[0].opciones), 1);
  assert.equal(applied.verifiedQuestions[1].id, 'q_res');
  assert.equal(applied.verifiedQuestions[2].id, 'q3');
});
