import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_AUDIT_VERSION, type StudyQuestion } from '../types/study';
import type { BankReauditServerItem } from './bankReauditPipeline';
import {
  buildAutoReauditBatchCommitPlan,
  EMPTY_AUTO_REAUDIT_TOTALS,
  mergeAutoReauditTotals,
  pickNextPendingBatch,
  shouldStopAutoReauditAfterError,
} from './autoBankReaudit';

function makeQuestion(id: string, overrides: Partial<StudyQuestion> = {}): StudyQuestion {
  return {
    id,
    bloque: 'TEORIA',
    tema: 1,
    enunciado: `Enunciado legal de prueba ${id} según la Constitución Española de 1978.`,
    opciones: [
      { texto: 'Opción A válida', esCorrecta: true },
      { texto: 'Opción B distractor', esCorrecta: false },
      { texto: 'Opción C distractor', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Art. 1 CE.',
    actualizadaBOE: false,
    origen: 'Test',
    ts: 1700000000000,
    ...overrides,
  };
}

test('pickNextPendingBatch picks only unaudited questions up to batchSize and honors skipIds', () => {
  const bank = [
    makeQuestion('q_done', { auditVersion: CURRENT_AUDIT_VERSION }),
    makeQuestion('q_p1'),
    makeQuestion('q_p2'),
    makeQuestion('q_p3'),
  ];
  const batch = pickNextPendingBatch(bank, 2, new Set(['q_p2']));
  assert.deepEqual(
    batch.map((q) => q.id),
    ['q_p1', 'q_p3']
  );
});

test('buildAutoReauditBatchCommitPlan auto-applies key fixes, stamps valid questions 2026-v2, and deletes anulables/duplicates', () => {
  const qOk = makeQuestion('q_ok', {
    enunciado: 'Según la CE de 1978, la forma política del Estado español es:',
    opciones: [
      { texto: 'La Monarquía parlamentaria.', esCorrecta: true },
      { texto: 'La República federal.', esCorrecta: false },
      { texto: 'La Confederación.', esCorrecta: false },
    ],
  });
  const qWrongKey = makeQuestion('q_key', {
    enunciado: 'Según el art. 17.2 CE, el plazo máximo de la detención preventiva es:',
    opciones: [
      { texto: '24 horas.', esCorrecta: true },
      { texto: '72 horas.', esCorrecta: false },
      { texto: '48 horas.', esCorrecta: false },
    ],
  });
  const qAnulable = makeQuestion('q_expired', {
    tema: 4,
    enunciado: '¿Cuál es el plazo de la Disposición Adicional Octava de la Ley 20/2022 de Memoria Democrática?',
    opciones: [
      { texto: 'Dos años prorrogables un año más.', esCorrecta: true },
      { texto: 'Cinco años.', esCorrecta: false },
      { texto: 'Sin plazo.', esCorrecta: false },
    ],
  });

  const serverItems: BankReauditServerItem[] = [
    {
      id: 'q_ok',
      bloque: 'TEORIA',
      tema: 1,
      enunciado: qOk.enunciado,
      opciones: qOk.opciones,
      permitirBarajado: true,
      retroalimentacion: 'Art. 1.3 CE.',
      actualizadaBOE: true,
      claveCorregida: false,
      textoActualizado: false,
      anulable: false,
    },
    {
      id: 'q_key',
      bloque: 'TEORIA',
      tema: 1,
      enunciado: qWrongKey.enunciado,
      opciones: [
        { texto: '24 horas.', esCorrecta: false },
        { texto: '72 horas.', esCorrecta: true },
        { texto: '48 horas.', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Art. 17.2 CE: máximo 72 horas.',
      actualizadaBOE: true,
      claveCorregida: true,
      motivoCambioClave: 'El art. 17.2 CE fija 72 horas.',
      textoActualizado: false,
      anulable: false,
    },
    {
      id: 'q_expired',
      bloque: 'TEORIA',
      tema: 4,
      enunciado: qAnulable.enunciado,
      opciones: qAnulable.opciones,
      permitirBarajado: true,
      retroalimentacion: 'Plazo extinguido en octubre de 2025.',
      actualizadaBOE: false,
      claveCorregida: false,
      textoActualizado: false,
      anulable: true,
      motivoAnulable: 'DA 8ª LMD extinguida en octubre de 2025.',
    },
  ];

  const { plan, batchStats } = buildAutoReauditBatchCommitPlan({
    allQuestions: [qOk, qWrongKey, qAnulable],
    batchQuestions: [qOk, qWrongKey, qAnulable],
    serverItems,
  });

  assert.equal(batchStats.processed, 3);
  assert.equal(batchStats.keyFixed, 1);
  assert.equal(batchStats.deleted, 1);
  assert.equal(batchStats.unchanged, 1);

  assert.deepEqual(plan.deleteIds, ['q_expired']);
  assert.equal(plan.updates.length, 2);
  const fixedQ = plan.updates.find((q) => q.id === 'q_key');
  assert.ok(fixedQ);
  assert.equal(fixedQ.auditVersion, CURRENT_AUDIT_VERSION);
  assert.equal(fixedQ.opciones[1].esCorrecta, true);
  assert.equal(fixedQ.opciones[0].esCorrecta, false);

  const okQ = plan.updates.find((q) => q.id === 'q_ok');
  assert.ok(okQ);
  assert.equal(okQ.auditVersion, CURRENT_AUDIT_VERSION);

  const merged = mergeAutoReauditTotals(EMPTY_AUTO_REAUDIT_TOTALS, batchStats);
  assert.deepEqual(merged, batchStats);
});

test('shouldStopAutoReauditAfterError halts immediately on daily quota or after 2 consecutive errors', () => {
  assert.equal(
    shouldStopAutoReauditAfterError({
      consecutiveErrors: 1,
      httpStatus: 429,
      errorMessage: 'Se ha agotado la cuota diaria gratuita de Gemini.',
    }),
    true
  );
  assert.equal(
    shouldStopAutoReauditAfterError({
      consecutiveErrors: 1,
      httpStatus: 503,
      errorMessage: 'Error temporal',
    }),
    false
  );
  assert.equal(
    shouldStopAutoReauditAfterError({
      consecutiveErrors: 2,
      httpStatus: 500,
      errorMessage: 'Fallo repetido',
    }),
    true
  );
});
