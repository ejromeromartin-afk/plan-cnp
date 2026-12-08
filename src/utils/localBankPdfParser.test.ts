import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTestQuestionsFromPdfText } from './localBankPdfParser';
import { isQuestionBankOrTestPdf } from './driveTopicMatcher';

test('parses standard Edupol-style numbered test PDF with PLANTILLA DE RESPUESTAS', () => {
  const sample = `
TEMA 14 - LEY ORGÁNICA 4/2015 DE SEGURIDAD CIUDADANA
Página 1 de 2

1. Según la Ley Orgánica 4/2015, ¿cuál es el plazo máximo de retención a efectos de identificación en dependencias policiales?
a) 4 horas.
b) 6 horas.
c) 24 horas.

2. La desobediencia o la resistencia a la autoridad o a sus agentes en el ejercicio de sus funciones, cuando no sean constitutivas de delito, constituye una infracción:
a) Leve.
b) Muy grave.
c) Grave.

3.- ¿Quién tiene la competencia para sancionar infracciones muy graves en grado máximo según la LO 4/2015?
A) El Consejo de Ministros.
B) El Ministro del Interior.
C) El Delegado del Gobierno.

PLANTILLA DE RESPUESTAS
1-B  2-C  3. A
`;

  const result = parseTestQuestionsFromPdfText({
    text: sample,
    fileName: 'Test_Simulacro_T14.pdf',
  });

  assert.equal(result.detectedTema, 14);
  assert.equal(result.hasAnswerKey, true);
  assert.equal(result.answerKeyMatches, 3);
  assert.equal(result.questions.length, 3);

  assert.equal(result.questions[0].correcta, 1);
  assert.equal(result.questions[0].opcionB, '6 horas.');

  assert.equal(result.questions[1].correcta, 2);
  assert.equal(result.questions[1].opcionC, 'Grave.');

  assert.equal(result.questions[2].correcta, 0);
  assert.equal(result.questions[2].opcionA, 'El Consejo de Ministros.');
});

test('parses inline markers, inline Respuesta/Explicación, and multi-line stems', () => {
  const sample = `
1) Según el artículo 17.2 de la Constitución Española,
la detención preventiva no podrá durar más del tiempo estrictamente necesario, y en todo caso un máximo de:
a) 24 horas.
b) 48 horas.
*c) 72 horas.
Ref: Art. 17.2 CE
Explicación: Plazo constitucional máximo de detención preventiva.

2) La nacionalidad española de origen se regula en:
a) El Código Penal.
b) El Código Civil. (correcta)
c) La Ley de Extranjería.
Respuesta correcta: B
`;

  const result = parseTestQuestionsFromPdfText({
    text: sample,
    fileName: 'Tema 2 Constitucion Test.pdf',
  });

  assert.equal(result.detectedTema, 2);
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correcta, 2);
  assert.equal(result.questions[0].opcionC, '72 horas.');
  assert.equal(result.questions[0].ref, 'Art. 17.2 CE');
  assert.match(result.questions[0].exp || '', /detención preventiva/i);
  assert.equal(result.questions[1].correcta, 1);
  assert.equal(result.questions[1].opcionB, 'El Código Civil.');
});

test('preserves correct 4th option (D) when converting 4-option exam to 3-option CNP schema', () => {
  const sample = `
1. ¿Qué órgano ejerce la potestad legislativa del Estado español?
a) El Gobierno.
b) El Tribunal Constitucional.
c) El Consejo de Estado.
d) Las Cortes Generales.
Solución: D
`;

  const result = parseTestQuestionsFromPdfText({
    text: sample,
    fileName: 'Examen_T3.pdf',
    temaOverride: 3,
  });

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].tema, 3);
  assert.equal(result.questions[0].correcta, 2);
  assert.equal(result.questions[0].opcionC, 'Las Cortes Generales.');
});

test('returns empty list for plain prose notes with no multiple-choice test questions', () => {
  const prose = `
TEMA 1. EL DERECHO.
El ordenamiento jurídico español se estructura conforme al principio de jerarquía normativa.
Artículo 1 del Código Civil: Las fuentes del ordenamiento jurídico español son la ley, la costumbre y los principios generales del derecho.
`;

  const result = parseTestQuestionsFromPdfText({
    text: prose,
    fileName: 'TEMA 1 APUNTES.pdf',
  });

  assert.equal(result.questions.length, 0);
  assert.equal(result.detectedTema, 1);
});

test('parses standalone Pregunta/number headers, no-space delimiters, and parenthesized (a)/(b)/(c) options', () => {
  const sample = `
TEMA 14 - SEGURIDAD CIUDADANA

Pregunta 1
¿Cuál es el plazo máximo de identificación en dependencias policiales según la LO 4/2015?
(a) 4 horas.
(b) 6 horas.
(c) 12 horas.

2.
¿Qué carácter tiene la sanción por desobediencia leve?
a)Infracción leve.
b)Infracción grave.
c)Infracción muy grave.

3.¿Quién aprueba el catálogo de puestos de trabajo de la Policía Nacional? a) El Ministerio del Interior b) El Consejo de Ministros c) La Dirección General

PLANTILLA DE RESPUESTAS
1-B 2-B 3-A
`;

  const result = parseTestQuestionsFromPdfText({
    text: sample,
    fileName: 'Simulacro_T14_FormatoMixto.pdf',
  });

  assert.equal(result.questions.length, 3);
  assert.equal(result.questions[0].correcta, 1);
  assert.equal(result.questions[0].opcionB, '6 horas.');
  assert.equal(result.questions[1].correcta, 1);
  assert.equal(result.questions[1].opcionB, 'Infracción grave.');
  assert.equal(result.questions[2].correcta, 0);
  assert.equal(result.questions[2].opcionA, 'El Ministerio del Interior');
});

test('parses unnumbered question clusters when bullets or missing numbering appear in PDF', () => {
  const sample = `
¿Qué artículo de la Constitución Española regula la detención preventiva?
a) Artículo 15 CE.
b) Artículo 17 CE.
c) Artículo 24 CE.

¿Cuál es el órgano superior del Cuerpo Nacional de Policía?
a) La Secretaría de Estado de Seguridad.
b) El Ministerio de Defensa.
c) El Tribunal Supremo.
`;

  const result = parseTestQuestionsFromPdfText({
    text: sample,
    fileName: 'Preguntas_Sin_Numero_T2.pdf',
  });

  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].tema, 2);
  assert.equal(result.questions[0].opcionB, 'Artículo 17 CE.');
  assert.equal(result.questions[1].opcionA, 'La Secretaría de Estado de Seguridad.');
});

test('does not reject explicit TEMA syllabus PDFs inside mixed Temario+Tests folders, while excluding dedicated exam/bank folders', () => {
  assert.equal(isQuestionBankOrTestPdf('TEMA 4.pdf', 'CNP Tests y Temario/TEMA 4.pdf'), false);
  assert.equal(isQuestionBankOrTestPdf('T14_Seguridad.pdf', 'Carpeta Examen/T14_Seguridad.pdf'), true);
  assert.equal(isQuestionBankOrTestPdf('Test_Tema_14.pdf', 'CNP/Test_Tema_14.pdf'), true);
});

