import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBankForTypos,
  cleanOcrText,
  detectSuspiciousTypoIssues,
} from './ocrTypoCleaner';
import type { StudyQuestion } from '../types/study';

function makeQuestion(overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id: overrides.id ?? 'q_test_1',
    bloque: overrides.bloque ?? 'TEORIA',
    tema: overrides.tema !== undefined ? overrides.tema : 5,
    enunciado: overrides.enunciado ?? '¿Cuál es el órgano superior de un Ministerio?',
    opciones: overrides.opciones ?? [
      { texto: 'El Ministro y los Secretarios de Estado', esCorrecta: true },
      { texto: 'Los Directores Generales', esCorrecta: false },
      { texto: 'Los Subdirectores Generales', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: overrides.retroalimentacion ?? 'Art. 55 de la Ley 40/2015.',
    actualizadaBOE: true,
    origen: 'Test',
  };
}

test('cleanOcrText fixes Spanish broken interrogatives, spaces, punctuation, line breaks, and corrupted OCR chars', () => {
  assert.equal(cleanOcrText('¿ué órgano dirige la Administración ?').cleaned, '¿Qué órgano dirige la Administración?');
  assert.equal(cleanOcrText('¿uál es el plazo  legal , según la ley ?').cleaned, '¿Cuál es el plazo legal, según la ley?');
  assert.equal(cleanOcrText('¿uándo entra en vigor?').cleaned, '¿Cuándo entra en vigor?');
  assert.equal(cleanOcrText('¿uántos miembros componen el Tribunal?').cleaned, '¿Cuántos miembros componen el Tribunal?');
  assert.equal(cleanOcrText('¿ómo se regula el procedimiento?').cleaned, '¿Cómo se regula el procedimiento?');
  assert.equal(cleanOcrText('¿ónde se regula la İnstitución?').cleaned, '¿Dónde se regula la Institución?');
  assert.equal(cleanOcrText('¿uién preside el Consejo?').cleaned, '¿Quién preside el Consejo?');
  assert.equal(
    cleanOcrText('La adminis-\ntración pública\nactúa con objetividad .').cleaned,
    'La administración pública actúa con objetividad.'
  );
  assert.equal(
    cleanOcrText('“Principio”\u00AD\u200B de legalidad').cleaned,
    '"Principio" de legalidad'
  );
});

test('detectSuspiciousTypoIssues flags isolated letters, missing ¿, lowercase options, and repeated punctuation', () => {
  const suspiciousQ = makeQuestion({
    id: 'q_sus',
    enunciado: 'Cuál es el plazo n días para recurrir,, según la ley?',
    opciones: [
      { texto: 'diez días hábiles', esCorrecta: true },
      { texto: 'Veinte días naturales??', esCorrecta: false },
      { texto: 'Un mes y medio', esCorrecta: false },
    ],
  });

  const issues = detectSuspiciousTypoIssues(suspiciousQ);
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('isolated_letter'), 'Must flag isolated "n"');
  assert.ok(codes.includes('missing_open_question'), 'Must flag missing "¿"');
  assert.ok(codes.includes('lowercase_option'), 'Must flag lowercase option start');
  assert.ok(codes.includes('repeated_punctuation'), 'Must flag repeated punctuation');
});

test('detectSuspiciousTypoIssues ignores valid Spanish single-letter words and standard ellipsis', () => {
  const cleanQ = makeQuestion({
    enunciado: '¿Qué órgano actúa a propuesta o y con informe e intervención...?',
    opciones: [
      { texto: 'El Consejo de Ministros', esCorrecta: true },
      { texto: 'El Subsecretario', esCorrecta: false },
      { texto: 'El Secretario General Técnico', esCorrecta: false },
    ],
  });
  const issues = detectSuspiciousTypoIssues(cleanQ);
  assert.equal(issues.length, 0);
});

test('analyzeBankForTypos separates safe autoFixes from suspicious manual reviews cleanly', () => {
  const q1 = makeQuestion({
    id: 'q1',
    enunciado: '¿ué artículo regula  la İnstitución ?',
  });
  const q2 = makeQuestion({
    id: 'q2',
    enunciado: 'Qué plazo rige en n procedimiento?',
    opciones: [
      { texto: 'treinta días', esCorrecta: true },
      { texto: 'Sesenta días', esCorrecta: false },
      { texto: 'Noventa días', esCorrecta: false },
    ],
  });
  const q3 = makeQuestion({ id: 'q3' });

  const result = analyzeBankForTypos([q1, q2, q3]);
  assert.equal(result.autoFixes.length, 1);
  assert.equal(result.autoFixes[0].questionId, 'q1');
  assert.equal(result.autoFixes[0].updated.enunciado, '¿Qué artículo regula la Institución?');

  assert.equal(result.suspicious.length, 1);
  assert.equal(result.suspicious[0].questionId, 'q2');
});
