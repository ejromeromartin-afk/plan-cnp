import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalAuditedFallbackPayloads,
  ensurePdfFilename,
  filterDriveBrowserItems,
  formatDriveFileSize,
  sortDriveBrowserItems,
  type DriveBrowserItem,
} from './driveBankPicker';
import { buildStagedImportItems, preCleanCandidateQuestion } from './importAuditPipeline';

test('formatDriveFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatDriveFileSize(undefined), '');
  assert.equal(formatDriveFileSize('0'), '');
  assert.equal(formatDriveFileSize('850'), '850 B');
  assert.equal(formatDriveFileSize('409600'), '400 KB');
  assert.equal(formatDriveFileSize(String(2.5 * 1024 * 1024)), '2,50 MB');
  assert.equal(formatDriveFileSize(String(12.3 * 1024 * 1024)), '12,3 MB');
});

test('sortDriveBrowserItems places folders first and sorts PDFs by folder or recency', () => {
  const items: DriveBrowserItem[] = [
    {
      id: 'p1',
      targetId: 'p1',
      name: 'Test Tema 10.pdf',
      kind: 'pdf',
      modifiedTime: '2026-01-10T10:00:00Z',
    },
    {
      id: 'f1',
      targetId: 'f1',
      name: 'Simulacros',
      kind: 'folder',
    },
    {
      id: 'p2',
      targetId: 'p2',
      name: 'Test Tema 2.pdf',
      kind: 'pdf',
      modifiedTime: '2026-02-15T12:00:00Z',
    },
  ];

  const byFolder = sortDriveBrowserItems(items, 'folder');
  assert.deepEqual(
    byFolder.map((i) => i.id),
    ['f1', 'p2', 'p1']
  );

  const byRecent = sortDriveBrowserItems(items, 'recent');
  assert.deepEqual(
    byRecent.map((i) => i.id),
    ['f1', 'p2', 'p1']
  );
});

test('filterDriveBrowserItems supports accent-insensitive filename and topic search', () => {
  const items: DriveBrowserItem[] = [
    { id: '1', targetId: '1', name: 'Simulacro Constitución.pdf', kind: 'pdf', matchedTema: 2 },
    { id: '2', targetId: '2', name: 'Test Tema 14 LO 4-2015.pdf', kind: 'pdf', matchedTema: 14 },
  ];

  assert.equal(filterDriveBrowserItems(items, 'constitucion').length, 1);
  assert.equal(filterDriveBrowserItems(items, 't14')[0].id, '2');
  assert.equal(filterDriveBrowserItems(items, 'tema 2')[0].id, '1');
});

test('ensurePdfFilename guarantees .pdf extension safely', () => {
  assert.equal(ensurePdfFilename('Simulacro 1'), 'Simulacro 1.pdf');
  assert.equal(ensurePdfFilename('Tema 5.PDF'), 'Tema 5.PDF');
  assert.equal(ensurePdfFilename('   '), 'preguntas_drive.pdf');
});

test('buildLocalAuditedFallbackPayloads converts extracted PDF questions into valid Staging items', () => {
  const c1 = preCleanCandidateQuestion({
    tempId: 'f1_q1',
    enunciado: '¿Cuál es el plazo máximo de retención a efectos de identificación?',
    opciones: ['4 horas', '6 horas', '24 horas'],
    correcta: 1,
    temaHint: 14,
    refHint: 'Art. 16.2 LO 4/2015',
    origen: 'Drive · Test_T14',
  });
  const c2 = preCleanCandidateQuestion({
    tempId: 'f1_q2',
    enunciado: '¿Quién ostenta la jefatura del Estado español?',
    opciones: ['El Rey', 'El Presidente del Gobierno', 'Las Cortes Generales'],
    correcta: null,
    temaHint: 2,
    origen: 'Drive · Test_T14',
  });

  const payloads = buildLocalAuditedFallbackPayloads({
    candidates: [c1, c2],
    fallbackTema: 14,
  });

  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].correcta, 1);
  assert.equal(payloads[0].anulable, false);
  assert.equal(payloads[1].anulable, true);

  const staged = buildStagedImportItems({
    auditedItems: payloads,
    existingBank: [],
    sourceFileName: 'Test_T14.pdf',
  });
  assert.equal(staged.length, 2);
  assert.equal(staged[0].selected, true);
  assert.equal(staged[0].question.tema, 14);
  assert.equal(staged[1].anulable, true);
});
