import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTemaToDriveMap, matchFilenameToTema } from './driveTopicMatcher';

test('matchFilenameToTema recognizes Tema N, T0N, leading numbers, and title keywords', () => {
  assert.equal(matchFilenameToTema('Tema 1 - El Derecho.pdf'), 1);
  assert.equal(matchFilenameToTema('TEMA_08_Direccion_General_Policia.pdf'), 8);
  assert.equal(matchFilenameToTema('T14_Extranjeria_2026.pdf'), 14);
  assert.equal(matchFilenameToTema('27 - Seguridad Privada.pdf'), 27);
  assert.equal(matchFilenameToTema('45_Armas_de_Fuego.pdf'), 45);
  assert.equal(matchFilenameToTema('Resumen Derecho Penal Principios y Dolo.pdf'), 16);
  assert.equal(matchFilenameToTema('Resumen Estatuto Victima del Delito.pdf'), 22);
  assert.equal(matchFilenameToTema('Tema 99 fuera de rango.pdf'), null);
});

test('buildTemaToDriveMap indexes matched PDFs by topic number', () => {
  const map = buildTemaToDriveMap([
    { id: 'f1', name: 'Tema 1.pdf', mimeType: 'application/pdf', matchedTema: 1 },
    { id: 'f2', name: 'Tema 17.pdf', mimeType: 'application/pdf', matchedTema: 17 },
    { id: 'f3', name: 'Notas generales.pdf', mimeType: 'application/pdf', matchedTema: null },
  ]);
  assert.equal(map[1]?.id, 'f1');
  assert.equal(map[17]?.id, 'f2');
  assert.equal(map[2], undefined);
});
