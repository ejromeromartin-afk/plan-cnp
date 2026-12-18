import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyStateData,
} from '../types/study';
import {
  applyTopicVerificationVerdicts,
  classifyQuestionTopicLocally,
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
      label: 'PRL RD 39/1997 -> Tema 24',
      question: makeQ(
        'c24',
        10,
        'Según el Real Decreto 39/1997 por el que se aprueba el Reglamento de los Servicios de Prevención de Riesgos Laborales, ¿qué especialidad preventiva estudia la ergonomía?',
        'Ley 31/1995 de Prevención de Riesgos Laborales y RD 39/1997.'
      ),
      expectedTema: 24,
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
