import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARMAS_BALISTICA_HARD_MAX,
  ARMAS_BALISTICA_TEMA,
  OFFICIAL_MAX_PER_TOPIC,
  buildPaperSimulacroPack,
  previewPaperSimulacroDistribution,
  selectPaperSimulacroCandidates,
  validatePaperSimulacroA9Sync,
} from './paperSimulacroBuilder.ts';
import {
  generatePaperSimulacroPdf,
  normalizeInlineBlanksForPdf,
} from '../lib/paperSimulacroPdf.ts';
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  getA9SolvedOverlayLayout,
  getA9Zona1BubblePosition,
  sanitizePdfWinAnsiText,
} from './officialA9Layout.ts';
import type { StudyQuestion, StudyStateData } from '../types/study.ts';
import { applyAiVerificationVerdicts } from './simulacroQualityFilter.ts';

const EMPTY_STATE: StudyStateData = {
  cutoff: 7.05,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

function buildMockBank(n: number): StudyQuestion[] {
  const out: StudyQuestion[] = [];
  for (let i = 0; i < n; i++) {
    const tema = (i % 45) + 1;
    out.push({
      id: `mock_${i}`,
      bloque: 'TEORIA',
      tema,
      enunciado: `Pregunta oficial de prueba número ${i + 1} del Tema ${tema}`,
      opciones: [
        { texto: `Opción correcta ${i}`, esCorrecta: true },
        { texto: `Distractor uno ${i}`, esCorrecta: false },
        { texto: `Distractor dos ${i}`, esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: `Art. ${i + 1} Ley Orgánica — Explicación detallada de la pregunta ${i + 1}`,
      actualizadaBOE: true,
      origen: 'Test Mock',
      ts: 1700000000000 + i,
    });
  }
  return out;
}

test('buildPaperSimulacroPack builds exact 100-question official 60/20/20 exam balanced across all 45 topics (<=3/topic) with safe object shuffle', () => {
  const bank = buildMockBank(225);
  // Inject a dependent-option question where the dependent option starts at A (index 0) and is correct
  bank[0] = {
    ...bank[0],
    id: 'positional_lock',
    enunciado: 'Respecto a los principios de actuación policial, señale la opción correcta:',
    opciones: [
      { texto: 'Todas las anteriores son correctas.', esCorrecta: true },
      { texto: 'Congruencia y oportunidad.', esCorrecta: false },
      { texto: 'Proporcionalidad.', esCorrecta: false },
    ],
    permitirBarajado: true,
  };

  const pack = buildPaperSimulacroPack(bank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    shuffleOptions: true,
    seed: 42,
  });

  assert.equal(pack.totalQuestions, 100);
  assert.equal(pack.uniqueQuestionsCount, 100);
  assert.equal(pack.cycledCount, 0);
  assert.equal(pack.timeMinutes, 50);
  assert.equal(pack.blockCounts.A, 60);
  assert.equal(pack.blockCounts.B, 20);
  assert.equal(pack.blockCounts.C, 20);
  assert.equal(pack.topicDistribution.distinctTopicsCount, 45);
  assert.ok(
    pack.topicDistribution.maxPerTopic <= OFFICIAL_MAX_PER_TOPIC,
    `Expected maxPerTopic <= 3, got ${pack.topicDistribution.maxPerTopic}`
  );
  assert.ok(pack.topicDistribution.armasCount <= OFFICIAL_MAX_PER_TOPIC);
  assert.equal(pack.topicDistribution.exceededOfficialCap, false);
  assert.equal(pack.topicDistribution.warningMessage, null);
  assert.match(pack.examCode, /^SIM-A\d{4}$/);

  assert.doesNotThrow(() => validatePaperSimulacroA9Sync(pack));

  for (const q of pack.questions) {
    assert.equal(q.bloque, 'TEORIA');
    if (q.id === 'positional_lock') {
      assert.equal(q.permitirBarajado, false);
      assert.equal(q.opciones[2].texto, 'Todas las anteriores son correctas.');
      assert.equal(q.opciones[2].esCorrecta, true);
      assert.equal(q.correctIndex, 2);
      assert.equal(q.correctLetter, 'C');
    } else {
      assert.ok(
        q.opciones[q.correctIndex].texto.startsWith('Opción correcta '),
        `Answer key mismatch on Q${q.number}`
      );
      assert.equal(q.opciones[q.correctIndex].esCorrecta, true);
      assert.equal(q.correctLetter, ['A', 'B', 'C'][q.correctIndex]);
    }
  }
});

test('strict TEORIA filter excludes INGLES and PSICOTECNICOS completely and validator rejects non-TEORIA leaks', () => {
  const teoria = buildMockBank(150);
  const ingles: StudyQuestion[] = Array.from({ length: 30 }, (_, i) => ({
    id: `eng_${i}`,
    bloque: 'INGLES',
    tema: null,
    enunciado: `Choose the right verb tense for sentence ${i + 1}: She ______ to London yesterday.`,
    opciones: [
      { texto: 'went', esCorrecta: true },
      { texto: 'goes', esCorrecta: false },
      { texto: 'going', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Past simple tense.',
    actualizadaBOE: true,
    origen: 'English Bank',
    ts: 1700001000000 + i,
  }));
  const psico: StudyQuestion[] = Array.from({ length: 30 }, (_, i) => ({
    id: `psi_${i}`,
    bloque: 'PSICOTECNICOS',
    tema: null,
    enunciado: `Continúe la serie numérica ${i + 1}: 2, 4, 8, 16, ______`,
    opciones: [
      { texto: '32', esCorrecta: true },
      { texto: '24', esCorrecta: false },
      { texto: '30', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Multiplicar por 2.',
    actualizadaBOE: true,
    origen: 'Psico Bank',
    ts: 1700002000000 + i,
  }));

  const mixedBank = [...teoria, ...ingles, ...psico];
  const selection = selectPaperSimulacroCandidates(mixedBank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    seed: 99,
  });

  assert.equal(selection.topicDistribution.excludedNonTeoriaCount, 60);
  assert.equal(selection.selected.every((q) => q.bloque === 'TEORIA'), true);
  assert.equal(selection.reservePool.every((q) => q.bloque === 'TEORIA'), true);
  assert.equal(selection.allCleanQuestions.every((q) => q.bloque === 'TEORIA'), true);

  const pack = buildPaperSimulacroPack(mixedBank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    seed: 99,
  });
  assert.equal(pack.questions.every((q) => q.bloque === 'TEORIA'), true);

  // Validator must reject any tampered pack containing INGLES or PSICOTECNICOS
  const tampered = structuredClone(pack);
  tampered.questions[0].bloque = 'INGLES';
  assert.throws(() => validatePaperSimulacroA9Sync(tampered), /TEORIA/);
});

test('incomplete/skewed bank distributes homogeneously, caps Armas/Balística (T42) at <=4, and emits clear Spanish warning', () => {
  // Build a bank with only 15 distinct topics (T1..T14 with 10 each + T42 Armas with 30)
  const skewedBank: StudyQuestion[] = [];
  let idx = 0;
  for (const tema of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
    for (let k = 0; k < 10; k++) {
      skewedBank.push({
        id: `sk_${tema}_${k}`,
        bloque: 'TEORIA',
        tema,
        enunciado: `Supuesto oficial del Tema ${tema} variante ${k + 1} sobre normativa policial.`,
        opciones: [
          { texto: `Respuesta correcta T${tema}-${k}`, esCorrecta: true },
          { texto: `Alternativa falsa A T${tema}-${k}`, esCorrecta: false },
          { texto: `Alternativa falsa B T${tema}-${k}`, esCorrecta: false },
        ],
        permitirBarajado: true,
        retroalimentacion: `Referencia Tema ${tema}.`,
        actualizadaBOE: true,
        origen: 'Skewed Mock',
        ts: 1700003000000 + idx++,
      });
    }
  }
  for (let k = 0; k < 30; k++) {
    skewedBank.push({
      id: `armas_${k}`,
      bloque: 'TEORIA',
      tema: ARMAS_BALISTICA_TEMA,
      enunciado: `Pregunta sobre Reglamento de Armas y Balística número ${k + 1}.`,
      opciones: [
        { texto: `Calibre oficial correcto ${k}`, esCorrecta: true },
        { texto: `Distractor balístico 1 (${k})`, esCorrecta: false },
        { texto: `Distractor balístico 2 (${k})`, esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'RD 137/1993.',
      actualizadaBOE: true,
      origen: 'Armas Mock',
      ts: 1700004000000 + idx++,
    });
  }

  const preview = previewPaperSimulacroDistribution(skewedBank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    seed: 17,
  });

  assert.equal(preview.distinctTopicsCount, 15);
  assert.equal(preview.exceededOfficialCap, true);
  assert.ok(
    preview.armasCount <= ARMAS_BALISTICA_HARD_MAX,
    `Expected Armas/Balística T42 <= 4, got ${preview.armasCount}`
  );
  // Remaining 96 questions spread across 14 topics -> 6 or 7 per topic (max 7!)
  assert.ok(preview.maxPerTopic <= 7, `Expected homogeneous max <= 7, got ${preview.maxPerTopic}`);
  assert.ok(preview.warningMessage !== null);
  assert.match(preview.warningMessage!, /15 de 45 temas/);
  assert.match(preview.warningMessage!, new RegExp(`máximo de ${preview.maxPerTopic}`));

  const pack = buildPaperSimulacroPack(skewedBank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    seed: 17,
  });
  assert.equal(pack.totalQuestions, 100);
  assert.ok(pack.topicDistribution.armasCount <= ARMAS_BALISTICA_HARD_MAX);
  assert.equal(pack.topicDistribution.distinctTopicsCount, 15);
});

test('buildPaperSimulacroPack always reaches 100 numbered questions even on a 90-question bank', () => {
  const ninetyBank = buildMockBank(90);
  const pack = buildPaperSimulacroPack(ninetyBank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'B',
    seed: 123,
  });

  assert.equal(pack.totalQuestions, 100);
  assert.equal(pack.uniqueQuestionsCount, 90);
  assert.equal(pack.cycledCount, 10);
  assert.equal(pack.questions[0].number, 1);
  assert.equal(pack.questions[99].number, 100);
  assert.equal(pack.topicDistribution.insufficientTeoriaPool, true);
  assert.ok(pack.topicDistribution.warningMessage !== null);
  assert.doesNotThrow(() => validatePaperSimulacroA9Sync(pack));
});

test('normalizeInlineBlanksForPdf keeps blanks inline without line jumps or mangled punctuation', () => {
  assert.equal(
    normalizeInlineBlanksForPdf('El plazo máximo será de _____\n días hábiles.'),
    'El plazo máximo será de ______ días hábiles.'
  );
  assert.equal(
    normalizeInlineBlanksForPdf('Según el art. 15, ____________ , el tribunal resolverá.'),
    'Según el art. 15, ______, el tribunal resolverá.'
  );
  assert.equal(
    normalizeInlineBlanksForPdf('La detención no excederá de _ _ _ _ _horas.'),
    'La detención no excederá de ______ horas.'
  );
  assert.equal(
    normalizeInlineBlanksForPdf('Puntos suspensivos normales... y hueco ..... final.'),
    'Puntos suspensivos normales... y hueco ______ final.'
  );
});

test('generated PDF renders inline blanks, never splits questions across pages, computes dynamic cover page count, and matches Model B across Cover, Booklet, and Solved A9', async () => {
  const bank = buildMockBank(180);
  // Inject realistic inline blanks and long multi-line questions/options to stress pagination
  for (let i = 0; i < 20; i++) {
    bank[i] = {
      ...bank[i],
      enunciado:
        `De conformidad con el artículo ${i + 10} de la Ley Orgánica 2/1986, el órgano competente para ` +
        `aprobar la resolución será ____________\n dentro del plazo máximo establecido reglamentariamente ` +
        `cuando concurran circunstancias extraordinarias de seguridad ciudadana en todo el territorio nacional:`,
      opciones: [
        {
          texto: `Opción correcta ${i} con texto extenso que ocupa varias líneas para comprobar que el paginador mide correctamente la altura completa sin partir la pregunta.`,
          esCorrecta: true,
        },
        {
          texto: `Distractor largo uno ${i} con referencia a ______, normativa reglamentaria complementaria y procedimiento administrativo común vigente.`,
          esCorrecta: false,
        },
        {
          texto: `Distractor largo dos ${i} con detalle adicional sobre competencias autonómicas y coordinación con las Fuerzas y Cuerpos de Seguridad.`,
          esCorrecta: false,
        },
      ],
    };
  }

  const pack = buildPaperSimulacroPack(bank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'B',
    simNumber: 3,
    seed: 7,
  });

  const a9Path = path.resolve(
    process.cwd(),
    'public/assets/aistudio/Hoja_Respuestas_A9_Vacia__8836af97.pdf'
  );
  const a9Bytes = new Uint8Array(fs.readFileSync(a9Path));
  const generated = await generatePaperSimulacroPdf(pack, {
    a9TemplateBytes: a9Bytes,
  });

  assert.equal(generated.pack.modelo, 'B');
  assert.equal(generated.pack.examCode, 'Edupol sim-3');
  assert.ok(generated.pageCount >= 12, 'Expected cover + question pages + single complete A9');
  // Exactly 1 cover + questionPagesCount + 1 single complete A9 sheet (NO duplicate blank A9 page!)
  assert.equal(generated.questionPagesCount, generated.pageCount - 2);
  assert.equal(generated.fileName, 'Edupol_sim-3_Modelo_B.pdf');
  assert.equal(generated.blankA9FileName, 'Hoja_A9_Respuestas_Edupol_sim-3_Modelo_B.pdf');
  assert.equal(generated.solvedA9FileName, 'Plantilla_A9_Soluciones_Edupol_sim-3_Modelo_B.pdf');

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(generated.pdfBytes) });
  const pdfDoc = await loadingTask.promise;
  assert.equal(pdfDoc.numPages, generated.pageCount);

  const extractPageText = async (pageNum: number): Promise<string> => {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    return content.items.map((it) => ('str' in it ? it.str : '')).join(' ');
  };

  // 1. Clean B&W Cover page: POLICIA NACIONAL + 3-line DGP + Model + Title + (44ª PROMOCIÓN) + Edupol sim-3 + CUESTIONARIO + DNI/Nombre + Footer, NO INSTRUCCIONES
  const coverText = await extractPageText(1);
  assert.match(coverText, /POLICIA/);
  assert.match(coverText, /NACIONAL/);
  assert.match(coverText, /DIRECCIÓN GENERAL DE LA POLICÍA/);
  assert.match(coverText, /DIVISIÓN DE FORMACIÓN Y PERFECCIONAMIENTO/);
  assert.match(coverText, /UNIDAD DE PROCESOS SELECTIVOS/);
  assert.match(coverText, /PROCESO SELECTIVO DE ACCESO A LA/);
  assert.match(coverText, /ESCALA BÁSICA, CATEGORÍA DE POLICÍA,/);
  assert.match(coverText, /DE LA POLICÍA NACIONAL/);
  assert.match(coverText, /\(44ª PROMOCIÓN\)/);
  assert.match(coverText, /Edupol sim-3/);
  assert.match(coverText, /CUESTIONARIO DE PREGUNTAS/);
  assert.match(coverText, /D\.N\.I\.:/);
  assert.match(coverText, /APELLIDOS Y NOMBRE:/);
  assert.match(coverText, /NO PASE LA PÁGINA HASTA QUE SE LE INDIQUE/);
  assert.match(coverText, /\bB\b/);
  assert.doesNotMatch(coverText, /INSTRUCCIONES/i);
  assert.doesNotMatch(coverText, /bolígrafo|BIC|penalización/i);

  // Also verify Modelo A cover renders cleanly with filename Edupol_sim-4_Modelo_A.pdf
  const packA = buildPaperSimulacroPack(bank, EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 4,
    seed: 11,
  });
  const generatedA = await generatePaperSimulacroPdf(packA, {
    a9TemplateBytes: a9Bytes,
  });
  assert.equal(generatedA.fileName, 'Edupol_sim-4_Modelo_A.pdf');
  const pdfDocA = await pdfjs.getDocument({ data: new Uint8Array(generatedA.pdfBytes) }).promise;
  const coverPageA = await pdfDocA.getPage(1);
  const coverTextA = (await coverPageA.getTextContent()).items
    .map((it) => ('str' in it ? it.str : ''))
    .join(' ');
  assert.match(coverTextA, /\(44ª PROMOCIÓN\)/);
  assert.match(coverTextA, /Edupol sim-4/);
  assert.match(coverTextA, /\bA\b/);
  assert.doesNotMatch(coverTextA, /INSTRUCCIONES/i);

  // 2. Question pages: every single question 1..100 + its a), b), c) options stay intact on ONE page + Edupol sim-3 stamp
  let totalQuestionStarts = 0;
  let totalOptionAs = 0;
  let totalOptionBs = 0;
  let totalOptionCs = 0;
  let foundNormalizedInlineBlank = false;

  for (let p = 2; p <= generated.questionPagesCount + 1; p++) {
    const txt = await extractPageText(p);
    assert.match(txt, /EXAMEN POLICÍA NACIONAL/);
    assert.match(txt, /Edupol sim-3/, `Expected Edupol sim-3 stamp on question page ${p}`);
    assert.match(txt, /\bB\b/, `Expected Model B header box on question page ${p}`);

    if (txt.includes('______')) foundNormalizedInlineBlank = true;

    const aCount = (txt.match(/\ba\)/g) || []).length;
    const bCount = (txt.match(/\bb\)/g) || []).length;
    const cCount = (txt.match(/\bc\)/g) || []).length;
    // Zero split questions: on EVERY question page, count(a)) === count(b)) === count(c))!
    assert.equal(aCount, bCount, `Split question detected on page ${p}: a)=${aCount}, b)=${bCount}`);
    assert.equal(bCount, cCount, `Split question detected on page ${p}: b)=${bCount}, c)=${cCount}`);

    totalOptionAs += aCount;
    totalOptionBs += bCount;
    totalOptionCs += cCount;
    totalQuestionStarts += aCount;
  }

  assert.equal(totalQuestionStarts, 100);
  assert.equal(totalOptionAs, 100);
  assert.equal(totalOptionBs, 100);
  assert.equal(totalOptionCs, 100);
  assert.equal(foundNormalizedInlineBlank, true, 'Expected inline ______ blank in booklet text');

  // Verify the second-to-last page is the final question page (NOT a duplicate incomplete A9 page)
  const lastQuestionPageText = await extractPageText(pdfDoc.numPages - 1);
  assert.match(lastQuestionPageText, /FIN DEL EJERCICIO/);
  assert.doesNotMatch(lastQuestionPageText, /HOJA A9 VACÍA/);

  // 3. Final page: SINGLE complete A9 sheet with ESCALA BÁSICA / P. CONOCIMIENTOS, Model B badge, and Edupol sim-3 stamp
  const finalA9Text = await extractPageText(pdfDoc.numPages);
  assert.match(finalA9Text, /ESCALA BÁSICA/);
  assert.match(finalA9Text, /P\. CONOCIMIENTOS/);
  assert.match(finalA9Text, /Edupol sim-3/, 'Expected Edupol sim-3 stamp on final complete A9');
  assert.match(finalA9Text, /\bB\b/, 'Expected Model B badge on final complete A9');

  // Verify standalone 1-page Blank A9 PDF is also stamped with Edupol sim-3
  const blankStandaloneDoc = await pdfjs.getDocument({
    data: new Uint8Array(generated.blankA9PdfBytes),
  }).promise;
  assert.equal(blankStandaloneDoc.numPages, 1);
  const blankStandaloneText = (await (await blankStandaloneDoc.getPage(1)).getTextContent()).items
    .map((it) => ('str' in it ? it.str : ''))
    .join(' ');
  assert.match(blankStandaloneText, /Edupol sim-3/);

  // Verify pre-export validator aborts PDF generation on desynced pack
  const brokenPack = structuredClone(pack);
  brokenPack.questions[0].correctLetter = brokenPack.questions[0].correctLetter === 'A' ? 'C' : 'A';
  await assert.rejects(
    () => generatePaperSimulacroPdf(brokenPack, { a9TemplateBytes: a9Bytes }),
    /Desincronización Cuadernillo.*Hoja A9/
  );
});

