import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStagedImportItems,
  detectExpired2026Provision,
  evaluateSingleValidOptionRule,
  isOrthographyOrGrammarQuestion,
  normalizeImportTypography,
  normalizeStemForDuplicateCheck,
  preCleanCandidateQuestion,
  preCleanOption,
  preCleanStem,
  preserveOriginalOrthographyOptions,
  stripAcademyArtifacts,
  stripAnswerMarksFromOption,
  summarizeStagingCounts,
  updateStagedItemAfterEdit,
} from './importAuditPipeline';
import type { StudyQuestion } from '../types/study';

test('stripAnswerMarksFromOption removes (X), [X], *, ✓ and reports detection', () => {
  const r1 = stripAnswerMarksFromOption('72 horas máximo (X)');
  assert.equal(r1.text, '72 horas máximo');
  assert.equal(r1.hadAnswerMark, true);

  const r2 = stripAnswerMarksFromOption('[x] Dirección General de la Policía');
  assert.equal(r2.text, 'Dirección General de la Policía');
  assert.equal(r2.hadAnswerMark, true);

  const r3 = stripAnswerMarksFromOption('Tribunal de Instancia *');
  assert.equal(r3.text, 'Tribunal de Instancia');
  assert.equal(r3.hadAnswerMark, true);

  const r4 = stripAnswerMarksFromOption('Opción limpia sin marca');
  assert.equal(r4.text, 'Opción limpia sin marca');
  assert.equal(r4.hadAnswerMark, false);
});

test('stripAcademyArtifacts strips academy names, watermarks, copyright, simulacro tags and page numbers', () => {
  const r1 = stripAcademyArtifacts(
    '¿Quién dirige el CITCO? DEPOL RESERVADOS TODOS LOS DERECHOS SIMULACRO INTENSIVO 4 - 12 -'
  );
  assert.equal(r1.text, '¿Quién dirige el CITCO?');
  assert.equal(r1.cleaned, true);

  const r2 = stripAcademyArtifacts(
    'GEOPOL · JURISPOL · EBPOL · ZETAPOL · ACOPOL · PROVANCE Pág. 8/20 www.oposicionespolicianacional.com'
  );
  assert.equal(r2.text, '');
});

test('normalizeImportTypography fixes numbering dashes, OCR hyphenation and inline gaps', () => {
  assert.equal(
    normalizeImportTypography('2. - La Constitu- ción española establece ___ días y [...] meses.'),
    '2. La Constitución española establece ______ días y ______ meses.'
  );
  assert.equal(
    normalizeImportTypography('Complete el hueco: (.....) es competente.'),
    'Complete el hueco: ______ es competente.'
  );
});

test('preCleanCandidateQuestion extracts inline answer mark and strips academy dirt', () => {
  const cleaned = preCleanCandidateQuestion({
    tempId: 'cand_1',
    enunciado: '2. - ¿Cuál es el plazo máximo de detención preventiva? DEPOL Pág. 3',
    opciones: [
      'a) 48 horas RESERVADOS TODOS LOS DERECHOS',
      'b) 72 horas (X)',
      'c) 24 horas GEOPOL',
    ],
    origen: 'SIM-01.pdf',
  });

  assert.equal(cleaned.enunciado, '¿Cuál es el plazo máximo de detención preventiva?');
  assert.deepEqual(cleaned.opciones, ['48 horas', '72 horas', '24 horas']);
  assert.equal(cleaned.pdfOriginalCorrecta, 1);
  assert.ok(cleaned.preCleanApplied.length > 0);
});

test('normalizeStemForDuplicateCheck ignores accents, case and punctuation', () => {
  const a = normalizeStemForDuplicateCheck('¿Cuál es el órgano competente, según el RD 207/2024?');
  const b = normalizeStemForDuplicateCheck('cual es el organo competente segun el rd 207 2024');
  assert.equal(a, b);
});

