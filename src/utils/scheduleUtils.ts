import type {
  AiScheduleProposal,
  DailyScheduleHistoryEntry,
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey, RunDayId, RunWorkoutPlan, StrengthDayId, StrengthWorkoutPlan } from '../types/training';

export const ORDERED_DAY_KEYS: DayKey[] = [
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
];

export const DAY_LABELS_ES: Record<DayKey, string> = {
  lunes: 'Lunes',
  martes: 'Martes',
  miercoles: 'Miércoles',
  jueves: 'Jueves',
  viernes: 'Viernes',
  sabado: 'Sábado',
  domingo: 'Domingo',
};

const VALID_CATEGORIES: ScheduleCategory[] = [
  'entreno',
  'estudio',
  'comida',
  'trayecto',
  'ducha',
  'personal',
  'descanso',
];

/** Default duration in minutes per block category */
export const DEFAULT_CATEGORY_DURATION_MIN: Record<ScheduleCategory, number> = {
  entreno: 60,
  estudio: 60,
  comida: 60,
  trayecto: 30,
  ducha: 30,
  personal: 60,
  descanso: 30,
};

export function normalizeTimeHHMM(raw: string, fallback = '09:00'): string {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const h = Math.max(0, Math.min(23, parseInt(m[1], 10)));
  const min = Math.max(0, Math.min(59, parseInt(m[2], 10)));
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function timeToMinutes(hhmm: string): number {
  const norm = normalizeTimeHHMM(hhmm, '00:00');
  const [h, m] = norm.split(':').map((x) => parseInt(x, 10));
  return h * 60 + m;
}

export function minutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addMinutesToHHMM(startHHMM: string, durationMin: number): string {
  return minutesToHHMM(timeToMinutes(startHHMM) + durationMin);
}

export function sortScheduleBlocks(blocks: ScheduleBlock[]): ScheduleBlock[] {
  return [...blocks].sort((a, b) => {
    const diff = timeToMinutes(a.start) - timeToMinutes(b.start);
    if (diff !== 0) return diff;
    return timeToMinutes(a.end) - timeToMinutes(b.end);
  });
}

/**
 * Reorders blocks from `fromIndex` to `toIndex`, preserving every block's exact
 * duration (e.g. 60m for estudio/entreno/comida, 30m for trayecto/ducha) and
 * keeping unaffected blocks outside [min, max] at their exact original times.
 */
export function reorderScheduleBlocks(
  blocks: ScheduleBlock[],
  fromIndex: number,
  toIndex: number,
  blockCount = 1
): ScheduleBlock[] {
  const count = Math.max(1, Math.floor(blockCount) || 1);
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex + count > blocks.length ||
    toIndex > blocks.length - count
  ) {
    return blocks;
  }

  const startIdx = Math.min(fromIndex, toIndex);
  const endIdx = Math.max(fromIndex + count - 1, toIndex + count - 1);

  // Capture original gaps between consecutive slots inside [startIdx .. endIdx]
  const origGaps: number[] = [];
  for (let i = startIdx; i < endIdx; i += 1) {
    const gap = Math.max(0, timeToMinutes(blocks[i + 1].start) - timeToMinutes(blocks[i].end));
    origGaps.push(gap);
  }

  const reordered = [...blocks];
  const movedSlice = reordered.splice(fromIndex, count);
  reordered.splice(toIndex, 0, ...movedSlice);

  let cursor = timeToMinutes(blocks[startIdx].start);
  for (let i = startIdx; i <= endIdx; i += 1) {
    const blk = reordered[i];
    const fallbackDur = DEFAULT_CATEGORY_DURATION_MIN[blk.category] || 60;
    const rawDur = timeToMinutes(blk.end) - timeToMinutes(blk.start);
    const dur = rawDur > 0 ? rawDur : fallbackDur;

    const nextStart = minutesToHHMM(cursor);
    const nextEnd = minutesToHHMM(cursor + dur);
    reordered[i] = {
      ...blk,
      start: nextStart,
      end: nextEnd,
    };
    const gapAfter = i < endIdx ? origGaps[i - startIdx] : 0;
    cursor = cursor + dur + gapAfter;
  }

  return reordered;
}

/**
 * Picks a deterministic default Edupol BOE 2026 topic number (1..45) for each dayKey
 * in the current week so every day of the week automatically surfaces its study topic.
 */
