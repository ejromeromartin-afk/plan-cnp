import test from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_AUDIT_VERSION, type StudyQuestion } from '../types/study.ts';
import {
  applyInlineEditToReauditItem,
  applyQuickCorrectIndexToReauditItem,
  buildBankReauditItem,
  buildReauditCommitPlan,
  chunkQuestionsForReaudit,
  countPendingReaudit,
  detectBankDuplicateMap,
  formatReauditBatchHttpError,
  isNonRetryableReauditConfigError,
  REAUDIT_BATCH_SIZE,
  selectQuestionsForReaudit,
  summarizeBankReaudit,
  toggleReauditItemAction,
} from './bankReauditPipeline.ts';

function makeQ(overrides: Partial<StudyQuestion> & { id: string }): StudyQuestion {
  return {
    bloque: 'TEORIA',
    tema: 2,
    enunciado: 'Según la Constitución Española de 1978, la soberanía nacional reside en:',
    opciones: [
      { texto: 'El pueblo español, del que emanan los poderes del Estado.', esCorrecta: true },
      { texto: 'Las Cortes Generales exclusivamente.', esCorrecta: false },
      { texto: 'El Gobierno de la Nación.', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Art. 1.2 CE.',
    actualizadaBOE: true,
    origen: 'Simulacro Oficial',
    ts: 1700000000000,
    ...overrides,
  };
}

test('selectQuestionsForReaudit filters pending (without 2026-v2) vs all and chunks into batches of 15', () => {
  const bank: StudyQuestion[] = Array.from({ length: 34 }, (_, i) =>
    makeQ({
      id: `q_${i + 1}`,
      enunciado: `Pregunta oficial número ${i + 1} sobre el temario de Escala Básica del CNP.`,
      auditVersion: i < 4 ? CURRENT_AUDIT_VERSION : undefined,
    })
  );

  assert.equal(countPendingReaudit(bank), 30);
  const pending = selectQuestionsForReaudit(bank, 'pending');
  assert.equal(pending.length, 30);
  assert.ok(pending.every((q) => q.auditVersion !== CURRENT_AUDIT_VERSION));

  const all = selectQuestionsForReaudit(bank, 'all');
  assert.equal(all.length, 34);

  const pendingChunks = chunkQuestionsForReaudit(pending);
  assert.equal(pendingChunks.length, 2);
  assert.equal(pendingChunks[0].length, REAUDIT_BATCH_SIZE);
  assert.equal(pendingChunks[1].length, REAUDIT_BATCH_SIZE);
});

test('detectBankDuplicateMap catches exact duplicates while sparing distinct orthography questions with generic stems', () => {
  const q1 = makeQ({
    id: 'orig_1',
    ts: 100,
    enunciado: 'Según el art. 5 de la LO 2/1986, son principios básicos de actuación policial:',
  });
  const q1Dup = makeQ({
    id: 'dup_1',
    ts: 200,
    enunciado: 'Segun el art. 5 de la LO 2/1986, son principios basicos de actuacion policial',
  });
  const ortho1 = makeQ({
    id: 'ortho_1',
    tema: 37,
    enunciado: 'Señale la palabra correctamente escrita:',
    opciones: [
      { texto: 'Exuberante', esCorrecta: true },
      { texto: 'Exhuberante', esCorrecta: false },
      { texto: 'Eshuberante', esCorrecta: false },
    ],
  });
  const ortho2 = makeQ({
    id: 'ortho_2',
    tema: 37,
    enunciado: 'Señale la palabra correctamente escrita:',
    opciones: [
      { texto: 'Aprehender', esCorrecta: true },
      { texto: 'Apreender', esCorrecta: false },
      { texto: 'Haprehender', esCorrecta: false },
    ],
  });

  const dupMap = detectBankDuplicateMap([q1, q1Dup, ortho1, ortho2]);
  assert.equal(dupMap.has('orig_1'), false);
  assert.equal(dupMap.get('dup_1')?.duplicateOfId, 'orig_1');
  assert.equal(dupMap.has('ortho_1'), false);
  assert.equal(dupMap.has('ortho_2'), false);
});

test('buildBankReauditItem classifies CLAVE_CORREGIDA, ANULABLE (2 valid / DA 8ª LMD), orthography protection, and SIN_CAMBIOS', () => {
  // 1. CLAVE_CORREGIDA -> amarilla, default action = 'update', preserves id/origen/ts
  const wrongKeyQ = makeQ({
    id: 'q_key',
    origen: 'DEPOL T9',
    ts: 12345,
    opciones: [
      { texto: 'Opción incorrecta marcada antes', esCorrecta: true },
      { texto: 'Opción realmente correcta según art. 5 LO 2/1986', esCorrecta: false },
      { texto: 'Otra opción falsa', esCorrecta: false },
    ],
  });
  const keyItem = buildBankReauditItem(wrongKeyQ, {
    id: 'q_key',
    bloque: 'TEORIA',
    tema: 9,
    enunciado: wrongKeyQ.enunciado,
    opciones: [
      { texto: 'Opción incorrecta marcada antes', esCorrecta: false },
      { texto: 'Opción realmente correcta según art. 5 LO 2/1986', esCorrecta: true },
      { texto: 'Otra opción falsa', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Conforme al art. 5 LO 2/1986.',
    actualizadaBOE: false,
    claveCorregida: true,
    motivoCambioClave: 'La clave guardada A era errónea; la correcta es B.',
    textoActualizado: false,
    anulable: false,
    cumpleEnunciadoA: false,
    cumpleEnunciadoB: true,
    cumpleEnunciadoC: false,
  });
  assert.equal(keyItem.category, 'amarilla');
  assert.equal(keyItem.action, 'update');
  assert.equal(keyItem.originalCorrectIndex, 0);
  assert.equal(keyItem.proposedCorrectIndex, 1);
  assert.ok(keyItem.flags.includes('CLAVE_CORREGIDA'));
  assert.equal(keyItem.proposed.id, 'q_key');
  assert.equal(keyItem.proposed.origen, 'DEPOL T9');
  assert.equal(keyItem.proposed.ts, 12345);
  assert.equal(keyItem.proposed.auditVersion, CURRENT_AUDIT_VERSION);

  // 2. Two valid options -> forced ANULABLE (roja, default action = 'delete')
  const twoValidQ = makeQ({ id: 'q_two_valid' });
  const twoValidItem = buildBankReauditItem(twoValidQ, {
    id: 'q_two_valid',
    bloque: 'TEORIA',
    tema: 2,
    enunciado: twoValidQ.enunciado,
    opciones: twoValidQ.opciones,
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: false,
    claveCorregida: false,
    textoActualizado: false,
    anulable: false, // Even if Gemini forgot, per-option verdicts force ANULABLE
    cumpleEnunciadoA: true,
    cumpleEnunciadoB: true,
    cumpleEnunciadoC: false,
  });
  assert.equal(twoValidItem.category, 'roja');
  assert.equal(twoValidItem.action, 'delete');
  assert.equal(twoValidItem.anulable, true);
  assert.ok(twoValidItem.flags.includes('ANULABLE'));

  // 3. Expired DA 8ª Ley 20/2022 Memoria Democrática -> forced ANULABLE
  const lmdQ = makeQ({
    id: 'q_lmd',
    tema: 1,
    enunciado:
      'Según la Disposición Adicional 8ª de la Ley 20/2022 de Memoria Democrática, ¿cuál es el plazo vigente para optar a la nacionalidad española?',
  });
  const lmdItem = buildBankReauditItem(lmdQ, {
    id: 'q_lmd',
    bloque: 'TEORIA',
    tema: 1,
    enunciado: lmdQ.enunciado,
    opciones: lmdQ.opciones,
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: false,
    claveCorregida: false,
    textoActualizado: false,
    anulable: false,
    cumpleEnunciadoA: true,
    cumpleEnunciadoB: false,
    cumpleEnunciadoC: false,
  });
  assert.equal(lmdItem.category, 'roja');
  assert.equal(lmdItem.anulable, true);
  assert.match(lmdItem.motivoAnulable || '', /octubre de 2025/i);

  // 4. Orthography protection: preserves deliberate misspelling verbatim
  const orthoQ = makeQ({
    id: 'q_ortho',
    tema: 37,
    enunciado: 'Señale la opción con un error ortográfico:',
    opciones: [
      { texto: 'Exhuberante', esCorrecta: true },
      { texto: 'Exuberante', esCorrecta: false },
      { texto: 'Aprehender', esCorrecta: false },
    ],
  });
  const orthoItem = buildBankReauditItem(orthoQ, {
    id: 'q_ortho',
    bloque: 'TEORIA',
    tema: 37,
    enunciado: orthoQ.enunciado,
    opciones: [
      { texto: 'Exuberante', esCorrecta: true }, // Gemini erroneously tried to fix misspelling!
      { texto: 'Exuberante', esCorrecta: false },
      { texto: 'Aprehender', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Exuberante se escribe sin h intercalada (RAE).',
    actualizadaBOE: false,
    claveCorregida: false,
    textoActualizado: false,
    anulable: false,
    cumpleEnunciadoA: true,
    cumpleEnunciadoB: false,
    cumpleEnunciadoC: false,
  });
  assert.equal(orthoItem.proposed.opciones[0].texto, 'Exhuberante');
  assert.equal(orthoItem.category, 'verde');
  assert.equal(orthoItem.action, 'keep');
});

test('Staging quick key switch, inline edit, toggle, and buildReauditCommitPlan stamp 2026-v2 on all kept/updated questions', () => {
  const qGreen = makeQ({ id: 'g1', origen: 'PDF A' });
  const qYellow = makeQ({ id: 'y1', origen: 'PDF B' });
  const qRedKeep = makeQ({ id: 'r_keep', origen: 'PDF C' });
  const qRedDelete = makeQ({ id: 'r_del', origen: 'PDF D' });

  const itemGreen = buildBankReauditItem(qGreen, {
    id: 'g1',
    bloque: 'TEORIA',
    tema: 2,
    enunciado: qGreen.enunciado,
    opciones: qGreen.opciones,
    permitirBarajado: true,
    retroalimentacion: qGreen.retroalimentacion,
    actualizadaBOE: true,
    claveCorregida: false,
    textoActualizado: false,
    anulable: false,
    cumpleEnunciadoA: true,
    cumpleEnunciadoB: false,
    cumpleEnunciadoC: false,
  });

  let itemYellow = buildBankReauditItem(qYellow, {
    id: 'y1',
    bloque: 'TEORIA',
    tema: 2,
    enunciado: qYellow.enunciado,
    opciones: [
      { texto: qYellow.opciones[0].texto, esCorrecta: false },
      { texto: qYellow.opciones[1].texto, esCorrecta: true },
      { texto: qYellow.opciones[2].texto, esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Corregida.',
    actualizadaBOE: false,
    claveCorregida: true,
    textoActualizado: false,
    anulable: false,
    cumpleEnunciadoA: false,
    cumpleEnunciadoB: true,
    cumpleEnunciadoC: false,
  });

  // One-tap quick switch to C (index 2)
  itemYellow = applyQuickCorrectIndexToReauditItem(itemYellow, 2);
  assert.equal(itemYellow.proposedCorrectIndex, 2);
  assert.equal(itemYellow.proposed.opciones[2].esCorrecta, true);
  assert.equal(itemYellow.action, 'update');

  // Inline edit preserves id and origen
  itemYellow = applyInlineEditToReauditItem(itemYellow, {
    bloque: 'TEORIA',
    tema: 2,
    enunciado: 'Enunciado editado manualmente en Staging para mayor claridad.',
    optionTexts: ['Opción A editada', 'Opción B editada', 'Opción C editada'],
    correctIdx: 2,
    retroalimentacion: 'Explicación revisada.',
  });
  assert.equal(itemYellow.proposed.id, 'y1');
  assert.equal(itemYellow.proposed.origen, 'PDF B');

  let itemRedKeep = buildBankReauditItem(qRedKeep, {
    id: 'r_keep',
    bloque: 'TEORIA',
    tema: 2,
    enunciado: qRedKeep.enunciado,
    opciones: qRedKeep.opciones,
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: false,
    claveCorregida: false,
    textoActualizado: false,
    anulable: true,
    motivoAnulable: 'Ambigua',
  });
  // User decides to uncheck deletion and keep it
  itemRedKeep = toggleReauditItemAction(itemRedKeep);
  assert.equal(itemRedKeep.action, 'keep');

  const itemRedDelete = buildBankReauditItem(
    qRedDelete,
    {
      id: 'r_del',
      bloque: 'TEORIA',
      tema: 2,
      enunciado: qRedDelete.enunciado,
      opciones: qRedDelete.opciones,
      permitirBarajado: true,
      retroalimentacion: '',
      actualizadaBOE: false,
      claveCorregida: false,
      textoActualizado: false,
      anulable: false,
      cumpleEnunciadoA: true,
      cumpleEnunciadoB: false,
      cumpleEnunciadoC: false,
    },
    { duplicateOfId: 'g1', duplicateOfEnunciado: qGreen.enunciado }
  );
  assert.equal(itemRedDelete.category, 'roja');
  assert.equal(itemRedDelete.action, 'delete');

  const allItems = [itemGreen, itemYellow, itemRedKeep, itemRedDelete];
  const sum = summarizeBankReaudit(allItems);
  assert.equal(sum.sinCambios, 1);
  assert.equal(sum.modificadas, 1);
  assert.equal(sum.rojas, 2);
  assert.equal(sum.incidencias, 3);

  const plan = buildReauditCommitPlan(allItems);
  assert.deepEqual(plan.deleteIds, ['r_del']);
  assert.equal(plan.updates.length, 3);
  assert.ok(plan.updates.every((q) => q.auditVersion === CURRENT_AUDIT_VERSION));
  assert.equal(plan.updatedContentCount, 1);
  assert.equal(plan.keptStampedCount, 2);
  assert.equal(plan.deletedCount, 1);
});

test('formatReauditBatchHttpError always includes HTTP status and concrete reason across 404, 429, 503, and apiError', () => {
  const static404 = formatReauditBatchHttpError({
    status: 404,
    batchNumber: 1,
    totalBatches: 1,
    rawBody: '<html><body>404: NOT_FOUND</body></html>',
  });
  assert.match(static404, /Error en el lote 1 de 1 \(HTTP 404\):/);
  assert.match(static404, /\/api\/study\/reaudit-bank-batch/);

  const model404 = formatReauditBatchHttpError({
    status: 404,
    batchNumber: 2,
    totalBatches: 3,
    rawBody: 'models/gemini-1.5-flash is not found',
  });
  assert.match(model404, /Error en el lote 2 de 3 \(HTTP 404\):/);
  assert.match(model404, /modelo de Gemini no encontrado/i);

  const structured403 = formatReauditBatchHttpError({
    status: 403,
    batchNumber: 1,
    totalBatches: 2,
    apiError: 'La clave GEMINI_API_KEY es inválida o no tiene permisos (HTTP 403).',
  });
  assert.match(structured403, /Error en el lote 1 de 2 \(HTTP 403\): La clave GEMINI_API_KEY/);
  assert.doesNotMatch(structured403, /\(HTTP 403\).*\(HTTP 403\)/);

  const quota429 = formatReauditBatchHttpError({
    status: 429,
    batchNumber: 1,
    totalBatches: 1,
  });
  assert.match(quota429, /\(HTTP 429\):.*cuota/i);

  const missingKey503 = formatReauditBatchHttpError({
    status: 503,
    batchNumber: 1,
    totalBatches: 1,
  });
  assert.match(missingKey503, /\(HTTP 503\):.*GEMINI_API_KEY/);
});

test('isNonRetryableReauditConfigError fails fast on missing key and auth errors while allowing transient 503 retries', () => {
  assert.equal(
    isNonRetryableReauditConfigError({ status: 503, errorCode: 'MISSING_API_KEY' }),
    true
  );
  assert.equal(
    isNonRetryableReauditConfigError({
      status: 503,
      apiError: 'No se encontró GEMINI_API_KEY en el servidor.',
    }),
    true
  );
  assert.equal(isNonRetryableReauditConfigError({ status: 403 }), true);
  assert.equal(
    isNonRetryableReauditConfigError({
      status: 503,
      apiError: 'El modelo de Gemini está temporalmente sobrecargado.',
    }),
    false
  );
});