test('buildStagedImportItems classifies verdes, amarillas and rojas with strict Schema v2 and duplicate detection', () => {
  const existingBank: StudyQuestion[] = [
    {
      id: 'existing_1',
      bloque: 'TEORIA',
      tema: 2,
      enunciado: '¿Cuál es la forma política del Estado español?',
      opciones: [
        { texto: 'Monarquía parlamentaria', esCorrecta: true },
        { texto: 'República federal', esCorrecta: false },
        { texto: 'Monarquía absoluta', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Art. 1.3 CE.',
      actualizadaBOE: true,
      origen: 'Banco',
    },
  ];

  const staged = buildStagedImportItems({
    existingBank,
    sourceFileName: 'simulacro_test.pdf',
    auditedItems: [
      // 1. Verde: clean, Ortografía goes in TEORIA tema 36
      {
        tempId: 'q1',
        bloque: 'TEORIA',
        tema: 36,
        enunciado: 'Señale la palabra correctamente acentuada según la RAE:',
        opciones: [
          { texto: 'Exámen', esCorrecta: false },
          { texto: 'Examen', esCorrecta: true },
          { texto: 'Exámén', esCorrecta: false },
        ],
        retroalimentacion: 'Palabra llana acabada en n: no lleva tilde (Ortografía RAE).',
        actualizadaBOE: false,
        anulable: false,
        respuestaCorregida: false,
      },
      // 2. Amarilla: actualizadaBOE = true (RD 207/2024) + dependent option pinned to c)
      {
        tempId: 'q2',
        bloque: 'TEORIA',
        tema: 7,
        enunciado: 'Conforme al RD 207/2024, ¿qué órgano actúa como Punto Nacional de Contacto ORA?',
        opciones: [
          { texto: 'Ambas son correctas', esCorrecta: false },
          { texto: 'El CITCO', esCorrecta: true },
          { texto: 'La Subsecretaría del Interior', esCorrecta: false },
        ],
        retroalimentacion: 'Art. 2 RD 207/2024: el CITCO ejerce como Punto Nacional de Contacto ORA.',
        actualizadaBOE: true,
        notaActualizacion: 'Actualizada al RD 207/2024 de estructura orgánica del Ministerio del Interior.',
        anulable: false,
        respuestaCorregida: false,
      },
      // 3. Amarilla: respuestaCorregida = true + INGLES bloque with tema null
      {
        tempId: 'q3',
        bloque: 'INGLES',
        tema: 12, // should be forced to null for INGLES
        enunciado: 'Choose the correct past participle of "begin":',
        opciones: [
          { texto: 'Began', esCorrecta: false },
          { texto: 'Begun', esCorrecta: true },
          { texto: 'Begined', esCorrecta: false },
        ],
        pdfOriginalCorrecta: 0,
        retroalimentacion: 'Irregular verb: begin - began - begun.',
        actualizadaBOE: false,
        anulable: false,
        respuestaCorregida: true,
        motivoCambioRespuesta: 'El PDF marcaba "Began" (past simple), pero el participio es "Begun".',
      },
      // 4. Roja: ANULABLE
      {
        tempId: 'q4',
        bloque: 'TEORIA',
        tema: 15,
        enunciado: 'Señale la incorrecta sobre la LO 4/2015:',
        opciones: [
          { texto: 'Es una ley orgánica', esCorrecta: true },
          { texto: 'Regula la seguridad ciudadana', esCorrecta: false },
          { texto: 'Aprobada en 2015', esCorrecta: false },
        ],
        retroalimentacion: 'Las tres opciones son verdaderas.',
        actualizadaBOE: false,
        anulable: true,
        motivoAnulable: 'Pide la incorrecta pero las 3 opciones son ciertas.',
        respuestaCorregida: false,
      },
      // 5. Roja: DUPLICADA against existingBank (different punctuation/accents)
      {
        tempId: 'q5',
        bloque: 'TEORIA',
        tema: 2,
        enunciado: 'Cual es la forma politica del Estado espanol',
        opciones: [
          { texto: 'Monarquía parlamentaria', esCorrecta: true },
          { texto: 'República', esCorrecta: false },
          { texto: 'Dictadura', esCorrecta: false },
        ],
        retroalimentacion: 'Art. 1.3 CE.',
        actualizadaBOE: false,
        anulable: false,
        respuestaCorregida: false,
      },
    ],
  });

  assert.equal(staged.length, 5);

  // q1: verde, selected by default
  assert.equal(staged[0].status, 'verde');
  assert.equal(staged[0].selected, true);
  assert.equal(staged[0].question.bloque, 'TEORIA');
  assert.equal(staged[0].question.tema, 36);

  // q2: amarilla, selected by default, dependent option pinned to c)
  assert.equal(staged[1].status, 'amarilla');
  assert.equal(staged[1].selected, true);
  assert.ok(staged[1].flags.includes('ACTUALIZADA_BOE'));
  assert.equal(staged[1].question.permitirBarajado, false);
  assert.equal(staged[1].question.opciones[2].texto, 'Ambas son correctas');
  assert.equal(staged[1].question.opciones.find((o) => o.esCorrecta)?.texto, 'El CITCO');

  // q3: amarilla (RESPUESTA_CORREGIDA), INGLES with tema === null
  assert.equal(staged[2].status, 'amarilla');
  assert.equal(staged[2].selected, true);
  assert.ok(staged[2].flags.includes('RESPUESTA_CORREGIDA'));
  assert.equal(staged[2].question.bloque, 'INGLES');
  assert.equal(staged[2].question.tema, null);

  // q4: roja (ANULABLE), unselected by default
  assert.equal(staged[3].status, 'roja');
  assert.equal(staged[3].selected, false);
  assert.ok(staged[3].flags.includes('ANULABLE'));

  // q5: roja (DUPLICADA), unselected by default
  assert.equal(staged[4].status, 'roja');
  assert.equal(staged[4].selected, false);
  assert.ok(staged[4].flags.includes('DUPLICADA'));

  const counts = summarizeStagingCounts(staged);
  assert.equal(counts.total, 5);
  assert.equal(counts.verdes, 1);
  assert.equal(counts.amarillas, 2);
  assert.equal(counts.rojas, 2);
  assert.equal(counts.selected, 3);

  // Editing q4 to fix the stem and unmark anulable transitions it to verde + selected
  const fixedQ4 = updateStagedItemAfterEdit(
    staged[3],
    {
      bloque: 'TEORIA',
      tema: 15,
      enunciado: '¿Qué ley orgánica regula la protección de la seguridad ciudadana?',
      opciones: [
        { texto: 'LO 4/2015', esCorrecta: true },
        { texto: 'LO 1/1992', esCorrecta: false },
        { texto: 'LO 2/1986', esCorrecta: false },
      ],
      retroalimentacion: 'LO 4/2015, de 30 de marzo, de protección de la seguridad ciudadana.',
      actualizadaBOE: false,
      anulable: false,
    },
    existingBank,
    staged
  );
  assert.equal(fixedQ4.status, 'verde');
  assert.equal(fixedQ4.selected, true);
  assert.equal(fixedQ4.anulable, false);
});

test('preCleanStem and preCleanOption cleanly handle mixed academy & OCR noise', () => {
  const s = preCleanStem('14.- Según la LO 1/2025, la Sección de Instruc- ción... JURISPOL');
  assert.equal(s.text, 'Según la LO 1/2025, la Sección de Instrucción...');

  const o = preCleanOption('c) Todas las anteriores son correctas [X] PROVANCE');
  assert.equal(o.text, 'Todas las anteriores son correctas');
  assert.equal(o.hadAnswerMark, true);
});

test('buildStagedImportItems guarantees unique tempIds when multiple PDF chunks return q_1, q_2, q_3', () => {
  const makeItem = (tempId: string, stem: string) => ({
    tempId,
    bloque: 'TEORIA' as const,
    tema: 1,
    enunciado: stem,
    opciones: [
      { texto: 'Opción 1', esCorrecta: true },
      { texto: 'Opción 2', esCorrecta: false },
      { texto: 'Opción 3', esCorrecta: false },
    ] as [
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean },
    ],
    retroalimentacion: 'Explicación',
    actualizadaBOE: true,
    anulable: false,
    respuestaCorregida: false,
  });

  const staged = buildStagedImportItems({
    existingBank: [],
    sourceFileName: 'multi_pdf.pdf',
    auditedItems: [
      makeItem('q_1', 'Pregunta uno PDF A'),
      makeItem('q_2', 'Pregunta dos PDF A'),
      makeItem('q_3', 'Pregunta tres PDF A'),
      makeItem('q_1', 'Pregunta uno PDF B'),
      makeItem('q_2', 'Pregunta dos PDF B'),
      makeItem('q_3', 'Pregunta tres PDF B'),
    ],
  });

  const ids = staged.map((s) => s.tempId);
  assert.equal(new Set(ids).size, 6);
  assert.deepEqual(ids, ['q_1', 'q_2', 'q_3', 'q_1_2', 'q_2_2', 'q_3_2']);
});

test('orthography protection detects spelling/accent/lexicon stems and restores literal PDF misspellings', () => {
  assert.equal(isOrthographyOrGrammarQuestion('Señale la palabra correctamente escrita:'), true);
  assert.equal(isOrthographyOrGrammarQuestion('Indique cuál contiene un error ortográfico:'), true);
  assert.equal(isOrthographyOrGrammarQuestion('¿Qué palabra llana está mal acentuada?'), true);
  assert.equal(
    isOrthographyOrGrammarQuestion('Conforme al art. 54 de la Ley 40/2015, indique el principio correcto:', 5),
    false
  );

  // Even if Gemini silently "fixed" deliberate misspellings in options, literal PDF options are restored
  const preserved = preserveOriginalOrthographyOptions({
    enunciado: 'Señale la palabra incorrectamente escrita:',
    tema: 36,
    originalOptions: ['a) Extrangero (X)', 'b) Exámen', 'c) Garaje'],
    auditedOptions: [
      { texto: 'Extranjero', esCorrecta: true },
      { texto: 'Examen', esCorrecta: false },
      { texto: 'Garaje', esCorrecta: false },
    ],
  });

  assert.equal(preserved.restored, true);
  assert.deepEqual(
    preserved.opciones.map((o) => o.texto),
    ['Extrangero', 'Exámen', 'Garaje']
  );
  assert.equal(preserved.opciones[0].esCorrecta, true);
});

test('strict single-answer evaluation forces ANULABLE (roja) when 2+ options or 0 options satisfy the stem', () => {
  const twoValid = evaluateSingleValidOptionRule({
    cumpleA: true,
    cumpleB: true,
    cumpleC: false,
    analisisOpciones: 'Tanto a) como b) reproducen literales ciertos del art. 14 CE.',
    currentAnulable: false,
    currentCorrecta: 0,
  });
  assert.equal(twoValid.anulable, true);
  assert.match(twoValid.motivoAnulable || '', /a\) y b\)/);

  const zeroValid = evaluateSingleValidOptionRule({
    cumpleA: false,
    cumpleB: false,
    cumpleC: false,
    analisisOpciones: 'Pide la incorrecta pero las tres son jurídicamente verdaderas.',
    currentAnulable: false,
    currentCorrecta: 2,
  });
  assert.equal(zeroValid.anulable, true);
  assert.match(zeroValid.motivoAnulable || '', /Ninguna de las tres opciones/);

  // Integration through buildStagedImportItems: lands in Staging as roja (ANULABLE), unselected
  const staged = buildStagedImportItems({
    existingBank: [],
    sourceFileName: 'test_constitucion.pdf',
    auditedItems: [
      {
        tempId: 'multi_true',
        bloque: 'TEORIA',
        tema: 2,
        enunciado: 'Señale la afirmación correcta sobre el artículo 17 de la Constitución Española:',
        opciones: [
          { texto: 'Toda persona tiene derecho a la libertad y a la seguridad.', esCorrecta: true },
          { texto: 'La detención preventiva no podrá durar más del tiempo estrictamente necesario.', esCorrecta: false },
          { texto: 'El plazo máximo de detención preventiva es de 96 horas.', esCorrecta: false },
        ] as [
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
        ],
        cumpleEnunciadoA: true,
        cumpleEnunciadoB: true,
        cumpleEnunciadoC: false,
        analisisOpciones: 'Tanto a) como b) son literales exactos del art. 17 CE.',
        retroalimentacion: 'Art. 17.1 y 17.2 CE.',
        actualizadaBOE: false,
        anulable: false, // Even if AI forgot to toggle anulable=true, code enforces it!
        respuestaCorregida: false,
      },
    ],
  });

  assert.equal(staged.length, 1);
  assert.equal(staged[0].anulable, true);
  assert.equal(staged[0].status, 'roja');
  assert.equal(staged[0].selected, false);
  assert.ok(staged[0].flags.includes('ANULABLE'));
});