export function getDefaultTopicNumberForDay(dayKey: DayKey, referenceDateIso: string): number {
  const dayOffset = Math.max(0, ORDERED_DAY_KEYS.indexOf(dayKey));
  const [y, m, d] = referenceDateIso.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const startOfYear = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const dayOfYear = Math.floor((dt.getTime() - startOfYear.getTime()) / 86_400_000);
  const weekNumber = Math.floor(dayOfYear / 7);
  return ((weekNumber * 6 + dayOffset) % 45) + 1;
}

export function sanitizeScheduleBlock(
  raw: Partial<ScheduleBlock>,
  fallbackId: string
): ScheduleBlock {
  const cat: ScheduleCategory = VALID_CATEGORIES.includes(raw.category as ScheduleCategory)
    ? (raw.category as ScheduleCategory)
    : 'personal';
  const start = normalizeTimeHHMM(raw.start || '09:00', '09:00');
  const defaultDur = DEFAULT_CATEGORY_DURATION_MIN[cat] || 60;
  const end = normalizeTimeHHMM(raw.end || addMinutesToHHMM(start, defaultDur), start);
  const title = String(raw.title || 'Bloque').trim().slice(0, 100) || 'Bloque';
  const note = String(raw.note || '').trim().slice(0, 180);
  const id =
    String(raw.id || fallbackId)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64) || fallbackId;

  const rawStatus = raw.status;
  const status: ScheduleBlockStatus =
    rawStatus === 'done' || rawStatus === 'missed' || rawStatus === 'pending'
      ? rawStatus
      : raw.done
      ? 'done'
      : 'pending';

  return {
    id,
    start,
    end,
    title,
    category: cat,
    note,
    done: status === 'done',
    status,
  };
}

export function sanitizeDailyHistory(raw: unknown): Record<string, DailyScheduleHistoryEntry> {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-90);

  const out: Record<string, DailyScheduleHistoryEntry> = {};
  for (const [date, val] of entries) {
    if (!val || typeof val !== 'object') continue;
    const v = val as Partial<DailyScheduleHistoryEntry>;
    const cleanBlocks: Record<string, 'done' | 'missed'> = {};
    if (v.blocks && typeof v.blocks === 'object') {
      for (const [bid, bst] of Object.entries(v.blocks).slice(0, 24)) {
        if (bst === 'done' || bst === 'missed') {
          cleanBlocks[bid.slice(0, 64)] = bst;
        }
      }
    }
    const done = Math.max(0, Math.min(30, Math.round(Number(v.done) || 0)));
    const missed = Math.max(0, Math.min(30, Math.round(Number(v.missed) || 0)));
    const total = Math.max(done + missed, Math.min(30, Math.round(Number(v.total) || 0)));
    out[date] = { date, total, done, missed, blocks: cleanBlocks };
  }
  return out;
}

export interface AutoScheduleContext {
  strengthPlans?: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans?: Record<RunDayId, RunWorkoutPlan>;
}

/**
 * Builds the default daily schedule using exact user-requested block durations:
 * - Estudio: 1 hora (60 min)
 * - Entrenamiento: 1 hora (60 min)
 * - Trayecto: 30 min
 * - Ducha: 30 min
 * - Comidas: 1 hora (60 min)
 */
