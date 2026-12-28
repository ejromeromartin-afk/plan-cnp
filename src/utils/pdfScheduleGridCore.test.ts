import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  extractScheduleGridFromPdfBytes,
  type PdfJsModuleLike,
} from '../lib/pdfScheduleGridExtractor.ts';
import {
  classifyScheduleBlockCategory,
  normalizeParsedColumnSchedule,
} from './scheduleColumnParser.ts';

test('extractScheduleGridFromPdfBytes parses the user real weekly PDF with exact rowspans, categories, topics, and training exercises', async () => {
  const bytes = new Uint8Array(
    fs.readFileSync('public/assets/aistudio/horario_semanal_9099ba20.pdf')
  );
  const extracted = await extractScheduleGridFromPdfBytes(bytes, {
    pdfjsModule: pdfjsLib as unknown as PdfJsModuleLike,
  });

  assert.equal(extracted.confidence, 'exact_grid');
  assert.equal(extracted.numPages, 1);
  assert.deepEqual(extracted.scheduleResult.activeDays, [
    'lunes',
    'martes',
    'miercoles',
    'jueves',
    'viernes',
    'sabado',
    'domingo',
  ]);

  // 1. Lunes: exact merged cells 15:30-17:00 (Entreno) and 17:00-21:00 (TUTORÍA RAÚL), NO leaked Ducha!
  const lunes = extracted.scheduleResult.schedule.lunes;
  assert.equal(
    lunes.some((b) => /ducha$/i.test(b.titulo.trim())),
    false,
    'Lunes must NOT inherit Martes-Viernes Ducha cell'
  );
  const tutoria = lunes.find((b) => /TUTOR[ÍI]A RA[ÚU]L/i.test(b.titulo));
  assert.ok(tutoria, 'Lunes must contain TUTORÍA RAÚL');
  assert.equal(tutoria.inicio, '17:00');
  assert.equal(tutoria.fin, '21:00');
  assert.equal(tutoria.categoria, 'Estudio');

  const paterna = lunes.find((b) => /PATERNA/i.test(b.titulo));
  assert.ok(paterna, 'Lunes must contain PATERNA run');
  assert.equal(paterna.inicio, '15:30');
  assert.equal(paterna.fin, '17:00');
  assert.equal(paterna.categoria, 'Entreno');

  const cenaLunes = lunes.find((b) => /Cena y Desconex/i.test(b.titulo));
  assert.ok(cenaLunes);
  assert.equal(cenaLunes.inicio, '21:00');
  assert.equal(cenaLunes.fin, '22:00');

  // 2. Martes: merged 10:30-12:00 Tema 19 + 16:00-17:00 Fuerza A + 17:30-18:00 Ducha
  const martes = extracted.scheduleResult.schedule.martes;
  const tema19Second = martes.find((b) => b.inicio === '10:30' && /Tema 19/i.test(b.titulo));
  assert.ok(tema19Second);
  assert.equal(tema19Second.fin, '12:00');
  const duchaMartes = martes.find((b) => b.titulo === 'Ducha');
  assert.ok(duchaMartes);
  assert.equal(duchaMartes.inicio, '17:30');
  assert.equal(duchaMartes.fin, '18:00');

  // 3. Miércoles: merged 18:30-21:00 Corrección simulacro día anterior
  const miercoles = extracted.scheduleResult.schedule.miercoles;
  const corrMie = miercoles.find((b) => /Correcci[óo]n simulacro/i.test(b.titulo));
  assert.ok(corrMie);
  assert.equal(corrMie.inicio, '18:30');
  assert.equal(corrMie.fin, '21:00');

  // 4. Viernes: 15:30-17:00 DESCANSO DEPORTIVO stays Descanso (not Entreno)
  const viernes = extracted.scheduleResult.schedule.viernes;
  const descDep = viernes.find((b) => /DESCANSO DEPORTIVO/i.test(b.titulo));
  assert.ok(descDep);
  assert.equal(descDep.inicio, '15:30');
  assert.equal(descDep.fin, '17:00');
  assert.equal(descDep.categoria, 'Descanso');

  // 5. Sábado: merged 10:30-12:00 TIRADA 6,5-7 km + 17:00-18:30 Repasar fallos + 18:30-22:00 Tiempo Libre
  const sabado = extracted.scheduleResult.schedule.sabado;
  const tiradaSab = sabado.find((b) => /TIRADA/i.test(b.titulo));
  assert.ok(tiradaSab);
  assert.equal(tiradaSab.inicio, '10:30');
  assert.equal(tiradaSab.fin, '12:00');
  assert.equal(tiradaSab.categoria, 'Entreno');

  const repasarSab = sabado.find((b) => /Repasar fallos/i.test(b.titulo));
  assert.ok(repasarSab);
  assert.equal(repasarSab.inicio, '17:00');
  assert.equal(repasarSab.fin, '18:30');
  assert.equal(repasarSab.categoria, 'Estudio');

  // 6. Domingo: merged 07:30-17:00 Descanso total + 17:00-18:00 Corrección + 18:00-22:00 Descanso
  const domingo = extracted.scheduleResult.schedule.domingo;
  assert.equal(domingo.length, 3);
  assert.equal(domingo[0].inicio, '07:30');
  assert.equal(domingo[0].fin, '17:00');
  assert.equal(domingo[1].inicio, '17:00');
  assert.equal(domingo[1].fin, '18:00');
  assert.equal(domingo[2].inicio, '18:00');
  assert.equal(domingo[2].fin, '22:00');

  // 7. Daily study topics extracted accurately in chronological order
  assert.equal(extracted.scheduleResult.dailyTopics.lunes, 17);
  assert.deepEqual(extracted.scheduleResult.allTopicsByDay.lunes, [17, 18]);
  assert.equal(extracted.scheduleResult.dailyTopics.martes, 19);
  assert.equal(extracted.scheduleResult.dailyTopics.miercoles, 13);
  assert.deepEqual(extracted.scheduleResult.allTopicsByDay.miercoles, [13, 27]);
  assert.equal(extracted.scheduleResult.dailyTopics.jueves, 15);
  assert.deepEqual(extracted.scheduleResult.allTopicsByDay.jueves, [15, 28]);
  assert.equal(extracted.scheduleResult.dailyTopics.viernes, 20);
  assert.deepEqual(extracted.scheduleResult.allTopicsByDay.viernes, [20, 29]);

  // 8. Linear training footer parsed cleanly into all 7 days with exercises
  const tr = extracted.trainingResult;
  assert.ok(tr, 'Training plan must be extracted from footer detail');
  assert.equal(tr.hasTrainingPlanDetail, true);
  assert.equal(tr.plan.lunes.tipo, 'Carrera');
  assert.equal(tr.plan.lunes.horario, '15:30-17:00');
  assert.equal(tr.plan.martes.tipo, 'Fuerza');
  assert.ok(tr.plan.martes.ejercicios.length >= 6, 'Fuerza A should include Rack + Máquinas exercises');
  assert.equal(tr.plan.miercoles.tipo, 'Carrera');
  assert.match(tr.plan.miercoles.subtituloRitmo, /400\s*m/i);
  assert.equal(tr.plan.jueves.tipo, 'Fuerza');
  assert.ok(tr.plan.jueves.ejercicios.length >= 7, 'Fuerza B should include Rack + Máquinas + Agarre exercises');
  assert.equal(tr.plan.viernes.tipo, 'Descanso');
  assert.equal(tr.plan.sabado.tipo, 'Carrera');
  assert.equal(tr.plan.sabado.horario, '10:30-12:00');
  assert.equal(tr.plan.domingo.tipo, 'Descanso');
});