test('2026 temporal validity guard flags expired DA 8ª Ley de Memoria Democrática deadline as ANULABLE', () => {
  const reason = detectExpired2026Provision(
    'Conforme a la Disposición Adicional 8ª de la Ley 20/2022 de Memoria Democrática, ¿qué plazo existe actualmente para optar a la nacionalidad española?',
    ['Dos años prorrogables un año más', 'Cinco años', 'Indefinido']
  );
  assert.ok(reason !== null);
  assert.match(reason!, /octubre de 2025/i);

  const staged = buildStagedImportItems({
    existingBank: [],
    sourceFileName: 'extranjeria_lmd.pdf',
    auditedItems: [
      {
        tempId: 'lmd_expired',
        bloque: 'TEORIA',
        tema: 1,
        enunciado:
          'Según la DA 8ª de la Ley 20/2022 de Memoria Democrática, el plazo para solicitar la nacionalidad española es de:',
        opciones: [
          { texto: 'Dos años desde su entrada en vigor, prorrogable un año.', esCorrecta: true },
          { texto: 'Cuatro años.', esCorrecta: false },
          { texto: 'Diez años.', esCorrecta: false },
        ] as [
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
        ],
        retroalimentacion: 'DA 8ª Ley 20/2022.',
        actualizadaBOE: false,
        anulable: false,
        respuestaCorregida: false,
      },
    ],
  });

  assert.equal(staged[0].anulable, true);
  assert.equal(staged[0].status, 'roja');
  assert.equal(staged[0].selected, false);
  assert.match(staged[0].motivoAnulable || '', /octubre de 2025/i);
});
