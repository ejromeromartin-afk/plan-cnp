import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_AUDIT_VERSION } from '../types/study.ts';
import {
  DRIVE_APPS_SCRIPT_BANK_URL,
  fetchDriveAppsScriptBank,
  formatDriveBankUpdatedAt,
  mergeDriveBankQuestions,
  parseDriveAppsScriptBankPayload,
  shouldApplyDriveBankUpdate,
  type DriveBankSyncMeta,
} from './driveAppsScriptBank.ts';

test('parseDriveAppsScriptBankPayload converts Apps Script format to Schema v2 cleanly', () => {
  const payload = {
    version: 2,
    updatedAt: '2026-12-09T12:57:45.727Z',
    totalArchivos: 23,
    totalPreguntas: 2,
    customQuestions: [
      {
        id: 'img-0736-DMZJDO-001',
        tema: 17,
        bloque: 'A',
        enunciado: 'Según la Ley 4/2015, ¿cuál NO es requisito para la mediación?',
        opciones: ['Requisito 1', 'Requisito 2 (correcta)', 'Requisito 3'],
        correcta: 1,
        ref: 'Ley 4/2015, art. 15',
        exp: 'El consentimiento puede darse en cualquier momento.',
        fuente: 'IMG_0736.pdf',
        estado: 'VERDE',
        motivo: '',
        ts: 1796794969509,
      },
      {
        id: 'img-0736-DMZJDO-002',
        tema: 2,
        bloque: 'A',
        enunciado: '¿Cuál de estas opciones es correcta sobre las fuentes del Derecho?',
        opciones: ['A y B son correctas', 'La ley', 'La costumbre'],
        correcta: 0,
        ref: 'CC art. 1.1',
        exp: 'Ambas forman parte del art. 1.1 CC.',
        fuente: 'IMG_0736.pdf',
        estado: 'AMARILLA',
        motivo: 'Revisar redacción',
        ts: 1796794969510,
      },
    ],
  };

  const parsed = parseDriveAppsScriptBankPayload(payload, '2026-12-09T13:00:00.000Z');
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.skippedCount, 0);
  assert.equal(parsed.meta.version, 2);
  assert.equal(parsed.meta.updatedAt, '2026-12-09T12:57:45.727Z');
  assert.equal(parsed.meta.totalArchivos, 23);
  assert.equal(parsed.meta.totalPreguntas, 2);

  const q1 = parsed.questions[0];
  assert.equal(q1.id, 'img-0736-DMZJDO-001');
  assert.equal(q1.bloque, 'TEORIA');
  assert.equal(q1.tema, 17);
  assert.equal(q1.opciones[1].esCorrecta, true);
  assert.equal(q1.retroalimentacion, 'Ley 4/2015, art. 15 — El consentimiento puede darse en cualquier momento.');
  assert.equal(q1.origen, 'IMG_0736.pdf');
  assert.equal(q1.auditVersion, CURRENT_AUDIT_VERSION);

  // Dependent option ("A y B son correctas") must be pinned to index 2 and permitirBarajado=false
  const q2 = parsed.questions[1];
  assert.equal(q2.permitirBarajado, false);
  assert.equal(q2.opciones[2].texto, 'A y B son correctas');
  assert.equal(q2.opciones[2].esCorrecta, true);
  assert.equal(q2.notaActualizacion, 'Revisar redacción');
});

