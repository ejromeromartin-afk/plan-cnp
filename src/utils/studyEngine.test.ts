import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudyQuizQuestions, parseUniversalStudyImport } from './studyEngine';
import {
  extractExactTopicNumber,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import {
  isValidStudyQuestionV2,
  normalizeStudyQuestionV2,
  resolveQuestionTopicNumber,
  shouldLockOptionsOrder,
  shuffleQuestionOptionsSafe,
} from './studyQuestionV2';
import { isDriveSourceQuestion } from './driveAppsScriptBank';
import type { StudyQuestion, StudyQuizConfig, StudyStateData } from '../types/study';

const EMPTY_STATE: StudyStateData = {
  cutoff: 5,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
  readTopics: {},
};

const BASE_CONFIG: StudyQuizConfig = {
  scope: 'general',
  bloque: 'A',
  temas: [1],
  count: 100,
  mode: 'simulacro',
  timerMode: 'oficial',
  customMins: 50,
  sourceFilter: 'all',
};

const TOPIC_DOMAINS = [
  'constitucional', 'derechoshumanos', 'unionEuropea', 'ministerioInterior', 'secretariaEstado',
  'organizacionCnp', 'estatutoPersonal', 'regimenDisciplinario', 'prevencionRiesgos', 'igualdadGenero',
  'penalGeneral', 'homicidioLesiones', 'detencionesIlegales', 'patrimonioHurto', 'seguridadCiudadana',
  'extranjeriaAsilo', 'proteccionInternacional', 'infraestructurasCriticas', 'proteccionDatos', 'procesalPenal',
  'estatutoVictima', 'violenciaGenero', 'derechoCivil', 'derechoAdministrativo', 'procedimientoComun',
  'contratosPublicos', 'derechosHumanosSoc', 'globalizacion', 'actitudesSociales', 'principiosEticos',
  'inmigracion', 'geografiaHumana', 'demografia', 'seguridadGlobal', 'ecologiaUrbana',
  'drogodependencias', 'desarrolloSostenible', 'ortografiaRael', 'sistemasOperativos', 'redesInformaticas',
  'ciberdelincuencia', 'armasReglamento', 'seguridadVial', 'vehiculosPrioritarios', 'energiaFisica',
];

const TOPIC_CONCEPTS = [
  'jerarquia',
  'competencia',
  'procedimiento',
  'sancionador',
  'jurisdiccion',
  'protocolo',
  'notificacion',
  'resolucion',
];

function makeTopicBank(): StudyQuestion[] {
  const bank: StudyQuestion[] = [];
  let idx = 1;
  // Create 8 conceptually distinct questions for each of the 45 official topics (360 questions)
  for (let tema = 1; tema <= 45; tema++) {
    const domain = TOPIC_DOMAINS[(tema - 1) % TOPIC_DOMAINS.length];
    for (let k = 1; k <= 8; k++) {
      const fromDrive = k <= 5;
      const concept = TOPIC_CONCEPTS[k - 1];
      const tag = `t${tema}q${k}v${idx}`;
      bank.push({
        id: `q_t${tema}_${k}`,
        bloque: 'TEORIA',
        tema,
        enunciado: `En ${domain}, ¿cómo actúa ${concept} ${tag} ante el caso ${domain}${k}?`,
        opciones: [
          { texto: `Resuelve ${concept} ${tag} mediante norma ${domain}k${k}`, esCorrecta: true },
          { texto: `Alternativa secundaria ${tag}`, esCorrecta: false },
          { texto: `Alternativa terciaria ${tag}`, esCorrecta: false },
        ],
        permitirBarajado: true,
        retroalimentacion: `Ley ${tema}/2026, artículo ${k * 10 + tema}.`,
        ref: `Ley ${tema}/2026, art. ${k * 10 + tema}`,
        actualizadaBOE: true,
        origen: fromDrive ? `SIMU${tema}.pdf` : 'Manual',
        fuente: fromDrive ? `SIMU${tema}.pdf` : undefined,
        syncSource: fromDrive ? 'drive_apps_script' : undefined,
      });
      idx++;
    }
  }
  return bank;
}

test('Positional option lock prevents shuffling on all positional reference phrases', () => {
  const positionalPhrases = [
    'Nada de lo anterior',
    'Ninguna de las anteriores es correcta',
    'Todas son válidas',
    'a y b son correctas',
    'b y c son correctas',
    'a y c son verdaderas',
    'Ambas respuestas son ciertas',
    'Lo dispuesto en el apartado anterior',
  ];

  for (const phrase of positionalPhrases) {
    const opts: [
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean }
    ] = [
      { texto: 'Primera afirmación jurídica', esCorrecta: false },
      { texto: 'Segunda afirmación jurídica', esCorrecta: false },
      { texto: phrase, esCorrecta: true },
    ];
    assert.equal(shouldLockOptionsOrder(opts), true, `Expected lock for "${phrase}"`);

    const q: StudyQuestion = {
      id: 'q_pos',
      bloque: 'TEORIA',
      tema: 1,
      enunciado: 'Señale la opción correcta sobre el procedimiento:',
      opciones: opts,
      permitirBarajado: true, // even if legacy flag was true, runtime guard must lock it!
      retroalimentacion: '',
      actualizadaBOE: true,
      origen: 'Drive',
    };
    assert.equal(isValidStudyQuestionV2(q), true);

    // Run 30 shuffles and ensure order NEVER changes
    for (let i = 0; i < 30; i++) {
      const shuffled = shuffleQuestionOptionsSafe(q);
      assert.equal(shuffled.permitirBarajado, false);
      assert.equal(shuffled.opciones[2].texto, phrase);
      assert.equal(shuffled.opciones[2].esCorrecta, true);
    }
  }
});