export function buildDefaultDaySchedule(
  dayKey: DayKey,
  ctx?: AutoScheduleContext
): ScheduleBlock[] {
  const mk = (
    idx: number,
    start: string,
    end: string,
    title: string,
    category: ScheduleCategory,
    note: string
  ): ScheduleBlock => ({
    id: `${dayKey}_${idx}`,
    start,
    end,
    title,
    category,
    note,
    done: false,
    status: 'pending',
  });

  const runL = ctx?.runPlans?.lunes;
  const runX = ctx?.runPlans?.miercoles;
  const runV = ctx?.runPlans?.viernes;
  const strM = ctx?.strengthPlans?.martes;
  const strJ = ctx?.strengthPlans?.jueves;

  if (dayKey === 'lunes') {
    return [
      mk(1, '07:00', '08:00', 'Desayuno Plan Déficit', 'comida', 'Proteína alta + café antes de correr'),
      mk(2, '08:00', '08:30', 'Trayecto ida · Río Turia', 'trayecto', 'Desplazamiento y activación suave'),
      mk(3, '08:30', '09:30', `Carrera · ${runL?.title || 'Tirada Larga Continua (7–8 km)'}`, 'entreno', `${runL?.location || 'Río Turia'} · ${runL?.targetPaceLabel || '5:45–6:00/km'}`),
      mk(4, '09:30', '10:00', 'Trayecto vuelta a casa', 'trayecto', 'Vuelta caminando suave + hidratación'),
      mk(5, '10:00', '10:30', 'Ducha y recuperación', 'ducha', 'Ducha contraste piernas y cambio'),
      mk(6, '10:30', '11:30', 'Estudio Bloque 1 · Tema del día', 'estudio', 'Lectura activa y subrayado del tema Edupol'),
      mk(7, '11:30', '12:30', 'Estudio Bloque 2 · Esquema y artículos', 'estudio', 'Memorización de plazos y artículos clave'),
      mk(8, '12:30', '13:30', 'Estudio Bloque 3 · Test del tema', 'estudio', '30 preguntas del tema en la pestaña Estudio'),
      mk(9, '14:00', '15:00', 'Comida principal Plan Déficit', 'comida', 'Menú Lunes + creatina e hidratación'),
      mk(10, '16:30', '17:30', 'Estudio Bloque 4 · Repaso de fallos', 'estudio', 'Limpiar errores acumulados en Estudio'),
      mk(11, '17:30', '18:30', 'Estudio Bloque 5 · Simulacro rápido', 'estudio', 'Test cronometrado estilo DGP'),
      mk(12, '18:30', '19:30', 'Merienda Plan Déficit', 'comida', 'Opciones proteicas del menú Lunes'),
      mk(13, '21:00', '22:00', 'Cena ligera Plan Déficit', 'comida', 'Mochila Nou Mestalla lista para martes'),
    ];
  }

  if (dayKey === 'martes') {
    return [
      mk(1, '07:30', '08:30', 'Desayuno Plan Déficit', 'comida', 'Carbohidratos limpios + proteína'),
      mk(2, '08:30', '09:30', 'Estudio Bloque 1 · Tema del día', 'estudio', 'Lectura profunda del tema asignado'),
      mk(3, '09:30', '10:30', 'Estudio Bloque 2 · Esquemas BOE 2026', 'estudio', 'Resumen de competencias y plazos'),
      mk(4, '10:30', '11:30', 'Estudio Bloque 3 · Test específico', 'estudio', 'Evaluar el tema estudiado'),
      mk(5, '11:30', '12:00', 'Trayecto ida · Nou Mestalla', 'trayecto', 'Camino al Activa Club Nou Mestalla'),
      mk(6, '12:00', '13:00', `Fuerza · ${strM?.name || 'Fuerza & Dominadas'}`, 'entreno', `${strM?.location || 'Activa Club Nou Mestalla'} · Infraespinoso + McGill`),
      mk(7, '13:00', '13:30', 'Ducha y vestuario', 'ducha', 'Ducha post-entreno y recuperación'),
      mk(8, '13:30', '14:00', 'Trayecto vuelta a casa', 'trayecto', 'Regreso del gimnasio'),
      mk(9, '14:00', '15:00', 'Comida post-entreno + Creatina', 'comida', 'Menú Martes Plan Déficit · Alta proteína'),
      mk(10, '16:30', '17:30', 'Estudio Bloque 4 · Test mixto', 'estudio', '30–50 preguntas + revisar Clic Crítico'),
      mk(11, '17:30', '18:30', 'Estudio Bloque 5 · Repaso de dudas', 'estudio', 'Consolidar preguntas marcadas'),
      mk(12, '18:30', '19:30', 'Merienda Plan Déficit', 'comida', 'Control de saciedad y proteína'),
      mk(13, '21:00', '22:00', 'Cena Plan Déficit', 'comida', 'Descarga lumbar y sueño reparador'),
    ];
  }

  if (dayKey === 'miercoles') {
    return [
      mk(1, '07:00', '08:00', 'Desayuno ligero pre-series', 'comida', 'Energía rápida para series en pistas (Turia o Burjassot)'),
      mk(2, '08:00', '08:30', 'Trayecto ida · Pistas Turia / Burjassot', 'trayecto', 'Desplazamiento a pistas de atletismo'),
      mk(3, '08:30', '09:30', `Carrera · ${runX?.title || 'Series 6 × 400 m (Pistas Turia / Burjassot)'}`, 'entreno', `${runX?.location || 'Pistas Río Turia o Burjassot'} · ${runX?.targetPaceLabel || '1:40–1:45 / 400 m'}`),
      mk(4, '09:30', '10:00', 'Trayecto vuelta a casa', 'trayecto', 'Enfriamiento suave'),
      mk(5, '10:00', '10:30', 'Ducha y estiramientos', 'ducha', 'Ducha fría gemelos/isquios'),
      mk(6, '10:30', '11:30', 'Estudio Bloque 1 · Tema del día', 'estudio', 'Bloque B / Tema asignado Edupol'),
      mk(7, '11:30', '12:30', 'Estudio Bloque 2 · Subrayado y fichas', 'estudio', 'Conceptos clave y autores'),
      mk(8, '12:30', '13:30', 'Estudio Bloque 3 · Test del tema', 'estudio', 'Comprobar retención inmediata'),
      mk(9, '14:00', '15:00', 'Comida principal Miércoles', 'comida', 'Reposición de glucógeno en déficit'),
      mk(10, '16:30', '17:30', 'Estudio Bloque 4 · Simulacro 100 preg.', 'estudio', '50 min cronometrados examen oficial DGP'),
      mk(11, '17:30', '18:30', 'Estudio Bloque 5 · Corrección simulacro', 'estudio', 'Revisar fallos y Clic Crítico'),
      mk(12, '18:30', '19:30', 'Merienda proteica', 'comida', 'Menú Miércoles Plan Déficit'),
      mk(13, '21:00', '22:00', 'Cena Miércoles Plan Déficit', 'comida', 'Preparar piernas y espalda para jueves'),
    ];
  }

  if (dayKey === 'jueves') {
    return [
      mk(1, '07:30', '08:30', 'Desayuno Plan Déficit', 'comida', 'Menú Jueves + hidratación'),
      mk(2, '08:30', '09:30', 'Estudio Bloque 1 · Tema del día', 'estudio', 'Bloque C / Técnico-Científicas'),
      mk(3, '09:30', '10:30', 'Estudio Bloque 2 · Apuntes clave', 'estudio', 'Esquema práctico de definiciones'),
      mk(4, '10:30', '11:30', 'Estudio Bloque 3 · Test por temas', 'estudio', 'Batería de 30 preguntas'),
      mk(5, '11:30', '12:00', 'Trayecto ida · Nou Mestalla', 'trayecto', 'Camino al gimnasio'),
      mk(6, '12:00', '13:00', `Fuerza · ${strJ?.name || 'Potencia CNP & Escápula'}`, 'entreno', `${strJ?.location || 'Activa Club Nou Mestalla'} · Dominadas + descarga`),
      mk(7, '13:00', '13:30', 'Ducha y vestuario', 'ducha', 'Ducha y cuidado hombro derecho'),
      mk(8, '13:30', '14:00', 'Trayecto vuelta a casa', 'trayecto', 'Regreso del gimnasio'),
      mk(9, '14:00', '15:00', 'Comida post-fuerza Plan Déficit', 'comida', 'Menú Jueves + creatina'),
      mk(10, '16:30', '17:30', 'Estudio Bloque 4 · Test mixto', 'estudio', 'Mezcla Bloques A, B y C'),
      mk(11, '17:30', '18:30', 'Estudio Bloque 5 · Limpiar fallos', 'estudio', 'Repaso de errores pendientes'),
      mk(12, '18:30', '19:30', 'Merienda Plan Déficit', 'comida', 'Menú Jueves'),
      mk(13, '21:00', '22:00', 'Cena Jueves Plan Déficit', 'comida', 'Descanso articular temprano'),
    ];
  }

  if (dayKey === 'viernes') {
    return [
      mk(1, '07:00', '08:00', 'Pesaje en ayunas y Desayuno', 'comida', 'Registrar peso de viernes en Progreso + Menú Viernes'),
      mk(2, '08:00', '08:30', 'Trayecto ida · Río Turia', 'trayecto', 'Desplazamiento al cauce del Turia'),
      mk(3, '08:30', '09:30', `Carrera · ${runV?.title || 'Tirada Larga Intensa (7–8 km)'}`, 'entreno', `${runV?.location || 'Antiguo Cauce del Río Turia'} · ${runV?.targetPaceLabel || "5'15\"–5'30\"/km"}`),
      mk(4, '09:30', '10:00', 'Trayecto vuelta a casa', 'trayecto', 'Vuelta suave'),
      mk(5, '10:00', '10:30', 'Ducha y recuperación', 'ducha', 'Ducha y estiramiento suave'),
      mk(6, '10:30', '11:30', 'Estudio Bloque 1 · Tema del día', 'estudio', 'Estudio principal del tema asignado'),
      mk(7, '11:30', '12:30', 'Estudio Bloque 2 · Repaso semanal', 'estudio', 'Consolidar temas de lunes a jueves'),
      mk(8, '12:30', '13:30', 'Estudio Bloque 3 · Test semanal', 'estudio', 'Batería de control'),
      mk(9, '14:00', '15:00', 'Comida principal Viernes', 'comida', 'Menú Viernes Plan Déficit'),
      mk(10, '16:30', '17:30', 'Estudio Bloque 4 · Simulacro 60/20/20', 'estudio', 'Medir nota frente a nota de corte'),
      mk(11, '18:30', '19:30', 'Merienda Plan Déficit', 'comida', 'Menú Viernes'),
      mk(12, '21:00', '22:00', 'Cena Viernes Plan Déficit', 'comida', 'Cierre de semana'),
    ];
  }

  if (dayKey === 'sabado') {
    return [
      mk(1, '08:30', '09:30', 'Desayuno tranquilo', 'comida', 'Menú Sábado Plan Déficit'),
      mk(2, '09:30', '10:00', 'Trayecto ida · Nou Mestalla', 'trayecto', 'Desplazamiento al club'),
      mk(3, '10:00', '11:00', 'Piscina, Sauna y Contrastes', 'entreno', 'Activa Club Nou Mestalla · Recuperación lumbar y piernas'),
      mk(4, '11:00', '11:30', 'Ducha y vestuario', 'ducha', 'Ducha post-piscina'),
      mk(5, '11:30', '12:00', 'Trayecto vuelta a casa', 'trayecto', 'Regreso a casa'),
      mk(6, '12:00', '13:00', 'Estudio Bloque 1 · Simulacro Oficial', 'estudio', 'Examen 100 preguntas cronometrado'),
      mk(7, '13:00', '14:00', 'Estudio Bloque 2 · Revisión de fallos', 'estudio', 'Analizar aciertos y Clic Crítico'),
      mk(8, '14:00', '15:00', 'Comida Sábado Plan Déficit', 'comida', 'Control de macros'),
      mk(9, '21:00', '22:00', 'Cena Sábado Plan Déficit', 'comida', 'Menú Sábado'),
    ];
  }

  // domingo
  return [
    mk(1, '09:00', '10:00', 'Desayuno Domingo', 'comida', 'Menú Domingo Plan Déficit'),
    mk(2, '10:00', '11:00', 'Estudio Bloque 1 · Repaso de fallos', 'estudio', 'Sesión ligera de favoritos y errores'),
    mk(3, '11:00', '12:00', 'Estudio Bloque 2 · Organización semanal', 'estudio', 'Preparar temas y PDFs de la próxima semana'),
    mk(4, '12:00', '12:30', 'Ducha y puesta a punto', 'ducha', 'Desconexión y preparación personal'),
    mk(5, '14:00', '15:00', 'Comida Domingo Plan Déficit', 'comida', 'Menú Domingo + revisar nevera/batch'),
    mk(6, '21:00', '22:00', 'Cena Domingo Plan Déficit', 'comida', 'Descanso total para arrancar fuerte el lunes'),
  ];
}