test('mergeDriveBankQuestions deduplicates by id and normalized enunciado without losing existing items', () => {
  const existingParsed = parseDriveAppsScriptBankPayload({
    customQuestions: [
      {
        id: 'q-1',
        tema: 1,
        bloque: 'A',
        enunciado: '¿Qué artículo de la CE regula la soberanía nacional?',
        opciones: ['Art. 1.2', 'Art. 2', 'Art. 9'],
        correcta: 0,
        fuente: 'Local',
        ts: 1000,
      },
    ],
  });

  const incomingParsed = parseDriveAppsScriptBankPayload({
    customQuestions: [
      // Duplicate by ID
      {
        id: 'q-1',
        tema: 1,
        bloque: 'A',
        enunciado: 'Otra redacción pero mismo id',
        opciones: ['A', 'B', 'C'],
        correcta: 0,
        ts: 2000,
      },
      // Duplicate by normalized enunciado (missing accent/punctuation/case)
      {
        id: 'q-2-dup-stem',
        tema: 1,
        bloque: 'A',
        enunciado: 'que articulo de la CE regula la soberania nacional',
        opciones: ['Art. 1.2', 'Art. 2', 'Art. 9'],
        correcta: 0,
        ts: 2001,
      },
      // Genuinely new question
      {
        id: 'q-3-new',
        tema: 14,
        bloque: 'A',
        enunciado: '¿Cuál es el plazo máximo de identificación policial en la LO 4/2015?',
        opciones: ['6 horas', '24 horas', '72 horas'],
        correcta: 0,
        ref: 'LO 4/2015, art. 16.2',
        ts: 3000,
      },
    ],
  });

  const merged = mergeDriveBankQuestions(existingParsed.questions, incomingParsed.questions);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.duplicateCount, 2);
  assert.equal(merged.merged.length, 2);
  assert.equal(merged.merged[0].id, 'q-3-new');
  assert.equal(merged.merged[1].id, 'q-1');
});

test('fetchDriveAppsScriptBank performs a simple GET with redirect follow and no custom headers', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        version: 2,
        updatedAt: '2026-12-09T12:57:45.727Z',
        totalArchivos: 1,
        totalPreguntas: 1,
        customQuestions: [
          {
            id: 'drv-1',
            tema: 2,
            bloque: 'A',
            enunciado: 'La capital del Estado según la Constitución Española es:',
            opciones: ['Madrid', 'Toledo', 'Sevilla'],
            correcta: 0,
            ref: 'Art. 5 CE',
            exp: 'La villa de Madrid.',
            fuente: 'Test.pdf',
            estado: 'VERDE',
            motivo: '',
            ts: 1700000000000,
          },
        ],
      }),
    } as Response;
  }) as typeof fetch;

  const res = await fetchDriveAppsScriptBank(DRIVE_APPS_SCRIPT_BANK_URL, mockFetch);
  assert.equal(capturedUrl, DRIVE_APPS_SCRIPT_BANK_URL);
  assert.deepEqual(capturedInit, { redirect: 'follow' });
  assert.equal(capturedInit?.headers, undefined);
  assert.equal(res.questions.length, 1);
  assert.equal(res.meta.totalArchivos, 1);
  assert.notEqual(formatDriveBankUpdatedAt(res.meta.updatedAt), 'Sin sincronizar');
});

test('shouldApplyDriveBankUpdate triggers only when remote bank is newer, larger, or local store is uninitialized', () => {
  const baseMeta: DriveBankSyncMeta = {
    version: 2,
    updatedAt: '2026-12-09T12:00:00.000Z',
    totalArchivos: 20,
    totalPreguntas: 1954,
    lastSyncedAt: '2026-12-09T12:05:00.000Z',
  };

  // First launch (no stored meta)
  assert.equal(shouldApplyDriveBankUpdate(null, baseMeta, 0), true);

  // Identical updatedAt and totalPreguntas -> skip
  assert.equal(shouldApplyDriveBankUpdate(baseMeta, { ...baseMeta }, 1954), false);

  // Older updatedAt and lower count -> skip
  assert.equal(
    shouldApplyDriveBankUpdate(
      baseMeta,
      { ...baseMeta, updatedAt: '2026-12-08T10:00:00.000Z', totalPreguntas: 1900 },
      1954
    ),
    false
  );

  // Newer updatedAt -> update
  assert.equal(
    shouldApplyDriveBankUpdate(
      baseMeta,
      { ...baseMeta, updatedAt: '2026-12-09T14:30:00.000Z' },
      1954
    ),
    true
  );

  // Higher totalPreguntas even with same updatedAt -> update
  assert.equal(
    shouldApplyDriveBankUpdate(
      baseMeta,
      { ...baseMeta, totalPreguntas: 2010 },
      1954
    ),
    true
  );

  // Empty local bank with remote questions available -> update
  assert.equal(shouldApplyDriveBankUpdate(baseMeta, { ...baseMeta }, 0), true);
});