test('buildStudyQuizQuestions general 100 respects 60/20/20 block quotas and caps 3-4 questions per topic', () => {
  const bank = makeTopicBank();
  const { questions: quiz } = buildStudyQuizQuestions(bank, BASE_CONFIG, EMPTY_STATE);
  assert.equal(quiz.length, 100);

  let countA = 0;
  let countB = 0;
  let countC = 0;
  const perTopic = new Map<number, number>();
  for (const q of quiz) {
    assert.ok(q.tema !== null);
    perTopic.set(q.tema, (perTopic.get(q.tema) ?? 0) + 1);
    if (q.tema <= 26) countA++;
    else if (q.tema <= 35) countB++;
    else countC++;
  }

  assert.equal(countA, 60, `Expected 60 Bloque A, got ${countA}`);
  assert.equal(countB, 20, `Expected 20 Bloque B, got ${countB}`);
  assert.equal(countC, 20, `Expected 20 Bloque C, got ${countC}`);

  const maxPerTopic = Math.max(...perTopic.values());
  assert.ok(maxPerTopic <= 4, `Max per topic must be <= 4, got ${maxPerTopic}`);
  assert.ok(perTopic.size >= 40, `Expected broad topic coverage, got ${perTopic.size} distinct topics`);
});

test('buildStudyQuizQuestions prevents overlapping legal ref (law + article) and high lexical overlap', () => {
  const bank: StudyQuestion[] = [
    {
      id: 'q_overlap_1',
      bloque: 'TEORIA',
      tema: 15,
      enunciado: 'Según la Ley Orgánica 4/2015, ¿cuál es el plazo máximo de identificación en dependencias policiales?',
      opciones: [
        { texto: 'Seis horas', esCorrecta: true },
        { texto: 'Doce horas', esCorrecta: false },
        { texto: 'Veinticuatro horas', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'LO 4/2015, art. 16.2.',
      ref: 'LO 4/2015, art. 16.2',
      actualizadaBOE: true,
      origen: 'SIMU1.pdf',
      fuente: 'SIMU1.pdf',
      syncSource: 'drive_apps_script',
    },
    {
      id: 'q_overlap_2',
      bloque: 'TEORIA',
      tema: 15,
      enunciado: 'En materia de seguridad ciudadana, el tiempo estrictamente necesario para identificar en comisaría no excederá de:',
      opciones: [
        { texto: 'Seis horas desde el traslado', esCorrecta: true },
        { texto: 'Cuatro horas prorrogables', esCorrecta: false },
        { texto: 'Ocho horas continuadas', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Art. 16 de la LO 4/2015.',
      ref: 'LO 4/2015 art. 16',
      actualizadaBOE: true,
      origen: 'SIMU2.pdf',
      fuente: 'SIMU2.pdf',
      syncSource: 'drive_apps_script',
    },
    {
      id: 'q_distinct_3',
      bloque: 'TEORIA',
      tema: 15,
      enunciado: 'La tenencia ilícita de armas prohibidas constituye en la LO 4/2015 una infracción:',
      opciones: [
        { texto: 'Grave', esCorrecta: true },
        { texto: 'Leve', esCorrecta: false },
        { texto: 'Muy grave siempre', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'LO 4/2015, art. 36.10.',
      ref: 'LO 4/2015, art. 36.10',
      actualizadaBOE: true,
      origen: 'SIMU3.pdf',
      fuente: 'SIMU3.pdf',
      syncSource: 'drive_apps_script',
    },
  ];

  const { questions: quiz } = buildStudyQuizQuestions(
    bank,
    {
      ...BASE_CONFIG,
      count: 10,
    },
    EMPTY_STATE
  );

  const ids = quiz.map((q) => q.id);
  const overlapSelected = ids.filter((id) => id === 'q_overlap_1' || id === 'q_overlap_2');
  assert.equal(overlapSelected.length, 1, 'Should select at most 1 of the two LO 4/2015 art. 16 questions');
  assert.ok(ids.includes('q_distinct_3'), 'Should keep unrelated article question');
});

test('buildStudyQuizQuestions honors sourceFilter="drive" and excludes pending visual-format questions', () => {
  const bank = makeTopicBank();
  // Add a Drive question with missing visual format (should be excluded!)
  bank.push({
    id: 'q_pending_visual',
    bloque: 'TEORIA',
    tema: 1,
    enunciado: 'Indique qué significa la palabra subrayada en el enunciado del epígrafe.',
    opciones: [
      { texto: 'Respuesta A', esCorrecta: true },
      { texto: 'Respuesta B', esCorrecta: false },
      { texto: 'Respuesta C', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: true,
    origen: 'SIMU_REAL.pdf',
    fuente: 'SIMU_REAL.pdf',
    syncSource: 'drive_apps_script',
  });

  const { questions: driveOnly } = buildStudyQuizQuestions(
    bank,
    {
      ...BASE_CONFIG,
      count: 100,
      sourceFilter: 'drive',
    },
    EMPTY_STATE
  );

  assert.equal(driveOnly.length, 100);
  assert.equal(
    driveOnly.every((q) => isDriveSourceQuestion(q)),
    true,
    'Every question must originate from Drive real files'
  );
  assert.equal(
    driveOnly.some((q) => q.id === 'q_pending_visual'),
    false,
    'Pending visual-format question must be auto-excluded'
  );
});

test('isDriveSourceQuestion classifies real Apps Script academy sources accurately', () => {
  const mk = (overrides: Partial<StudyQuestion>): StudyQuestion => ({
    id: 'q1',
    bloque: 'TEORIA',
    tema: 1,
    enunciado: 'Enunciado de prueba jurídica válida',
    opciones: [
      { texto: 'Opción A', esCorrecta: true },
      { texto: 'Opción B', esCorrecta: false },
      { texto: 'Opción C', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: true,
    origen: 'Manual',
    ...overrides,
  });

  assert.equal(isDriveSourceQuestion(mk({ origen: 'SIMU36.pdf' })), true);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Ofipol t. 5y6' })), true);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Depol global 04 p42' })), true);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Juripol mayo 01 p42' })), true);
  assert.equal(isDriveSourceQuestion(mk({ syncSource: 'drive_apps_script', fuente: 'Archivo X' })), true);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Manual' })), false);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Plantilla v2' })), false);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Importación IA' })), false);
  assert.equal(isDriveSourceQuestion(mk({ origen: 'Academia' })), false);
});

test('strict numeric topic filtering never bleeds Tema 1 into 10-19 or Tema 2 into 20-29 and excludes topicNumber 0', () => {
  const bank = makeTopicBank();
  bank.push({
    id: 'q_unclassified_0',
    bloque: 'TEORIA',
    tema: 0,
    topicNumber: 0,
    topicName: 'Sin clasificar / Revisar',
    enunciado: 'Pregunta ambigua sin clasificar todavía en ningún tema concreto.',
    opciones: [
      { texto: 'Opción A', esCorrecta: true },
      { texto: 'Opción B', esCorrecta: false },
      { texto: 'Opción C', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: '',
    actualizadaBOE: true,
    origen: 'Manual',
  });

  const t1Quiz = buildStudyQuizQuestions(
    bank,
    { ...BASE_CONFIG, scope: 'temas', temas: [1], count: 50, mode: 'estudio' },
    EMPTY_STATE
  );
  assert.equal(t1Quiz.questions.length, 8);
  assert.ok(t1Quiz.questions.every((q) => resolveQuestionTopicNumber(q) === 1));

  const t2Quiz = buildStudyQuizQuestions(
    bank,
    { ...BASE_CONFIG, scope: 'temas', temas: [2], count: 50, mode: 'estudio' },
    EMPTY_STATE
  );
  assert.equal(t2Quiz.questions.length, 8);
  assert.ok(t2Quiz.questions.every((q) => resolveQuestionTopicNumber(q) === 2));

  const multiQuiz = buildStudyQuizQuestions(
    bank,
    { ...BASE_CONFIG, scope: 'temas', temas: [1, 22], count: 50, mode: 'estudio' },
    EMPTY_STATE
  );
  assert.equal(multiQuiz.questions.length, 16);
  assert.ok(
    multiQuiz.questions.every((q) => [1, 22].includes(resolveQuestionTopicNumber(q)))
  );
  assert.equal(
    multiQuiz.questions.some((q) => q.id === 'q_unclassified_0'),
    false
  );
});

test('legacy topic string extraction uses word-boundary regex and never defaults invalid values to Tema 1', () => {
  assert.equal(extractExactTopicNumber('Tema 4: La Unión Europea'), 4);
  assert.equal(extractExactTopicNumber('T14'), 14);
  assert.equal(extractExactTopicNumber('Tema 1: El Derecho'), 1);
  assert.equal(extractExactTopicNumber('Tema 45'), 45);
  assert.equal(extractExactTopicNumber('Tema 99: Inexistente'), null);
  assert.equal(extractExactTopicNumber('Sin tema claro'), null);

  const normalizedMissing = normalizeStudyQuestionV2(
    {
      bloque: 'TEORIA',
      enunciado: 'Pregunta importada sin número de tema en el JSON original.',
      opciones: ['Opción A', 'Opción B', 'Opción C'],
      correcta: 0,
    },
    { defaultOrigen: 'Legacy' }
  );
  assert.ok(normalizedMissing);
  assert.equal(normalizedMissing.tema, UNCLASSIFIED_TOPIC_NUMBER);
  assert.equal(normalizedMissing.topicNumber, UNCLASSIFIED_TOPIC_NUMBER);

  const parsedLegacy = parseUniversalStudyImport(
    JSON.stringify([
      {
        topic: 'Tema 4: La Unión Europea',
        enunciado: '¿Cuál es el órgano legislativo colegislador junto al Consejo en la UE?',
        opciones: ['Parlamento Europeo', 'Tribunal de Cuentas', 'Comité de las Regiones'],
        correcta: 0,
      },
      {
        topic: 'T14',
        enunciado: 'Según la LO 4/2015, ¿cuál es el plazo máximo de identificación policial?',
        opciones: ['Seis horas', 'Doce horas', 'Veinticuatro horas'],
        correcta: 0,
      },
    ]),
    'Legacy JSON'
  );
  assert.equal(parsedLegacy.questions.length, 2);
  assert.equal(parsedLegacy.questions[0].topicNumber, 4);
  assert.equal(parsedLegacy.questions[1].topicNumber, 14);
});