export function buildDefaultWeeklySchedule(ctx?: AutoScheduleContext): WeeklyScheduleData {
  const days = {} as Record<DayKey, ScheduleBlock[]>;
  for (const dk of ORDERED_DAY_KEYS) {
    days[dk] = buildDefaultDaySchedule(dk, ctx);
  }
  return {
    days,
    aiSummary: '',
    dailyHistory: {},
  };
}

export function sanitizeAiScheduleResponse(
  raw: {
    summary?: string;
    days?: Array<{
      dayKey?: string;
      blocks?: Array<Partial<ScheduleBlock>>;
    }>;
  },
  fallbackDays: Record<DayKey, ScheduleBlock[]>
): AiScheduleProposal {
  const nextDays: Record<DayKey, ScheduleBlock[]> = {
    lunes: fallbackDays.lunes,
    martes: fallbackDays.martes,
    miercoles: fallbackDays.miercoles,
    jueves: fallbackDays.jueves,
    viernes: fallbackDays.viernes,
    sabado: fallbackDays.sabado,
    domingo: fallbackDays.domingo,
  };

  if (Array.isArray(raw.days)) {
    for (const dayEntry of raw.days) {
      const dk = String(dayEntry?.dayKey || '').toLowerCase().trim() as DayKey;
      if (!ORDERED_DAY_KEYS.includes(dk)) continue;
      if (!Array.isArray(dayEntry.blocks) || dayEntry.blocks.length === 0) continue;

      const cleaned = dayEntry.blocks
        .slice(0, 20)
        .map((blk, i) =>
          sanitizeScheduleBlock(
            { ...blk, done: false, status: 'pending' },
            `ai_${dk}_${i + 1}_${Date.now().toString(36)}`
          )
        );
      nextDays[dk] = sortScheduleBlocks(cleaned);
    }
  }

  return {
    summary: String(raw.summary || 'Horario semanal reorganizado con Gemini.').trim().slice(0, 1450),
    days: nextDays,
  };
}
