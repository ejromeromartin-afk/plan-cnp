import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyStateData,
} from '../types/study';
import {
  applySelectedTopicAuditProposals,
  applyTopicVerificationVerdicts,
  buildPhase1DeterministicAuditProposals,
  buildPhase2AiAuditProposals,
  classifyQuestionTopicLocally,
  classifyQuestionWithStrictHierarchy,
  countPendingTopicVerification,
  isTopicVerified,
  pickPendingTopicVerificationBatch,
  reclassifyQuestionBankLocally,
} from './topicClassifier';
import { buildStudyQuizQuestions } from './studyEngine';
import {
  CLOUD_STROKES_MAX_JSON_LENGTH,
  serializeStrokesOnlyForCloud,
  type PdfAnnotationsByPage,
} from './pdfAnnotations';

function makeQ(
  id: string,
  tema: number | null,
  enunciado: string,
  retroalimentacion = '',
  optTexts: [string, string, string] = ['Opción A', 'Opción B', 'Opción C'],
  extra: Partial<StudyQuestion> = {}
): StudyQuestion {
  return {
    id,
    bloque: tema === null ? 'INGLES' : 'TEORIA',
    tema,
    enunciado,
    opciones: [
      { texto: optTexts[0], esCorrecta: true },
      { texto: optTexts[1], esCorrecta: false },
      { texto: optTexts[2], esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion,
    actualizadaBOE: true,
    origen: 'test-fixture',
    ...extra,
  };
}

const EMPTY_STUDY_STATE: StudyStateData = {
  cutoff: 5,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

test('classifies misassigned Tema 10 questions into their true CNP 45-topic syllabus numbers', () => {
  const cases: Array<{ label: string; question: StudyQuestion; expectedTema: number }> = [
    {
      label: 'Código Civil capacidad jurídica -> Tema 1',
      question: makeQ(
        'c1',
        10,
        'Según el Código Civil, ¿cuándo se adquiere la personalidad y la capacidad jurídica?',
        'Artículos 29 y 30 del Código Civil: el nacimiento determina la personalidad.'
      ),
      expectedTema: 1,
    },
    {
      label: 'Constitución Española derechos fundamentales Título I -> Tema 2',
      question: makeQ(
        'c2',
        10,
        'Según el Título I de la Constitución Española, ¿qué derechos fundamentales de la Sección 1.ª del Capítulo II gozan de recurso de amparo ante el Tribunal Constitucional?',
        'Artículos 14 a 29 y 30.2 de la Constitución Española (derechos fundamentales y libertades públicas).'
      ),
      expectedTema: 2,
    },
    {
      label: 'Constitución Española reforma constitucional Título X -> Tema 3',
      question: makeQ(
        'c3',
        10,
        'Según el Título X de la Constitución Española, ¿qué mayoría exige la reforma agravada del artículo 168 CE?',
        'Dos tercios de cada Cámara y disolución de las Cortes Generales.'
      ),
      expectedTema: 3,
    },
    {
      label: 'AGE Ley 40/2015 -> Tema 5',
      question: makeQ(
        'c5',
        10,
        'Conforme a la Ley 40/2015 de Régimen Jurídico del Sector Público, ¿qué órgano superior dirige la Administración General del Estado en cada Ministerio?',
        'Ministros y Secretarios de Estado como órganos superiores de la AGE.'
      ),
      expectedTema: 5,
    },
    {
      label: 'TREBEP funcionarios -> Tema 6',
      question: makeQ(
        'c6',
        10,
        'Según el Real Decreto Legislativo 5/2015 (TREBEP), ¿qué situación administrativa corresponde a los funcionarios públicos por prestación de servicios en el sector público?',
        'Art. 85 TREBEP sobre situaciones administrativas de los funcionarios de carrera.'
      ),
      expectedTema: 6,
    },
    {
      label: 'LO 4/2010 régimen disciplinario Policía Nacional -> Tema 8',
      question: makeQ(
        'c8',
        10,
        'Conforme a la LO 4/2010 de Régimen Disciplinario del Cuerpo Nacional de Policía, ¿cuándo prescribe una falta muy grave en el expediente disciplinario?',
        'A los tres años desde su comisión según la LO 4/2010.'
      ),
      expectedTema: 8,
    },
    {
      label: 'LO 2/1986 Fuerzas y Cuerpos de Seguridad -> Tema 9',
      question: makeQ(
        'c9',
        10,
        'Según la Ley Orgánica 2/1986 de Fuerzas y Cuerpos de Seguridad, ¿a quién corresponde la competencia exclusiva sobre expedición del DNI y pasaportes?',
        'Al Cuerpo Nacional de Policía conforme al art. 12 LO 2/1986.'
      ),
      expectedTema: 9,
    },
    {
      label: 'Expulsión y CIE extranjería sancionador -> Tema 11',
      question: makeQ(
        'c11',
        10,
        'En el procedimiento preferente de expulsión de extranjeros, ¿cuál es el plazo máximo de internamiento en un Centro de Internamiento de Extranjeros (CIE)?',
        '60 días según el artículo 62 de la LO 4/2000 sobre infracciones y sanciones.'
      ),
      expectedTema: 11,
    },
    {
      label: 'Código Penal retroactividad y tentativa -> Tema 16',
      question: makeQ(
        'c16',
        10,
        'Según el Código Penal, ¿qué efecto tiene la retroactividad de las leyes penales favorables al reo respecto al artículo 15 sobre tentativa?',
        'Artículos 2.2 y 15 del Código Penal sobre aplicación de la ley penal y tentativa.'
      ),
      expectedTema: 16,
    },
    {
      label: 'Código Penal delitos contra las personas -> Tema 17',
      question: makeQ(
        'c17',
        10,
        'En el delito de riña tumultuaria del artículo 154 del Código Penal y los delitos de lesiones, ¿qué requisito exige el tipo?',
        'Utilizar medios o instrumentos que pongan en peligro la vida o integridad de las personas.'
      ),
      expectedTema: 17,
    },
    {
      label: 'LECrim detención y habeas corpus -> Tema 21',
      question: makeQ(
        'c21',
        10,
        'Conforme a la Ley de Enjuiciamiento Criminal (LECrim) y la LO 6/1984 de Habeas Corpus, ¿qué juez es competente para conocer la solicitud?',
        'El Juez de Instrucción del lugar en que se encuentre la persona privada de libertad.'
      ),
      expectedTema: 21,
    },
    {
      label: 'PRL normativa de desarrollo RD 39/1997 -> Tema 25',
      question: makeQ(
        'c25',
        10,
        'Según el Real Decreto 39/1997 por el que se aprueba el Reglamento de los Servicios de Prevención, ¿qué modalidad organizativa exige un servicio de prevención propio?',
        'RD 39/1997 Reglamento de los Servicios de Prevención.'
      ),
      expectedTema: 25,
    },
    {
      label: 'Protección de Datos LO 3/2018 -> Tema 26',
      question: makeQ(
        'c26',
        10,
        'Según el RGPD y la LO 3/2018 de Protección de Datos Personales y garantía de los derechos digitales, ¿ante qué autoridad se reclaman los derechos ARSOPOL?',
        'Ante la Agencia Española de Protección de Datos (AEPD).'
      ),
      expectedTema: 26,
    },
    {
      label: 'Derechos Humanos DUDH -> Tema 27',
      question: makeQ(
        'c27',
        10,
        '¿En qué año aprobó la Asamblea General de la ONU la Declaración Universal de Derechos Humanos y cuál es la sede del Tribunal Europeo de Derechos Humanos?',
        '1948 y Estrasburgo (Convenio Europeo de Derechos Humanos).'
      ),
      expectedTema: 27,
    },
  ];

  for (const c of cases) {
    const res = classifyQuestionTopicLocally(c.question);
    assert.equal(
      res.bestTema,
      c.expectedTema,
      `${c.label}: expected Tema ${c.expectedTema}, got ${res.bestTema} (score=${res.bestScore}, currentScore=${res.currentScore})`
    );
    assert.equal(
      res.shouldReassign,
      true,
      `${c.label}: expected shouldReassign=true`
    );
  }
});

test('keeps genuine Tema 10 Extranjería I questions in Tema 10 and moves misfiled Extranjería I into Tema 10', () => {
  const genuineT10 = [
    makeQ(
      't10_a',
      10,
      'Según la LO 4/2000 y el RD 1155/2024 (Reglamento de Extranjería), ¿cuál es la duración máxima de la situación de estancia de corta duración en España?',
      '90 días por cada período de 180 días en el espacio Schengen.'
    ),
    makeQ(
      't10_b',
      10,
      'Conforme al Real Decreto 240/2007 sobre ciudadanos de la Unión Europea, ¿en qué plazo deben solicitar el certificado de registro de ciudadano de la Unión?',
      'En el plazo de tres meses contados desde la fecha de entrada en España.'
    ),
    makeQ(
      't10_c',
      10,
      'En materia de extranjería (LO 4/2000), ¿qué autorización de residencia temporal por circunstancias excepcionales corresponde al arraigo sociolaboral?',
      'Residencia temporal regulada en el RD 1155/2024 de Extranjería.'
    ),
  ];

  for (const q of genuineT10) {
    const res = classifyQuestionTopicLocally(q);
    assert.equal(
      res.shouldReassign,
      false,
      `${q.id} should stay in Tema 10 (got ${res.bestTema})`
    );
    assert.equal(
      res.isSuspectForCurrentTema,
      false,
      `${q.id} should not be flagged suspect`
    );
  }

  // Misfiled Extranjería I currently tagged Tema 3 should move to Tema 10
  const misfiledIntoT3 = makeQ(
    't10_misfiled',
    3,
    'Según el Real Decreto 240/2007 sobre libre circulación de ciudadanos de la Unión, ¿cuándo procede expedir la tarjeta de residencia de familiar de ciudadano de la Unión?',
    'Para familiares no comunitarios que acompañen o se reúnan por más de tres meses.'
  );
  const bankRes = reclassifyQuestionBankLocally([misfiledIntoT3, ...genuineT10]);
  assert.equal(bankRes.movedCount, 1);
  assert.equal(bankRes.nextQuestions[0].tema, 10);
});

test('pickPendingTopicVerificationBatch prioritizes suspect priority-topic questions first', () => {
  const verifiedT10 = makeQ(
    'v10',
    10,
    'Pregunta ya verificada de estancia de corta duración LO 4/2000',
    '',
    ['A', 'B', 'C'],
    { topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION }
  );
  const suspectT10 = makeQ(
    's10',
    10,
    'Según el Código Penal, ¿qué es la tentativa acabada?',
    'Artículo 16 del Código Penal.'
  );
  const cleanUnverifiedT10 = makeQ(
    'u10',
    10,
    'Plazo para solicitar el visado de estancia conforme a la LO 4/2000.',
    'Ley Orgánica 4/2000 de Extranjería.'
  );
  const otherTopic = makeQ(
    'u2',
    2,
    'La Constitución Española de 1978 consta de 169 artículos.'
  );

  assert.equal(isTopicVerified(verifiedT10), true);
  assert.equal(isTopicVerified(suspectT10), false);
  assert.equal(
    countPendingTopicVerification([verifiedT10, suspectT10, cleanUnverifiedT10, otherTopic]),
    3
  );

  const batchRestricted = pickPendingTopicVerificationBatch(
    [otherTopic, verifiedT10, cleanUnverifiedT10, suspectT10],
    { batchSize: 10, priorityTemas: [10], restrictToPriorityTemas: true }
  );
  assert.deepEqual(
    batchRestricted.map((q) => q.id),
    ['s10', 'u10']
  );

  const applied = applyTopicVerificationVerdicts(batchRestricted, [
    { id: 's10', bloque: 'TEORIA', tema: 16, motivo: 'Código Penal parte general' },
    { id: 'u10', bloque: 'TEORIA', tema: 10, motivo: 'LO 4/2000 Extranjería I' },
  ]);
  assert.equal(applied.movedCount, 1);
  assert.equal(applied.confirmedCount, 1);
  assert.equal(applied.updates.find((u) => u.id === 's10')?.tema, 16);
  assert.equal(
    applied.updates.find((u) => u.id === 's10')?.topicVerifiedVersion,
    CURRENT_TOPIC_AUDIT_VERSION
  );
});

test('buildStudyQuizQuestions prioritizes topic-verified and non-suspect questions over suspect ones', () => {
  const verified1 = makeQ(
    'q_ver_1',
    10,
    'Estancia de corta duración LO 4/2000',
    'LO 4/2000 Extranjería',
    ['A', 'B', 'C'],
    { topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION }
  );
  const verified2 = makeQ(
    'q_ver_2',
    10,
    'Certificado de registro ciudadano UE RD 240/2007',
    'RD 240/2007 Extranjería',
    ['A', 'B', 'C'],
    { topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION }
  );
  const suspect = makeQ(
    'q_suspect',
    10,
    'Según el Código Civil, ¿cuándo se adquiere la capacidad jurídica?',
    'Código Civil art. 30'
  );

  const picked = buildStudyQuizQuestions(
    [suspect, verified1, verified2],
    {
      scope: 'temas',
      bloque: 'A',
      temas: [10],
      count: 2,
      mode: 'estudio',
      timerMode: 'none',
      customMins: 30,
    },
    EMPTY_STUDY_STATE
  );
  const ids = picked.questions.map((q) => q.id).sort();
  assert.deepEqual(ids, ['q_ver_1', 'q_ver_2']);
});

test('serializeStrokesOnlyForCloud strips all base64 images and enforces 64 KiB cap', () => {
  const pages: PdfAnnotationsByPage = {
    '1': Array.from({ length: 120 }, (_, i) => ({
      id: `s_${i}`,
      tool: 'pen',
      color: '#1e3a8a',
      width: 0.0025,
      opacity: 1,
      points: Array.from({ length: 30 }, (_, j) => ({
        x: Number(((j * 0.03) % 0.99).toFixed(4)),
        y: Number((((i + j) * 0.01) % 0.99).toFixed(4)),
        p: 0.5,
      })),
    })),
  };

  const cloudJson = serializeStrokesOnlyForCloud(pages);
  assert.ok(
    cloudJson.length <= CLOUD_STROKES_MAX_JSON_LENGTH,
    `Expected cloudJson <= ${CLOUD_STROKES_MAX_JSON_LENGTH}, got ${cloudJson.length}`
  );
  assert.equal(cloudJson.includes('_images'), false, 'Cloud JSON must never contain _images');
  assert.equal(cloudJson.includes('data:image/'), false, 'Cloud JSON must never contain base64 image data');

  // Also test tiny custom cap forces safe trimming without crashing
  const tinyCap = serializeStrokesOnlyForCloud(pages, 2000);
  assert.ok(tinyCap.length <= 2000, `Expected tinyCap <= 2000, got ${tinyCap.length}`);
  assert.doesNotThrow(() => JSON.parse(tinyCap));
});

test('Priority 2 deterministic disambiguation rules separate every classic confusing law pair', () => {
  const cases: Array<{ label: string; wrongTema: number; enunciado: string; retro?: string; expected: number }> = [
    {
      label: 'LO 4/2015 Seguridad Ciudadana -> T14',
      wrongTema: 22,
      enunciado: 'Según la LO 4/2015 de Protección de la Seguridad Ciudadana, ¿cuál es el plazo máximo de identificación en dependencias policiales?',
      expected: 14,
    },
    {
      label: 'Ley 4/2015 Estatuto de la Víctima -> T22',
      wrongTema: 14,
      enunciado: 'Conforme a la Ley 4/2015 del Estatuto de la Víctima del delito, ¿qué derecho tiene la víctima a recibir información desde el primer contacto?',
      expected: 22,
    },
    {
      label: 'LO 7/2021 Protección de Datos Penal -> T26',
      wrongTema: 35,
      enunciado: 'Según la LO 7/2021 de protección de datos personales tratados para fines de prevención e investigación penal, ¿quién designa al DPD?',
      expected: 26,
    },
    {
      label: 'Ley 7/2021 Cambio Climático / Agenda 2030 / ODS -> T35',
      wrongTema: 26,
      enunciado: 'La Ley 7/2021 de cambio climático y transición energética se alinea con la Agenda 2030 y los ODS sobre desarrollo sostenible.',
      expected: 35,
    },
    {
      label: 'RD 207/2024 Ministerio del Interior / DGCE / DGRIE -> T7',
      wrongTema: 8,
      enunciado: 'Según el RD 207/2024 de estructura orgánica básica del Ministerio del Interior, ¿de quién depende la Dirección General de Relaciones Internacionales y Extranjería (DGRIE)?',
      expected: 7,
    },
    {
      label: 'Orden INT/859/2023 / LO 9/2015 / LO 4/2010 -> T8',
      wrongTema: 7,
      enunciado: 'Conforme a la Orden INT/859/2023 y la LO 9/2015 de Régimen de Personal de la Policía Nacional, ¿qué comisaría general asume extranjería y fronteras?',
      expected: 8,
    },
    {
      label: 'RD 2/2006 PRL Policía Nacional -> T25 (NEVER T8!)',
      wrongTema: 8,
      enunciado: 'Según el RD 2/2006 sobre prevención de riesgos laborales en la actividad de los funcionarios del Cuerpo Nacional de Policía, ¿qué órgano asesora en seguridad y salud?',
      expected: 25,
    },
    {
      label: 'Ley 31/1995 PRL marco general -> T24',
      wrongTema: 25,
      enunciado: 'Según el artículo 14 de la Ley 31/1995 de Prevención de Riesgos Laborales, ¿qué derecho corresponde a los trabajadores frente a los riesgos laborales?',
      expected: 24,
    },
    {
      label: 'RD 67/2010 adaptación PRL en AGE -> T25',
      wrongTema: 24,
      enunciado: 'El RD 67/2010 regula la adaptación de la legislación de Prevención de Riesgos Laborales a la Administración General del Estado.',
      expected: 25,
    },
    {
      label: 'Apátridas RD 865/2001 -> T12',
      wrongTema: 10,
      enunciado: 'Conforme al RD 865/2001 por el que se aprueba el Reglamento de reconocimiento del estatuto de apátrida, ¿qué órgano instruye la solicitud?',
      expected: 12,
    },
    {
      label: 'Ley 5/2014 Seguridad Privada -> T13',
      wrongTema: 15,
      enunciado: 'Según la Ley 5/2014 de Seguridad Privada, ¿qué personal habilitado realiza servicios de vigilancia y protección de bienes?',
      expected: 13,
    },
    {
      label: 'Ley 8/2011 PIC / RDL 12/2018 NIS -> T15',
      wrongTema: 13,
      enunciado: 'Según la Ley 8/2011 de Protección de Infraestructuras Críticas y el RDL 12/2018 de seguridad de redes, ¿qué organismo coordina el sistema PIC?',
      expected: 15,
    },
    {
      label: 'Delitos contra la intimidad arts. 197-201 CP / art. 588 LECrim -> T20',
      wrongTema: 17,
      enunciado: 'En los delitos informáticos y descubrimiento de secretos del artículo 197 CP y las medidas tecnológicas del art. 588 LECrim, ¿qué se exige para la interceptación?',
      expected: 20,
    },
    {
      label: 'Ministerio Fiscal / Tribunal del Jurado / LO 1/2025 -> T21',
      wrongTema: 16,
      enunciado: 'Conforme a la LO 1/2025 de eficiencia del Servicio Público de Justicia y la Ley Orgánica del Tribunal del Jurado, ¿qué principio rige al Ministerio Fiscal?',
      expected: 21,
    },
    {
      label: 'Ley 39/2006 Dependencia -> T23',
      wrongTema: 22,
      enunciado: 'Según la Ley 39/2006 de Promoción de la Autonomía Personal y Atención a las personas en situación de dependencia, ¿cuántos grados de dependencia existen?',
      expected: 23,
    },
    {
      label: 'Vehículo prioritario / Señal V-1 / carril de emergencia -> T43',
      wrongTema: 44,
      enunciado: 'Según el RD 1428/2003, en conducción de vehículos prioritarios en servicio urgente con señal V-1, ¿cómo deben abrir el carril de emergencia los demás conductores?',
      expected: 43,
    },
    {
      label: 'Seguridad activa, pasiva, ADAS y tiempo de reacción -> T44',
      wrongTema: 43,
      enunciado: 'En la seguridad activa y pasiva del vehículo con sistemas ABS, ESP y ADAS, ¿cómo influye el tiempo de reacción en la distancia de detención?',
      expected: 44,
    },
    {
      label: 'PRL en Seguridad Vial, mantenimiento preventivo e in itinere -> T45',
      wrongTema: 43,
      enunciado: 'En materia de PRL en Seguridad Vial, ¿qué medidas incluye el mantenimiento preventivo del vehículo para evitar accidentes in itinere por fatiga al volante?',
      expected: 45,
    },
  ];

  for (const c of cases) {
    const q = makeQ(`dis_${c.expected}`, c.wrongTema, c.enunciado, c.retro ?? '');
    const res = classifyQuestionTopicLocally(q);
    assert.equal(
      res.bestTema,
      c.expected,
      `${c.label}: expected Tema ${c.expected}, got ${res.bestTema} (score=${res.bestScore}, current=${res.currentScore})`
    );
    assert.equal(res.shouldReassign, true, `${c.label}: expected shouldReassign=true`);
  }
});

test('Priority 1 explicit document tag overrides heuristics, and AI low confidence maps to 0 (never Tema 1)', () => {
  const qExplicit = makeQ(
    'p1_explicit',
    22,
    'Pregunta de texto breve sin norma explícita en el enunciado.',
    ''
  );
  const resP1 = classifyQuestionWithStrictHierarchy({
    explicitTopicHint: 'Tema 22: Estatuto de la víctima',
    question: qExplicit,
  });
  assert.equal(resP1.topicNumber, 22);
  assert.equal(resP1.source, 'explicit');

  const qUnclassified = makeQ('q_low_ai', 14, 'Pregunta confusa sin pistas claras.');
  const appliedLow = applyTopicVerificationVerdicts([qUnclassified], [
    { id: 'q_low_ai', bloque: 'TEORIA', topicNumber: 1, confidence: 'low', reason: 'Ambigua' },
  ]);
  assert.equal(appliedLow.updates[0].tema, 0);
  assert.equal(appliedLow.updates[0].topicNumber, 0);

  const aiProposals = buildPhase2AiAuditProposals([qUnclassified], [
    { id: 'q_low_ai', bloque: 'TEORIA', topicNumber: 99, confidence: 'low', reason: 'Sin certeza' },
  ]);
  assert.equal(aiProposals.length, 1);
  assert.equal(aiProposals[0].proposedTopicNumber, 0);
});

test('topicLocked=true is strictly respected by Phase 1 audit, Phase 2 AI, local reclassifier, and applySelectedTopicAuditProposals', () => {
  const lockedRd2 = makeQ(
    'q_locked',
    8,
    'Según el RD 2/2006 de prevención de riesgos laborales en la Policía Nacional, ¿qué órgano existe?',
    '',
    ['A', 'B', 'C'],
    { topicNumber: 8, topicLocked: true }
  );
  const unlockedRd2 = makeQ(
    'q_unlocked_rd2',
    8,
    'Conforme al RD 2/2006 de prevención de riesgos laborales en la actividad de los funcionarios del CNP, ¿cuál es su ámbito?',
    '',
    ['A', 'B', 'C'],
    { topicNumber: 8, topicLocked: false }
  );
  const unlockedLey4 = makeQ(
    'q_unlocked_ley4',
    14,
    'Conforme a la Ley 4/2015 del Estatuto de la Víctima del delito, ¿qué derecho asiste a la víctima?',
    '',
    ['A', 'B', 'C'],
    { topicNumber: 14 }
  );

  // Local reclassifier must skip lockedRd2
  const reclass = reclassifyQuestionBankLocally([lockedRd2, unlockedRd2]);
  assert.equal(reclass.nextQuestions.find((q) => q.id === 'q_locked')?.tema, 8);
  assert.equal(reclass.nextQuestions.find((q) => q.id === 'q_unlocked_rd2')?.tema, 25);

  // Phase 1 audit skips lockedRd2 and proposes fixes for unlockedRd2 (8 -> 25) and unlockedLey4 (14 -> 22)
  const phase1 = buildPhase1DeterministicAuditProposals([lockedRd2, unlockedRd2, unlockedLey4], 'all');
  assert.equal(phase1.skippedLockedCount, 1);
  assert.equal(phase1.proposals.length, 2);
  assert.equal(
    phase1.proposals.some((p) => p.questionId === 'q_locked'),
    false
  );
  assert.equal(
    phase1.proposals.find((p) => p.questionId === 'q_unlocked_rd2')?.proposedTopicNumber,
    25
  );
  assert.equal(
    phase1.proposals.find((p) => p.questionId === 'q_unlocked_ley4')?.proposedTopicNumber,
    22
  );

  // Apply only selected proposals and preserve original question IDs (stats/history intact)
  const { updatedQuestions, nextBank } = applySelectedTopicAuditProposals(
    [lockedRd2, unlockedRd2, unlockedLey4],
    phase1.proposals
  );
  assert.equal(updatedQuestions.length, 2);
  assert.equal(nextBank.find((q) => q.id === 'q_locked')?.tema, 8);
  assert.equal(nextBank.find((q) => q.id === 'q_unlocked_rd2')?.topicNumber, 25);
  assert.equal(nextBank.find((q) => q.id === 'q_unlocked_ley4')?.topicNumber, 22);
});

