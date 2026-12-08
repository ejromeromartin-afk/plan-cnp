import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTemaToDriveMap,
  filterTemarioPdfs,
  isQuestionBankOrTestPdf,
  matchPathToTema,
  type DrivePdfFile,
} from './driveTopicMatcher';

test('isQuestionBankOrTestPdf flags test, bank, exam, and answer-key PDFs', () => {
  assert.equal(isQuestionBankOrTestPdf('TEST TEMA 1.pdf'), true);
  assert.equal(isQuestionBankOrTestPdf('Banco_Preguntas_Tema_4.pdf'), true);
  assert.equal(isQuestionBankOrTestPdf('Simulacro 07 CNP.pdf'), true);
  assert.equal(isQuestionBankOrTestPdf('Examen_Tema_10.pdf'), true);
  assert.equal(isQuestionBankOrTestPdf('TEMA 2.pdf', 'Banco de Preguntas/TEMA 2.pdf'), true);

  assert.equal(isQuestionBankOrTestPdf('TEMA 1 .pdf'), false);
  assert.equal(isQuestionBankOrTestPdf('TEMA 4 .pdf'), false);
  assert.equal(isQuestionBankOrTestPdf('TEMA 5 .pdf'), false);
  assert.equal(isQuestionBankOrTestPdf('TEMA 6 .pdf'), false);
  assert.equal(isQuestionBankOrTestPdf('Tema 12 - Derecho Penal.pdf', 'TEMARIO EDUPOL/Tema 12 - Derecho Penal.pdf'), false);
});

test('filterTemarioPdfs and buildTemaToDriveMap only count real Temario PDFs (4/45, never polluted by tests)', () => {
  const mixedFiles: DrivePdfFile[] = [
    { id: '1', name: 'TEMA 1 .pdf', mimeType: 'application/pdf', matchedTema: matchPathToTema('TEMA 1 .pdf') },
    { id: '2', name: 'TEMA 4 .pdf', mimeType: 'application/pdf', matchedTema: matchPathToTema('TEMA 4 .pdf') },
    { id: '3', name: 'TEMA 5 .pdf', mimeType: 'application/pdf', matchedTema: matchPathToTema('TEMA 5 .pdf') },
    { id: '4', name: 'TEMA 6 .pdf', mimeType: 'application/pdf', matchedTema: matchPathToTema('TEMA 6 .pdf') },
    { id: '5', name: 'TEST TEMA 2.pdf', mimeType: 'application/pdf', matchedTema: 2 },
    { id: '6', name: 'Banco Preguntas Tema 3.pdf', mimeType: 'application/pdf', matchedTema: 3 },
    { id: '7', name: 'Simulacro 7.pdf', mimeType: 'application/pdf', matchedTema: 7 },
    { id: '8', name: 'Examen 8.pdf', mimeType: 'application/pdf', matchedTema: 8 },
    { id: '9', name: 'Preguntas T9.pdf', mimeType: 'application/pdf', matchedTema: 9 },
    { id: '10', name: 'Respuestas Tema 10.pdf', mimeType: 'application/pdf', matchedTema: 10 },
  ];

  const { temario, excluded } = filterTemarioPdfs(mixedFiles);
  assert.equal(temario.length, 4);
  assert.equal(excluded.length, 6);

  const temaMap = buildTemaToDriveMap(temario);
  assert.deepEqual(
    Object.keys(temaMap).map(Number).sort((a, b) => a - b),
    [1, 4, 5, 6]
  );
});
