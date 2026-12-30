import test from 'node:test';
import assert from 'node:assert/strict';
import explainApiHandler from '../../api/study/explain-question.ts';
import {
  EXPLAIN_MODELS,
  handleExplainQuestion,
  normalizeExplainRequestBody,
} from './explainQuestionHandler.ts';
import { parseAiExplanationPayload } from '../utils/studyAiExplanation.ts';

test('EXPLAIN_MODELS prioritizes fast gemini-3.5-flash-lite ahead of gemini-helium fallback', () => {
  assert.equal(EXPLAIN_MODELS[0], 'gemini-3.5-flash-lite');
  assert.equal(EXPLAIN_MODELS[1], 'gemini-helium');
});

test('normalizeExplainRequestBody parses both objects and JSON-stringified payloads safely', () => {
  const fromObj = normalizeExplainRequestBody({ tema: 17, enunciado: 'Test' });
  assert.equal(fromObj.tema, 17);

  const fromStr = normalizeExplainRequestBody(JSON.stringify({ tema: 17, correcta: 0 }));
  assert.equal(fromStr.tema, 17);
  assert.equal(fromStr.correcta, 0);

  assert.deepEqual(normalizeExplainRequestBody('not-json'), {});
  assert.deepEqual(normalizeExplainRequestBody(null), {});
});

test('handleExplainQuestion validates incomplete question payloads with HTTP 400 JSON', async () => {
  const res = await handleExplainQuestion({ enunciado: '', opciones: [] });
  assert.equal(res.status, 400);
  assert.equal(res.body.ok, false);
  assert.ok(res.body.error);
});

test('parseAiExplanationPayload extracts JSON wrapped in surrounding text without crashing', () => {
  const wrapped = `Aquí tienes la explicación:\n{"whyCorrect":"Art. 145.2 CP castiga el autoaborto doloso.","whyOptionWrong":{"A":"","B":"La exención es del art. 146 CP (imprudente).","C":"Art. 146 es imprudente."},"reference":"Art. 145.2 CP","blankHint":"Doloso = 145.2 CP","examTip":"145 doloso / 146 imprudente"}\nEspero que te sirva.`;
  const parsed = parseAiExplanationPayload({
    rawText: wrapped,
    questionKey: 'q_t17_145',
    correctOption: 'A',
  });
  assert.equal(parsed.correctOption, 'A');
  assert.match(parsed.whyCorrect, /145\.2/);
  assert.match(parsed.whyOptionWrong.B, /146/);
  assert.equal(parsed.fallbackText, undefined);
});

test('Vercel /api/study/explain-question handler responds to OPTIONS, rejects GET, and validates POST', async () => {
  let statusCode = 0;
  let jsonPayload: unknown = null;
  let ended = false;
  const headers: Record<string, string> = {};

  const createRes = () => ({
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      jsonPayload = payload;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    end() {
      ended = true;
    },
  });

  await explainApiHandler({ method: 'OPTIONS' }, createRes());
  assert.equal(statusCode, 204);
  assert.equal(ended, true);
  assert.equal(headers.Allow, 'POST, OPTIONS');

  await explainApiHandler({ method: 'GET' }, createRes());
  assert.equal(statusCode, 405);
  assert.equal((jsonPayload as { ok: boolean }).ok, false);

  await explainApiHandler({ method: 'POST', body: '{}' }, createRes());
  assert.equal(statusCode, 400);
  assert.equal((jsonPayload as { ok: boolean }).ok, false);
});
