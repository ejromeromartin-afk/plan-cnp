import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyScheduleBlockCategory,
  cleanCellTitle,
  normalizeParsedColumnSchedule,
} from './scheduleColumnParser';

test('classifyScheduleBlockCategory classifies strictly from cell title with exact keyword rules', () => {
  // Trayecto takes precedence even when destination mentions Biblioteca or Turia
  assert.equal(classifyScheduleBlockCategory('Trayecto Casa → Biblioteca'), 'Trayecto');
  assert.equal(classifyScheduleBlockCategory('Casa -> Gimnasio'), 'Trayecto');
  assert.equal(classifyScheduleBlockCategory('Trayecto vuelta Río Turia'), 'Trayecto');

  // Entreno
  assert.equal(classifyScheduleBlockCategory('Correr 8 km Río Turia'), 'Entreno');
  assert.equal(classifyScheduleBlockCategory('Gym Fuerza Dominadas'), 'Entreno');
  assert.equal(classifyScheduleBlockCategory('Series en Pistas'), 'Entreno');
  assert.equal(classifyScheduleBlockCategory('Piscina y Sauna'), 'Entreno');

  // Comida
  assert.equal(classifyScheduleBlockCategory('Desayuno proteico'), 'Comida');
  assert.equal(classifyScheduleBlockCategory('Comida principal'), 'Comida');
  assert.equal(classifyScheduleBlockCategory('Merienda rápida'), 'Comida');
  assert.equal(classifyScheduleBlockCategory('Cena ligera'), 'Comida');
  assert.equal(classifyScheduleBlockCategory('Café de media mañana'), 'Comida');

  // Descanso
  assert.equal(classifyScheduleBlockCategory('Ducha y vestuario'), 'Descanso');
  assert.equal(classifyScheduleBlockCategory('Pausa activa'), 'Descanso');
  assert.equal(classifyScheduleBlockCategory('Tiempo Libre'), 'Descanso');
  assert.equal(classifyScheduleBlockCategory('Ocio y desconexión'), 'Descanso');
  assert.equal(classifyScheduleBlockCategory('Descanso tarde'), 'Descanso');

  // Estudio
  assert.equal(classifyScheduleBlockCategory('Biblioteca · Tema 14'), 'Estudio');
  assert.equal(classifyScheduleBlockCategory('Test Bloque A'), 'Estudio');
  assert.equal(classifyScheduleBlockCategory('Simulacro 100 preguntas'), 'Estudio');
  assert.equal(classifyScheduleBlockCategory('Corregir fallos'), 'Estudio');
  assert.equal(classifyScheduleBlockCategory('Psicos y repaso'), 'Estudio');
  assert.equal(classifyScheduleBlockCategory('Revisión y organización semanal'), 'Estudio');
});

test('cleanCellTitle preserves multi-line cells cleanly without breaking arrows', () => {
  assert.equal(
    cleanCellTitle('Trayecto\nCasa -> Biblioteca'),
    'Trayecto Casa → Biblioteca'
  );
  assert.equal(
    cleanCellTitle('  Biblioteca\r\n  Estudio Tema 8  '),
    'Biblioteca Estudio Tema 8'
  );
});

test('normalizeParsedColumnSchedule keeps all 7 days independent, sorts by start time, overrides wrong AI categories, and wipes empty days', () => {
  const rawFromGemini = {
    lunes: [
      {
        inicio: '14:00',
        fin: '15:00',
        titulo: 'Comida en casa',
        categoria: 'Estudio', // Intentionally wrong from AI; must be corrected deterministically
      },
      {
        inicio: '08:00',
        fin: '08:30',
        titulo: 'Trayecto\nCasa -> Biblioteca',
        categoria: 'Estudio', // Must become Trayecto
      },
      {
        inicio: '08:30',
        fin: '11:30',
        titulo: 'Biblioteca\nTema 14 Seguridad Ciudadana',
        categoria: 'Descanso', // Must become Estudio
      },
    ],
    martes: [
      {
        inicio: '12:00',
        fin: '13:00',
        titulo: 'Gym · Dominadas',
        categoria: 'Estudio', // Must become Entreno
      },
      {
        inicio: '13:00',
        fin: '13:30',
        titulo: 'Ducha',
        categoria: 'Entreno', // Must become Descanso
      },
    ],
    miercoles: [],
    jueves: [],
    viernes: [],
    sabado: [],
    domingo: [],
  };

  const result = normalizeParsedColumnSchedule(rawFromGemini);

  assert.equal(result.totalBlocks, 5);
  assert.deepEqual(result.activeDays, ['lunes', 'martes']);
  assert.equal(result.dailyTopics.lunes, 14);

  // Lunes must be strictly sorted by inicio (08:00 -> 08:30 -> 14:00)
  assert.deepEqual(
    result.schedule.lunes.map((b) => [b.inicio, b.fin, b.titulo, b.categoria]),
    [
      ['08:00', '08:30', 'Trayecto Casa → Biblioteca', 'Trayecto'],
      ['08:30', '11:30', 'Biblioteca Tema 14 Seguridad Ciudadana', 'Estudio'],
      ['14:00', '15:00', 'Comida en casa', 'Comida'],
    ]
  );

  // Internal ScheduleBlocks mirror categories and order
  assert.deepEqual(
    result.days.lunes.map((b) => [b.start, b.category]),
    [
      ['08:00', 'trayecto'],
      ['08:30', 'estudio'],
      ['14:00', 'comida'],
    ]
  );

  // Martes never mixes with Lunes
  assert.deepEqual(
    result.schedule.martes.map((b) => [b.inicio, b.titulo, b.categoria]),
    [
      ['12:00', 'Gym · Dominadas', 'Entreno'],
      ['13:00', 'Ducha', 'Descanso'],
    ]
  );

  // Empty days exist as empty arrays so previous corrupted schedule is 100% replaced
  assert.deepEqual(result.days.miercoles, []);
  assert.deepEqual(result.days.domingo, []);
});