test('normalizeParsedColumnSchedule defensively corrects shifted explicit-range blocks and prunes leaked overlaps', () => {
  const corruptedFromAi = {
    lunes: [
      { inicio: '15:30', fin: '17:00', titulo: 'PATERNA · 4,5–5 km 6\'00"–6\'15" + ducha/merienda', categoria: 'Comida' },
      { inicio: '17:30', fin: '18:00', titulo: 'Ducha', categoria: 'Descanso' },
      { inicio: '18:00', fin: '21:00', titulo: 'TUTORÍA RAÚL (17:00 – 21:00)', categoria: 'Estudio' },
      { inicio: '21:00', fin: '22:00', titulo: 'Cena y Desconexión', categoria: 'Comida' },
    ],
  };

  const normalized = normalizeParsedColumnSchedule(corruptedFromAi);
  assert.deepEqual(
    normalized.schedule.lunes.map((b) => [b.inicio, b.fin, b.titulo, b.categoria]),
    [
      ['15:30', '17:00', 'PATERNA · 4,5–5 km 6\'00"–6\'15" + ducha/merienda', 'Entreno'],
      ['17:00', '21:00', 'TUTORÍA RAÚL (17:00 – 21:00)', 'Estudio'],
      ['21:00', '22:00', 'Cena y Desconexión', 'Comida'],
    ]
  );

  assert.equal(classifyScheduleBlockCategory('DESCANSO DEPORTIVO Año Nuevo · Recuperación'), 'Descanso');
  assert.equal(classifyScheduleBlockCategory('TIRADA 6,5–7 km 6\'00"–6\'15" + Sauna/Piscina'), 'Entreno');
});
