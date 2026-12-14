import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleParseSchedulePdf,
  parseScheduleJsonSafely,
} from './parseSchedulePdfHandler';
import vercelHandler from '../../api/parse-schedule-pdf';

test('parseScheduleJsonSafely extracts plain, fenced, and wrapped JSON objects', () => {
  const plain = parseScheduleJsonSafely('{"horarioSemanal":{"lunes":[]}}');
  assert.deepEqual(plain, { horarioSemanal: { lunes: [] } });

  const fenced = parseScheduleJsonSafely('```json\n{"horarioSemanal":{"martes":[]}}\n```');
  assert.deepEqual(fenced, { horarioSemanal: { martes: [] } });

  const wrapped = parseScheduleJsonSafely(
    'Resultado extraído:\n{"horarioSemanal":{"miercoles":[{"inicio":"08:00","fin":"09:00","titulo":"Estudio Tema 1","categoria":"Estudio"}]}}\nFin.'
  );
  assert.ok(wrapped.horarioSemanal);

  assert.throws(() => parseScheduleJsonSafely('   '));
  assert.throws(() => parseScheduleJsonSafely('[]'));
});

test('handleParseSchedulePdf validates missing and oversized payloads cleanly', async () => {
  const emptyRes = await handleParseSchedulePdf({});
  assert.equal(emptyRes.status, 400);
  assert.equal(emptyRes.body.ok, false);
  assert.equal(typeof emptyRes.body.error, 'string');

  const stringBodyRes = await handleParseSchedulePdf(JSON.stringify({ fileName: 'vacio.pdf' }));
  assert.equal(stringBodyRes.status, 400);
  assert.equal(stringBodyRes.body.ok, false);

  const oversizedRes = await handleParseSchedulePdf({
    pdfBase64: 'A'.repeat(22_000_005),
  });
  assert.equal(oversizedRes.status, 413);
  assert.equal(oversizedRes.body.ok, false);
});

test('Vercel /api/parse-schedule-pdf serverless wrapper handles OPTIONS and rejects GET with 405', async () => {
  let statusCode = 0;
  let jsonBody: unknown = null;
  let ended = false;
  const headers: Record<string, string> = {};

  const mockRes = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      jsonBody = payload;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    end() {
      ended = true;
    },
  };

  await vercelHandler({ method: 'OPTIONS' }, mockRes);
  assert.equal(statusCode, 204);
  assert.equal(ended, true);
  assert.equal(headers.Allow, 'POST, OPTIONS');

  await vercelHandler({ method: 'GET' }, mockRes);
  assert.equal(statusCode, 405);
  assert.equal((jsonBody as { ok?: boolean }).ok, false);
});
