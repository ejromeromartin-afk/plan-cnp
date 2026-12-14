import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScheduleModelPlan,
  executeScheduleAiChain,
  FAST_SCHEDULE_GEMINI_MODEL,
  handleParseSchedulePdf,
  parseScheduleJsonSafely,
} from './parseSchedulePdfHandler';
import { PRIMARY_GEMINI_MODEL } from '../utils/geminiModelPolicy';
import { isTransientGeminiError } from '../utils/geminiErrorUtils';
import vercelHandler from '../../api/parse-schedule-pdf';

test('parseScheduleJsonSafely extracts plain, fenced, trailing-comma, and wrapped JSON objects', () => {
  const plain = parseScheduleJsonSafely('{"horarioSemanal":{"lunes":[]}}');
  assert.deepEqual(plain, { horarioSemanal: { lunes: [] } });

  const fenced = parseScheduleJsonSafely('```json\n{"horarioSemanal":{"martes":[],},}\n```');
  assert.deepEqual(fenced, { horarioSemanal: { martes: [] } });

  const wrapped = parseScheduleJsonSafely(
    'Resultado extraído:\n{"horarioSemanal":{"miercoles":[{"inicio":"08:00","fin":"09:00","titulo":"Estudio Tema 1","categoria":"Estudio"}]}}\nFin.'
  );
  assert.ok(wrapped.horarioSemanal);

  assert.throws(() => parseScheduleJsonSafely('   '));
  assert.throws(() => parseScheduleJsonSafely('[]'));
});

test('buildScheduleModelPlan prioritizes fast gemini-3.5-flash-lite with 3 attempts before fallback', () => {
  const plan = buildScheduleModelPlan(new Map(), 1000);
  assert.equal(plan[0].model, FAST_SCHEDULE_GEMINI_MODEL);
  assert.equal(plan[0].maxAttempts, 3);
  assert.equal(plan[1].model, PRIMARY_GEMINI_MODEL);
  assert.equal(plan[1].maxAttempts, 1);
});

test('executeScheduleAiChain retries transient 503 on fast model and succeeds without slow fallback', async () => {
  const calls: string[] = [];
  const waits: number[] = [];
  let attemptCount = 0;

  const res = await executeScheduleAiChain(
    async (model) => {
      calls.push(model);
      attemptCount += 1;
      if (attemptCount < 2) {
        throw new Error('{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}');
      }
      return '{"horarioSemanal":{"lunes":[]}}';
    },
    {
      cooldownMap: new Map(),
      waitFn: async (ms) => {
        waits.push(ms);
      },
    }
  );

  assert.equal(res.modelUsed, FAST_SCHEDULE_GEMINI_MODEL);
  assert.deepEqual(calls, [FAST_SCHEDULE_GEMINI_MODEL, FAST_SCHEDULE_GEMINI_MODEL]);
  assert.deepEqual(waits, [900]);
});

test('executeScheduleAiChain falls back to secondary model after exhausting 503 retries and treats AbortError as transient', async () => {
  assert.equal(isTransientGeminiError(new Error('The operation was aborted')), true);

  const calls: string[] = [];
  const res = await executeScheduleAiChain(
    async (model) => {
      calls.push(model);
      if (model === FAST_SCHEDULE_GEMINI_MODEL) {
        throw new Error('503 UNAVAILABLE high demand');
      }
      return '{"horarioSemanal":{"martes":[]}}';
    },
    {
      cooldownMap: new Map(),
      waitFn: async () => {},
    }
  );

  assert.equal(res.modelUsed, PRIMARY_GEMINI_MODEL);
  assert.deepEqual(calls, [
    FAST_SCHEDULE_GEMINI_MODEL,
    FAST_SCHEDULE_GEMINI_MODEL,
    FAST_SCHEDULE_GEMINI_MODEL,
    PRIMARY_GEMINI_MODEL,
  ]);
});

test('executeScheduleAiChain stops immediately on 403 invalid API key without fallback', async () => {
  const calls: string[] = [];
  await assert.rejects(
    executeScheduleAiChain(
      async (model) => {
        calls.push(model);
        throw new Error('{"error":{"code":403,"status":"PERMISSION_DENIED"}}');
      },
      {
        cooldownMap: new Map(),
        waitFn: async () => {},
      }
    ),
    /PERMISSION_DENIED/
  );
  assert.deepEqual(calls, [FAST_SCHEDULE_GEMINI_MODEL]);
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