test('getA9Zona1BubblePosition produces strictly monotonic, in-bounds coordinates across all 4 columns and 100 questions', () => {
  const q1A = getA9Zona1BubblePosition(1, 'A');
  const q1B = getA9Zona1BubblePosition(1, 'B');
  const q1C = getA9Zona1BubblePosition(1, 'C');
  const q25A = getA9Zona1BubblePosition(25, 'A');
  const q26A = getA9Zona1BubblePosition(26, 'A');
  const q51A = getA9Zona1BubblePosition(51, 'A');
  const q76A = getA9Zona1BubblePosition(76, 'A');
  const q100C = getA9Zona1BubblePosition(100, 'C');

  assert.ok(q1A.x < q1B.x && q1B.x < q1C.x);
  assert.equal(q1A.y, q1B.y);
  assert.equal(q1B.y, q1C.y);
  assert.ok(q1A.y > q25A.y);
  assert.equal(q1A.x, q25A.x);
  assert.ok(q1A.x < q26A.x && q26A.x < q51A.x && q51A.x < q76A.x);
  assert.equal(q1A.y, q26A.y);
  assert.equal(q26A.y, q51A.y);
  assert.equal(q51A.y, q76A.y);
  assert.equal(q25A.y, q100C.y);
  assert.ok(q1A.x > 40 && q100C.x < A4_WIDTH_PT * 0.45);
  assert.ok(q100C.y > 60 && q1A.y < A4_HEIGHT_PT * 0.75);
  assert.ok(q1A.radius > 3.2 && q1A.radius < 4.0);
  assert.throws(() => getA9Zona1BubblePosition(0, 'A'), RangeError);
  assert.throws(() => getA9Zona1BubblePosition(101, 'C'), RangeError);
});

test('getA9SolvedOverlayLayout and WinAnsi sanitizer handle Spanish characters safely', () => {
  const layout = getA9SolvedOverlayLayout();
  assert.ok(layout.escalaPos.y > layout.pruebaPos.y);
  assert.ok(layout.badge.x > 280 && layout.badge.x + layout.badge.width < 420);

  const cleaned = sanitizePdfWinAnsiText('Art. 14.1 — “Igualdad” · 1ª/2º ≥ 50% → España\n\tÑandú');
  assert.equal(cleaned, 'Art. 14.1 - "Igualdad" · 1ª/2º >= 50% -> España Ñandú');
});

test('buildPaperSimulacroPack avoids selecting two questions on the exact same subconcept (e.g. spear phishing or art. 53 LO 4/2000)', () => {
  const bank = buildMockBank(180);

  // Inject 3 different questions evaluating "spear phishing" in Tema 40 (stem vs correct answer)
  const spearQuestions: StudyQuestion[] = [
    {
      id: 'cyber_spear_1',
      bloque: 'TEORIA',
      tema: 40,
      enunciado: '¿En qué consiste el ataque de ingeniería social denominado spear phishing?',
      opciones: [
        { texto: 'Un envío fraudulento altamente dirigido a una víctima o grupo concreto.', esCorrecta: true },
        { texto: 'Un cifrado masivo de discos mediante criptografía asimétrica.', esCorrecta: false },
        { texto: 'La saturación de un servidor mediante múltiples equipos zombis.', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'El spear phishing es un phishing dirigido a un objetivo específico.',
      actualizadaBOE: true,
      origen: 'Ciber Bank',
      ts: 1700009001,
    },
    {
      id: 'cyber_spear_2',
      bloque: 'TEORIA',
      tema: 40,
      enunciado: 'El correo electrónico malicioso personalizado contra un directivo específico de una organización se denomina:',
      opciones: [
        { texto: 'Spear phishing', esCorrecta: true },
        { texto: 'Ransomware', esCorrecta: false },
        { texto: 'Rootkit', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Ataque dirigido = spear phishing.',
      actualizadaBOE: true,
      origen: 'Ciber Bank',
      ts: 1700009002,
    },
    {
      id: 'cyber_spear_3',
      bloque: 'TEORIA',
      tema: 40,
      enunciado: 'Dentro de los fraudes por correo, el spear-phishing se caracteriza principalmente por:',
      opciones: [
        { texto: 'La personalización previa investigando datos de la víctima.', esCorrecta: true },
        { texto: 'El envío indiscriminado a millones de direcciones aleatorias.', esCorrecta: false },
        { texto: 'El uso exclusivo de llamadas de voz automatizadas.', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Spear phishing personaliza el señuelo.',
      actualizadaBOE: true,
      origen: 'Ciber Bank',
      ts: 1700009003,
    },
  ];

  // Also inject 2 questions on art. 53 LO 4/2000 in Tema 11
  const art53Questions: StudyQuestion[] = [
    {
      id: 'ext_art53_1',
      bloque: 'TEORIA',
      tema: 11,
      enunciado: 'Conforme al art. 53 de la LO 4/2000, encontrarse irregularmente en territorio español constituye una infracción:',
      opciones: [
        { texto: 'Grave', esCorrecta: true },
        { texto: 'Leve', esCorrecta: false },
        { texto: 'Muy grave', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Art. 53.1.a) LO 4/2000.',
      actualizadaBOE: true,
      origen: 'Extranjeria Bank',
      ts: 1700009010,
    },
    {
      id: 'ext_art53_2',
      bloque: 'TEORIA',
      tema: 11,
      enunciado: 'De acuerdo con el artículo 53 LO 4/2000, ¿cuál de las siguientes conductas es infracción grave?',
      opciones: [
        { texto: 'Trabajar en España sin haber obtenido autorización de trabajo cuando se cuenta con residencia temporal.', esCorrecta: true },
        { texto: 'Inducir la inmigración clandestina con ánimo de lucro.', esCorrecta: false },
        { texto: 'Retrasarse dos días en comunicar un cambio de domicilio.', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Art. 53.1.b) LO 4/2000.',
      actualizadaBOE: true,
      origen: 'Extranjeria Bank',
      ts: 1700009011,
    },
  ];

  // Replace Tema 40 items in mock bank with the 3 spear phishing questions + 2 distinct cyber questions
  const filteredBank = bank.filter((q) => q.tema !== 40 && q.tema !== 11);
  const distinctCyber: StudyQuestion[] = [
    {
      id: 'cyber_ransom',
      bloque: 'TEORIA',
      tema: 40,
      enunciado: 'El malware que cifra los archivos del equipo y exige un rescate económico se llama:',
      opciones: [
        { texto: 'Ransomware', esCorrecta: true },
        { texto: 'Keylogger', esCorrecta: false },
        { texto: 'Adware', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Ransomware.',
      actualizadaBOE: true,
      origen: 'Ciber Bank',
      ts: 1700009020,
    },
    {
      id: 'cyber_keylogger',
      bloque: 'TEORIA',
      tema: 40,
      enunciado: '¿Qué software malicioso registra de forma oculta todas las pulsaciones del teclado?',
      opciones: [
        { texto: 'Keylogger', esCorrecta: true },
        { texto: 'Firewall', esCorrecta: false },
        { texto: 'Botnet', esCorrecta: false },
      ],
      permitirBarajado: true,
      retroalimentacion: 'Keylogger.',
      actualizadaBOE: true,
      origen: 'Ciber Bank',
      ts: 1700009021,
    },
  ];

  const fullBank = [...filteredBank, ...spearQuestions, ...distinctCyber, ...art53Questions];

  for (const seed of [1, 7, 42, 99]) {
    const pack = buildPaperSimulacroPack(fullBank, EMPTY_STATE, {
      count: 100,
      scope: 'oficial',
      seed,
    });
    const spearCount = pack.questions.filter((q) => q.id.startsWith('cyber_spear_')).length;
    const art53Count = pack.questions.filter((q) => q.id.startsWith('ext_art53_')).length;
    assert.ok(spearCount <= 1, `Expected at most 1 spear phishing question (seed=${seed}), got ${spearCount}`);
    assert.ok(art53Count <= 1, `Expected at most 1 art. 53 LO 4/2000 question (seed=${seed}), got ${art53Count}`);
  }
});

test('applyAiVerificationVerdicts protects orthography options and avoids subconcept collision on reserve replacement', () => {
  const orthoQ: StudyQuestion = {
    id: 'ortho_1',
    bloque: 'TEORIA',
    tema: 36,
    enunciado: 'Señale la palabra correctamente escrita según la RAE:',
    opciones: [
      { texto: 'Exámen', esCorrecta: false },
      { texto: 'Examen', esCorrecta: true },
      { texto: 'Exámén', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Palabra llana acabada en n.',
    actualizadaBOE: true,
    origen: 'Test',
  };
  const spearKept: StudyQuestion = {
    id: 'sp_kept',
    bloque: 'TEORIA',
    tema: 40,
    enunciado: '¿Qué define al ataque spear phishing?',
    opciones: [
      { texto: 'Correo dirigido a una víctima concreta', esCorrecta: true },
      { texto: 'Saturación de red', esCorrecta: false },
      { texto: 'Robo físico de tarjeta', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Spear phishing.',
    actualizadaBOE: true,
    origen: 'Test',
  };
  const badQ: StudyQuestion = {
    id: 'bad_q',
    bloque: 'TEORIA',
    tema: 40,
    enunciado: 'Pregunta defectuosa que será rechazada por el verificador.',
    opciones: [
      { texto: 'Opción 1', esCorrecta: true },
      { texto: 'Opción 2', esCorrecta: false },
      { texto: 'Opción 3', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Error.',
    actualizadaBOE: true,
    origen: 'Test',
  };
  const reserveSpear: StudyQuestion = {
    id: 'res_spear',
    bloque: 'TEORIA',
    tema: 40,
    enunciado: 'Un señuelo personalizado por correo electrónico contra un directivo es:',
    opciones: [
      { texto: 'Spear phishing', esCorrecta: true },
      { texto: 'Vishing', esCorrecta: false },
      { texto: 'Smishing', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Spear phishing.',
    actualizadaBOE: true,
    origen: 'Test',
  };
  const reserveRansom: StudyQuestion = {
    id: 'res_ransom',
    bloque: 'TEORIA',
    tema: 40,
    enunciado: '¿Qué tipo de malware secuestra datos cifrándolos para pedir un rescate?',
    opciones: [
      { texto: 'Ransomware', esCorrecta: true },
      { texto: 'Spyware', esCorrecta: false },
      { texto: 'Adware', esCorrecta: false },
    ],
    permitirBarajado: true,
    retroalimentacion: 'Ransomware.',
    actualizadaBOE: true,
    origen: 'Test',
  };

  const result = applyAiVerificationVerdicts(
    [orthoQ, spearKept, badQ],
    [
      {
        id: 'ortho_1',
        status: 'fix',
        reason: 'Intento erróneo de corregir tildes',
        correctedOpciones: ['Examen', 'Examen', 'Examen'],
      },
      {
        id: 'bad_q',
        status: 'reject',
        reason: 'Ambigua',
      },
    ],
    [reserveSpear, reserveRansom]
  );

  // Orthography options stayed intact verbatim (never overwritten!)
  const outOrtho = result.verifiedQuestions.find((q) => q.id === 'ortho_1')!;
  assert.deepEqual(
    outOrtho.opciones.map((o) => o.texto),
    ['Exámen', 'Examen', 'Exámén']
  );

  // Replacement skipped reserveSpear (collides with sp_kept) and picked reserveRansom!
  assert.equal(result.verifiedQuestions.some((q) => q.id === 'res_ransom'), true);
  assert.equal(result.verifiedQuestions.some((q) => q.id === 'res_spear'), false);
});

test('buildPaperSimulacroPack and validatePaperSimulacroA9Sync prevent duplicate normalized stems with different IDs, prefixes, accents, or soft hyphens', async () => {
  const { normalizeForComparison } = await import('./simulacroQualityFilter.ts');
  const bank = buildMockBank(130);

  // Inject multiple disguised duplicates of the exact same stem under different IDs and topics
  const dupBase = '¿Cuál es el plazo máximo de detención preventiva según la Constitución Española?';
  const disguisedDups: StudyQuestion[] = [
    {
      ...bank[0],
      id: 'dup_orig_1',
      tema: 2,
      enunciado: `(2) ${dupBase}`,
    },
    {
      ...bank[1],
      id: 'dup_clone_2',
      tema: 2,
      enunciado: '63.- Cual es el plazo maximo de detencion preventiva segun la Constitu\u00ADcion Espanola',
    },
    {
      ...bank[2],
      id: 'dup_clone_3',
      tema: 3,
      enunciado: 'Pregunta 14:   ¿CUÁL es el plazo máximo de detención preventiva, según la Constitución Española?! ',
    },
  ];

  const pack = buildPaperSimulacroPack([...disguisedDups, ...bank], EMPTY_STATE, {
    count: 100,
    scope: 'oficial',
    modelo: 'A',
    simNumber: 1,
    seed: 2026,
  });

  assert.equal(pack.totalQuestions, 100);
  assert.equal(pack.cycledCount, 0);

  const normalizedStems = pack.questions.map((q) => normalizeForComparison(q.enunciado));
  assert.equal(
    new Set(normalizedStems).size,
    100,
    'Every question in a 100-question simulacro must have a strictly unique normalized stem'
  );

  // Also verify validator rejects a tampered pack containing duplicate stems with different IDs
  const tamperedDup = structuredClone(pack);
  tamperedDup.questions[62].enunciado = tamperedDup.questions[1].enunciado;
  assert.throws(() => validatePaperSimulacroA9Sync(tamperedDup), /Pregunta duplicada/);
});
