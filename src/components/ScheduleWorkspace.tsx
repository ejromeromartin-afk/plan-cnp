import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  FileUp,
  Flame,
  Footprints,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { WEEKLY_SCHEDULE } from '../data/workouts';
import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { StudyHistoryRecord } from '../types/study';
import type {
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
  WeeklyTrainingPlan,
  WorkoutLog,
} from '../types/training';
import {
  buildDayCrossAppSummary,
  buildMonthCalendarGrid,
  formatYearMonthTitle,
  getCurrentWeekDateMap,
  getDayKeyFromIsoUtc,
  shiftYearMonth,
  WEEKDAY_SHORT_MON_ES,
} from '../utils/calendarUtils';
import {
  getBlockStatus,
  type ScheduleAdherenceMetrics,
} from '../utils/scheduleMetrics';
import {
  addMinutesToHHMM,
  DAY_LABELS_ES,
  DEFAULT_CATEGORY_DURATION_MIN,
  getDefaultTopicNumberForDay,
  ORDERED_DAY_KEYS,
  sortScheduleBlocks,
} from '../utils/scheduleUtils';
import { getTodayISO } from '../utils/trainingMath';
import {
  GeminiSchedulePanel,
  SCHEDULE_CATEGORY_META,
} from './GeminiSchedulePanel';
import {
  SchedulePdfImportCard,
  type ParsedWeeklyScheduleApplyPayload,
} from './SchedulePdfImportCard';

interface ScheduleWorkspaceProps {
  selectedDayKey: DayKey;
  onSelectDayKey: (dayKey: DayKey) => void;
  schedule: WeeklyScheduleData;
  scheduleMetrics: ScheduleAdherenceMetrics;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  weeklyTrainingPlan?: WeeklyTrainingPlan;
  logs: WorkoutLog[];
  studyHistory: StudyHistoryRecord[];
  todayNutrition: {
    eatenKcal: number;
    kcalTarget: number;
    eatenProt: number;
    protTarget: number;
    completedCount: number;
    totalSlots: number;
  };
  nutritionDisabled?: boolean;
  customTopics: Partial<Record<DayKey, number>>;
  onSelectDailyTopic: (dayKey: DayKey, topicNum: number) => void;
  onSetBlockStatus: (dayKey: DayKey, blockId: string, status: ScheduleBlockStatus) => void;
  onAddBlock: (
    dayKey: DayKey,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onUpdateBlock: (
    dayKey: DayKey,
    blockId: string,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onDeleteBlock: (dayKey: DayKey, blockId: string) => void;
  onResetDay: (dayKey: DayKey) => void;
  onApplyAiDay: (dayKey: DayKey, blocks: ScheduleBlock[], summary: string) => void;
  onApplyAiWeek: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onOpenTodayForDay: (dayKey: DayKey) => void;
  onOpenStrength: (day: StrengthDayId) => void;
  onOpenRun: (day: RunDayId) => void;
  onOpenTrainingDay?: (day: DayKey) => void;
  onOpenNutrition: () => void;
  onOpenStudy: () => void;
  onApplyParsedWeeklySchedule: (
    payload: ParsedWeeklyScheduleApplyPayload
  ) => Promise<{ highlights: string[] }>;
  onToast: (msg: string) => void;
}

export const ScheduleWorkspace: React.FC<ScheduleWorkspaceProps> = ({
  selectedDayKey,
  onSelectDayKey,
  schedule,
  scheduleMetrics,
  strengthPlans,
  runPlans,
  weeklyTrainingPlan,
  logs,
  studyHistory,
  todayNutrition,
  nutritionDisabled = false,
  customTopics,
  onSelectDailyTopic,
  onSetBlockStatus,
  onAddBlock,
  onUpdateBlock,
  onDeleteBlock,
  onResetDay,
  onApplyAiDay,
  onApplyAiWeek,
  onOpenTodayForDay,
  onOpenStrength,
  onOpenRun,
  onOpenTrainingDay,
  onOpenNutrition,
  onOpenStudy,
  onApplyParsedWeeklySchedule,
  onToast,
}) => {
  const todayIso = getTodayISO();
  const todayDayKey = getDayKeyFromIsoUtc(todayIso);
  const currentWeekMap = useMemo(() => getCurrentWeekDateMap(todayIso), [todayIso]);

  // Monthly calendar navigation state
  const [viewYear, setViewYear] = useState<number>(() => parseInt(todayIso.slice(0, 4), 10) || 2026);
  const [viewMonth0, setViewMonth0] = useState<number>(
    () => (parseInt(todayIso.slice(5, 7), 10) || 1) - 1
  );
  const [selectedDateIso, setSelectedDateIso] = useState<string>(
    () => currentWeekMap[selectedDayKey] || todayIso
  );

  // Inline block add/edit state for the selected day inspector
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fStart, setFStart] = useState('17:00');
  const [fEnd, setFEnd] = useState('18:00');
  const [fTitle, setFTitle] = useState('');
  const [fCategory, setFCategory] = useState<ScheduleCategory>('estudio');
  const [fNote, setFNote] = useState('');
  const [showTopPdfImporter, setShowTopPdfImporter] = useState(false);
  const [mobileWeekExpanded, setMobileWeekExpanded] = useState(false);
  const [activeWeeklySlotKey, setActiveWeeklySlotKey] = useState<string | null>(null);
  const [activeInspectorSlotId, setActiveInspectorSlotId] = useState<string | null>(null);

  const DAY_LETTER_ES: Record<DayKey, string> = {
    lunes: 'L',
    martes: 'M',
    miercoles: 'X',
    jueves: 'J',
    viernes: 'V',
    sabado: 'S',
    domingo: 'D',
  };

  const monthCells = useMemo(
    () => buildMonthCalendarGrid(viewYear, viewMonth0, todayIso),
    [viewYear, viewMonth0, todayIso]
  );

  const monthSummaries = useMemo(() => {
    const out: Record<string, ReturnType<typeof buildDayCrossAppSummary>> = {};
    for (const cell of monthCells) {
      out[cell.dateIso] = buildDayCrossAppSummary({
        dateIso: cell.dateIso,
        todayIso,
        schedule,
        logs,
        studyHistory,
        customTopics,
      });
    }
    return out;
  }, [monthCells, todayIso, schedule, logs, studyHistory, customTopics]);

  const selectedDateSummary = useMemo(
    () =>
      monthSummaries[selectedDateIso] ||
      buildDayCrossAppSummary({
        dateIso: selectedDateIso,
        todayIso,
        schedule,
        logs,
        studyHistory,
        customTopics,
      }),
    [monthSummaries, selectedDateIso, todayIso, schedule, logs, studyHistory, customTopics]
  );

  const selectedDayBlocks = useMemo(
    () => sortScheduleBlocks(schedule.days[selectedDayKey] || []),
    [schedule.days, selectedDayKey]
  );
  const selectedDayMetaBase =
    WEEKLY_SCHEDULE.find((d) => d.dayKey === selectedDayKey) || WEEKLY_SCHEDULE[0];
  const selectedDayMeta = {
    ...selectedDayMetaBase,
    location: weeklyTrainingPlan?.[selectedDayKey]?.ubicacion || selectedDayMetaBase.location,
  };

  const getLiveWorkoutTitle = (dayKey: DayKey): { title: string; modality: 'run' | 'strength' | 'recovery' | 'rest' } => {
    const dyn = weeklyTrainingPlan?.[dayKey];
    if (dyn) {
      const modality =
        dyn.tipo === 'Carrera'
          ? 'run'
          : dyn.tipo === 'Fuerza'
          ? 'strength'
          : dyn.tipo === 'Recuperacion'
          ? 'recovery'
          : 'rest';
      return { title: dyn.tituloCorto, modality };
    }
    if (dayKey === 'lunes') return { title: runPlans.lunes.title, modality: 'run' };
    if (dayKey === 'martes') return { title: strengthPlans.martes.name, modality: 'strength' };
    if (dayKey === 'miercoles') return { title: runPlans.miercoles.title, modality: 'run' };
    if (dayKey === 'jueves') return { title: strengthPlans.jueves.name, modality: 'strength' };
    if (dayKey === 'viernes') return { title: runPlans.viernes.title, modality: 'run' };
    if (dayKey === 'sabado') return { title: 'Piscina, Sauna y Contrastes', modality: 'recovery' };
    return { title: 'Descanso Total', modality: 'rest' };
  };

  const handleSelectWeekday = (dk: DayKey) => {
    onSelectDayKey(dk);
    const weekDate = currentWeekMap[dk];
    if (weekDate) {
      setSelectedDateIso(weekDate);
      setViewYear(parseInt(weekDate.slice(0, 4), 10));
      setViewMonth0(parseInt(weekDate.slice(5, 7), 10) - 1);
    }
    setAdding(false);
    setEditingId(null);
  };

  const handleSelectMonthCell = (dateIso: string, dayKey: DayKey) => {
    setSelectedDateIso(dateIso);
    onSelectDayKey(dayKey);
    setAdding(false);
    setEditingId(null);
  };

  const handleShiftMonth = (delta: number) => {
    const next = shiftYearMonth(viewYear, viewMonth0, delta);
    setViewYear(next.year);
    setViewMonth0(next.monthIndex0);
  };

  const handleJumpToday = () => {
    setViewYear(parseInt(todayIso.slice(0, 4), 10));
    setViewMonth0(parseInt(todayIso.slice(5, 7), 10) - 1);
    setSelectedDateIso(todayIso);
    onSelectDayKey(todayDayKey);
  };

  const handleLaunchWorkoutForDay = (dk: DayKey) => {
    if (onOpenTrainingDay) {
      onOpenTrainingDay(dk);
      return;
    }
    if (dk === 'martes') onOpenStrength('martes');
    else if (dk === 'jueves') onOpenStrength('jueves');
    else if (dk === 'lunes') onOpenRun('lunes');
    else if (dk === 'miercoles') onOpenRun('miercoles');
    else if (dk === 'viernes') onOpenRun('viernes');
    else onOpenTodayForDay(dk);
  };

  const openAddForm = () => {
    setEditingId(null);
    setFStart('17:00');
    setFCategory('estudio');
    setFEnd(addMinutesToHHMM('17:00', DEFAULT_CATEGORY_DURATION_MIN.estudio));
    setFTitle('');
    setFNote('');
    setAdding(true);
  };

  const openEditForm = (blk: ScheduleBlock) => {
    setAdding(false);
    setEditingId(blk.id);
    setFStart(blk.start);
    setFEnd(blk.end);
    setFTitle(blk.title);
    setFCategory(blk.category);
    setFNote(blk.note);
  };

  const handleSaveBlockForm = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!fTitle.trim()) return;
    if (editingId) {
      onUpdateBlock(selectedDayKey, editingId, {
        start: fStart,
        end: fEnd,
        title: fTitle,
        category: fCategory,
        note: fNote,
      });
      setEditingId(null);
      onToast(`Bloque actualizado en ${DAY_LABELS_ES[selectedDayKey]} (sincronizado con Hoy)`);
    } else {
      onAddBlock(selectedDayKey, {
        start: fStart,
        end: fEnd,
        title: fTitle,
        category: fCategory,
        note: fNote,
      });
      setAdding(false);
      onToast(`Bloque añadido a ${DAY_LABELS_ES[selectedDayKey]} (sincronizado con Hoy)`);
    }
  };

  const selectedTopicNum =
    customTopics[selectedDayKey] ?? getDefaultTopicNumberForDay(selectedDayKey, selectedDateIso);
  const selectedTopic = TEMARIO.find((t) => t.num === selectedTopicNum) || TEMARIO[0];
  const selectedTopicBlock = BLOQUE_INFO[selectedTopic.bloque];
  const selectedWorkoutInfo = getLiveWorkoutTitle(selectedDayKey);

  return (
    <div className="space-y-5 sm:space-y-6 pb-8 lg:pb-0">
      {/* Header + Cross-App Live Adherence Summary (compact on mobile so schedule starts above the fold) */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-3.5 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
              Horarios · Semanal y Mensual
            </h1>
            <button
              type="button"
              onClick={() => setShowTopPdfImporter((v) => !v)}
              aria-expanded={showTopPdfImporter}
              className="sm:hidden min-h-[34px] px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              {showTopPdfImporter ? 'Cerrar PDF' : 'PDF'}
            </button>
          </div>
          <p className="hidden sm:block text-xs text-slate-400 leading-relaxed max-w-2xl">
            Cualquier cambio manual o con Gemini IA actualiza al instante la pestaña{' '}
            <strong className="text-slate-200">Hoy</strong>, el progreso diario/mensual, los avisos de 30 min y el portal del preparador.
          </p>
          <div className="hidden sm:flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowTopPdfImporter((v) => !v)}
              aria-expanded={showTopPdfImporter}
              className="min-h-[36px] px-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              {showTopPdfImporter ? 'Ocultar importador PDF' : 'Subir horario semanal PDF'}
            </button>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
              <Lock className="w-3 h-3" aria-hidden="true" />
              Tus cambios no se borran al cambiar de día
            </span>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5 shrink-0">
          <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 sm:px-3 py-2 sm:py-2.5 sm:min-w-[92px]">
            <div className="text-[10px] text-slate-400 truncate">Hoy</div>
            <div className="font-mono-num text-sm sm:text-lg font-bold text-emerald-400 leading-tight">
              {scheduleMetrics.daily.pct}%
            </div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">
              {scheduleMetrics.daily.done}/{scheduleMetrics.daily.total}
            </div>
          </div>
          <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 sm:px-3 py-2 sm:py-2.5 sm:min-w-[92px]">
            <div className="text-[10px] text-slate-400 truncate">7 días</div>
            <div className="font-mono-num text-sm sm:text-lg font-bold text-sky-400 leading-tight">
              {scheduleMetrics.weekly.pct}%
            </div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">
              {scheduleMetrics.weekly.done}/{scheduleMetrics.weekly.total || 0}
            </div>
          </div>
          <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 sm:px-3 py-2 sm:py-2.5 sm:min-w-[92px]">
            <div className="text-[10px] text-slate-400 truncate">30 días</div>
            <div className="font-mono-num text-sm sm:text-lg font-bold text-white leading-tight">
              {scheduleMetrics.monthly.pct}%
            </div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">
              {scheduleMetrics.monthly.activeDays}d
            </div>
          </div>
          <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 sm:px-3 py-2 sm:py-2.5 sm:min-w-[92px]">
            <div className="text-[10px] text-slate-400 flex items-center gap-0.5 truncate">
              <Flame className="w-3 h-3 text-amber-400 shrink-0" aria-hidden="true" /> Racha
            </div>
            <div className="font-mono-num text-sm sm:text-lg font-bold text-amber-300 leading-tight">
              {scheduleMetrics.streakDays}d
            </div>
            <div className="text-[9.5px] sm:text-[10px] text-slate-500 truncate">≥50%</div>
          </div>
        </div>
      </section>

      {showTopPdfImporter && (
        <SchedulePdfImportCard
          onApplyParsedWeeklySchedule={onApplyParsedWeeklySchedule}
          onToast={onToast}
        />
      )}

      {/* SECTION 1: CALENDARIO SEMANAL (Sin scroll interno en móvil; selector de día + Ver semana completa) */}
      <section
        aria-label="Calendario semanal Plan CNP"
        data-testid="horarios-weekly-section"
        className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <CalendarRange className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                Calendario Semanal
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Pulsa cualquier bloque para editarlo o marca el check rápido.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileWeekExpanded((v) => !v);
                setActiveWeeklySlotKey(null);
              }}
              data-testid="horarios-toggle-full-week-btn"
              className={`lg:hidden min-h-[36px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                mobileWeekExpanded
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                  : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-sky-400/50'
              }`}
            >
              {mobileWeekExpanded ? 'Ver un día' : 'Ver semana completa'}
            </button>
            <button
              type="button"
              onClick={() => onOpenTodayForDay(selectedDayKey)}
              className="min-h-[36px] px-3 rounded-xl bg-sky-400/15 border border-sky-400/40 text-sky-300 hover:bg-sky-400 hover:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              Abrir {DAY_LABELS_ES[selectedDayKey]} en Hoy <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Mobile Weekday Selector (L M X J V S D) — Fast 1-day switching without nested scroll */}
        <div
          role="tablist"
          aria-label="Selector rápido de día en Horarios"
          data-testid="horarios-mobile-weekday-selector"
          className="lg:hidden grid grid-cols-7 gap-1"
        >
          {ORDERED_DAY_KEYS.map((dk) => {
            const isSelected = dk === selectedDayKey;
            const isToday = dk === todayDayKey;
            const dayNum = parseInt(currentWeekMap[dk].slice(8, 10), 10);
            return (
              <button
                key={dk}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-label={`${DAY_LABELS_ES[dk]} ${dayNum}${isToday ? ' (Hoy)' : ''}`}
                onClick={() => {
                  handleSelectWeekday(dk);
                  setActiveWeeklySlotKey(null);
                }}
                className={`min-h-[44px] rounded-xl border px-1 py-1 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-sky-400 text-slate-950 border-sky-300 font-extrabold'
                    : isToday
                    ? 'bg-emerald-500/12 border-emerald-400/50 text-emerald-200'
                    : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                }`}
              >
                <span className="text-xs font-extrabold leading-none">{DAY_LETTER_ES[dk]}</span>
                <span
                  className={`font-mono-num text-[10px] leading-none ${
                    isSelected ? 'text-slate-900 font-bold' : isToday ? 'text-emerald-300' : 'text-slate-500'
                  }`}
                >
                  {dayNum}
                </span>
              </button>
            );
          })}
        </div>

        {/* Mobile View: Single Day (default) OR Full Week — ZERO nested scroll containers */}
        <div className="lg:hidden space-y-3" data-testid="horarios-mobile-day-list">
          {(mobileWeekExpanded ? ORDERED_DAY_KEYS : [selectedDayKey]).map((dk) => {
            const blocks = sortScheduleBlocks(schedule.days[dk] || []);
            const dateIso = currentWeekMap[dk];
            const dayNum = parseInt(dateIso.slice(8, 10), 10);
            const isToday = dk === todayDayKey;
            const doneCount = blocks.filter((b) => getBlockStatus(b) === 'done').length;
            const workout = getLiveWorkoutTitle(dk);
            const topicNum = customTopics[dk] ?? getDefaultTopicNumberForDay(dk, dateIso);

            return (
              <div
                key={dk}
                data-testid={`horarios-day-card-${dk}`}
                className={`rounded-xl border overflow-hidden ${
                  isToday
                    ? 'bg-[#0c1423] border-emerald-400/40'
                    : 'bg-[#090e17] border-[#223047]'
                }`}
              >
                {/* Compact Day Header */}
                <div className="px-3 py-2 border-b border-[#1d2a40] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-bold text-white truncate">
                      {DAY_LABELS_ES[dk]}{' '}
                      <span className="font-mono-num text-slate-400">{dayNum}</span>
                    </span>
                    {isToday && (
                      <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                        Hoy
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-slate-400 truncate">
                      ·{' '}
                      {workout.modality === 'run'
                        ? 'Carrera'
                        : workout.modality === 'strength'
                        ? 'Fuerza'
                        : workout.modality === 'recovery'
                        ? 'Piscina'
                        : 'Descanso'}{' '}
                      · T{topicNum}
                    </span>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-emerald-300 shrink-0">
                    {doneCount}/{blocks.length}
                  </span>
                </div>

                {/* Full Natural-Height Single-Line Fast-Scan Rows (NO overflow-y-auto!) */}
                <div className="divide-y divide-[#182236]">
                  {blocks.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-slate-500">Sin bloques en este día.</div>
                  ) : (
                    blocks.map((blk) => {
                      const meta =
                        SCHEDULE_CATEGORY_META[blk.category] || SCHEDULE_CATEGORY_META.personal;
                      const status = getBlockStatus(blk);
                      const isDone = status === 'done';
                      const isMissed = status === 'missed';
                      const slotKey = `${dk}:${blk.id}`;
                      const isExpanded = activeWeeklySlotKey === slotKey;

                      return (
                        <div
                          key={blk.id}
                          className={
                            isDone
                              ? 'bg-emerald-500/[0.05]'
                              : isMissed
                              ? 'bg-rose-500/[0.05]'
                              : ''
                          }
                        >
                          <div className="flex items-center gap-2 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => {
                                handleSelectWeekday(dk);
                                setActiveWeeklySlotKey((prev) =>
                                  prev === slotKey ? null : slotKey
                                );
                              }}
                              className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer py-0.5"
                            >
                              <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isDone ? 'bg-emerald-400' : isMissed ? 'bg-rose-400' : meta.bar
                                }`}
                              />
                              <span className="font-mono-num text-[11px] font-bold text-slate-300 shrink-0">
                                {blk.start}
                              </span>
                              <span className="text-slate-600 shrink-0">·</span>
                              <span
                                className={`text-[13px] font-medium truncate ${
                                  isDone
                                    ? 'line-through text-slate-400'
                                    : isMissed
                                    ? 'line-through text-rose-300/80'
                                    : 'text-slate-100'
                                }`}
                              >
                                {blk.title}
                              </span>
                              <span
                                className={`text-[10px] font-semibold shrink-0 ml-auto ${meta.text}`}
                              >
                                {meta.short}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onSetBlockStatus(dk, blk.id, isDone ? 'pending' : 'done')
                              }
                              aria-label={
                                isDone
                                  ? `Desmarcar ${blk.title}`
                                  : `Marcar ${blk.title} como completado`
                              }
                              className={`min-h-[38px] min-w-[38px] rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                isDone
                                  ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                  : isMissed
                                  ? 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                                  : 'bg-[#111927] border-[#26354f] text-slate-400 hover:text-emerald-300'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="px-3 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2 bg-[#0b1220] border-t border-[#182236]">
                              <div className="text-[11px] text-slate-400">
                                <span className="font-mono-num text-slate-300 font-semibold">
                                  {blk.start}–{blk.end}
                                </span>{' '}
                                · {meta.label}
                                {blk.note ? ` · ${blk.note}` : ''}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSetBlockStatus(
                                      dk,
                                      blk.id,
                                      isMissed ? 'pending' : 'missed'
                                    );
                                    setActiveWeeklySlotKey(null);
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#26354f] text-[11px] font-semibold text-rose-300 cursor-pointer"
                                >
                                  {isMissed ? 'Quitar fallo' : 'No hecho'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleSelectWeekday(dk);
                                    openEditForm(blk);
                                    setActiveWeeklySlotKey(null);
                                    document
                                      .getElementById('horarios-day-inspector')
                                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-sky-400/15 border border-sky-400/40 text-[11px] font-semibold text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" /> Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteBlock(dk, blk.id);
                                    setActiveWeeklySlotKey(null);
                                    onToast('Bloque eliminado');
                                  }}
                                  aria-label={`Eliminar ${blk.title}`}
                                  className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#26354f] text-slate-400 hover:text-rose-300 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop 7-Column Interactive Weekly Grid (natural height, zero cramped inner scroll) */}
        <div className="hidden lg:grid lg:grid-cols-7 gap-2.5">
          {ORDERED_DAY_KEYS.map((dk) => {
            const blocks = sortScheduleBlocks(schedule.days[dk] || []);
            const dateIso = currentWeekMap[dk];
            const dayNum = parseInt(dateIso.slice(8, 10), 10);
            const isToday = dk === todayDayKey;
            const isSelected = dk === selectedDayKey;
            const doneCount = blocks.filter((b) => getBlockStatus(b) === 'done').length;
            const workout = getLiveWorkoutTitle(dk);
            const topicNum = customTopics[dk] ?? getDefaultTopicNumberForDay(dk, dateIso);

            return (
              <div
                key={dk}
                className={`rounded-xl border flex flex-col overflow-hidden transition-colors ${
                  isSelected
                    ? 'bg-[#0e1729] border-sky-400 ring-1 ring-sky-400/35'
                    : isToday
                    ? 'bg-[#0c1423] border-emerald-400/45'
                    : 'bg-[#090e17] border-[#223047]'
                }`}
              >
                {/* Column Header */}
                <button
                  type="button"
                  onClick={() => handleSelectWeekday(dk)}
                  className="p-2.5 text-left border-b border-[#223047] hover:bg-white/[0.03] transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-white">
                      {DAY_LABELS_ES[dk].slice(0, 3)}{' '}
                      <span className="font-mono-num text-slate-400">{dayNum}</span>
                    </span>
                    {isToday ? (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950">
                        HOY
                      </span>
                    ) : (
                      <span className="font-mono-num text-[10px] text-slate-400">
                        {doneCount}/{blocks.length}
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px]">
                    <span
                      className={`font-semibold truncate ${
                        workout.modality === 'run'
                          ? 'text-emerald-400'
                          : workout.modality === 'strength'
                          ? 'text-sky-400'
                          : workout.modality === 'recovery'
                          ? 'text-teal-300'
                          : 'text-slate-400'
                      }`}
                    >
                      {workout.modality === 'run'
                        ? 'Correr'
                        : workout.modality === 'strength'
                        ? 'Fuerza'
                        : workout.modality === 'recovery'
                        ? 'Piscina'
                        : 'Libre'}
                    </span>
                    <span className="font-mono-num text-sky-300/90 shrink-0">T{topicNum}</span>
                  </div>
                </button>

                {/* Blocks List — Natural Height (No nested vertical scroll) */}
                <div className="p-1.5 space-y-1 flex-1">
                  {blocks.map((blk) => {
                    const meta =
                      SCHEDULE_CATEGORY_META[blk.category] || SCHEDULE_CATEGORY_META.personal;
                    const status = getBlockStatus(blk);
                    const isDone = status === 'done';
                    const isMissed = status === 'missed';

                    return (
                      <button
                        key={blk.id}
                        type="button"
                        onClick={() =>
                          onSetBlockStatus(dk, blk.id, isDone ? 'pending' : 'done')
                        }
                        title={`${blk.start}-${blk.end} · ${blk.title}${blk.note ? ` (${blk.note})` : ''}`}
                        className={`w-full text-left rounded-lg border px-2 py-1.5 transition-colors cursor-pointer ${
                          isDone
                            ? 'bg-emerald-500/12 border-emerald-500/35'
                            : isMissed
                            ? 'bg-rose-500/10 border-rose-500/35'
                            : 'bg-[#111927] border-[#223047] hover:border-slate-500/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-num text-[10px] font-bold text-slate-300">
                            {blk.start}
                          </span>
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isDone ? 'bg-emerald-400' : isMissed ? 'bg-rose-400' : meta.bar
                            }`}
                          />
                        </div>
                        <div
                          className={`text-[11px] leading-snug font-medium truncate mt-0.5 ${
                            isDone
                              ? 'line-through text-slate-400'
                              : isMissed
                              ? 'line-through text-rose-300/80'
                              : 'text-slate-100'
                          }`}
                        >
                          {blk.title}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 2: CALENDARIO MENSUAL + DETALLE SINCRONIZADO DEL DÍA */}
      <section
        aria-label="Calendario mensual Plan CNP"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        {/* Left: Monthly Calendar Grid */}
        <div className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sky-400">
                <Calendar className="w-4 h-4" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold text-white">Calendario Mensual</h2>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {formatYearMonthTitle(viewYear, viewMonth0)} · Pulsa cualquier fecha para ver su detalle y editar ese día.
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleShiftMonth(-1)}
                aria-label="Mes anterior"
                className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleJumpToday}
                className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-bold text-sky-300 hover:text-white cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => handleShiftMonth(1)}
                aria-label="Mes siguiente"
                className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAY_SHORT_MON_ES.map((lbl) => (
              <div
                key={lbl}
                className="text-[11px] font-bold uppercase tracking-wider text-slate-400 py-1"
              >
                {lbl}
              </div>
            ))}
          </div>

          {/* Month Days Grid */}
          <div className="grid grid-cols-7 gap-1.5">
            {monthCells.map((cell) => {
              const summary = monthSummaries[cell.dateIso];
              const isSelected = cell.dateIso === selectedDateIso;
              const workoutInfo = getLiveWorkoutTitle(cell.dayKey);
              const hasLoggedWorkout = (summary?.workouts.length || 0) > 0;
              const hasStudyTest = (summary?.studyTests.length || 0) > 0;
              const pct = summary?.adherencePct;

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  onClick={() => handleSelectMonthCell(cell.dateIso, cell.dayKey)}
                  aria-label={`${DAY_LABELS_ES[cell.dayKey]} ${cell.dateIso}`}
                  aria-pressed={isSelected}
                  className={`min-h-[70px] sm:min-h-[82px] rounded-xl border p-1.5 sm:p-2 flex flex-col justify-between text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-sky-500/15 border-sky-400 ring-1 ring-sky-400/50'
                      : cell.isToday
                      ? 'bg-emerald-500/12 border-emerald-400/60'
                      : cell.inCurrentMonth
                      ? 'bg-[#090e17] border-[#223047] hover:border-slate-500/80'
                      : 'bg-[#090e17]/40 border-[#1b2638] opacity-55 hover:opacity-85'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-mono-num text-xs font-bold ${
                        cell.isToday
                          ? 'text-emerald-300'
                          : isSelected
                          ? 'text-white'
                          : cell.inCurrentMonth
                          ? 'text-slate-200'
                          : 'text-slate-500'
                      }`}
                    >
                      {cell.dayNumber}
                    </span>
                    <span className="font-mono-num text-[9px] text-slate-500">
                      T{summary?.topicNum}
                    </span>
                  </div>

                  {/* Modality & Activity Indicators */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      <span
                        title={workoutInfo.title}
                        className={`w-2 h-2 rounded-full ${
                          hasLoggedWorkout
                            ? 'bg-emerald-400 ring-2 ring-emerald-400/30'
                            : workoutInfo.modality === 'run'
                            ? 'bg-emerald-400/60'
                            : workoutInfo.modality === 'strength'
                            ? 'bg-sky-400/70'
                            : workoutInfo.modality === 'recovery'
                            ? 'bg-teal-400/60'
                            : 'bg-slate-600'
                        }`}
                      />
                      {hasStudyTest && (
                        <span
                          title={`${summary.studyTests.length} test(s) Edupol`}
                          className="w-2 h-2 rounded-full bg-amber-400"
                        />
                      )}
                      {pct !== null && (
                        <span className="font-mono-num text-[9px] font-bold text-slate-300 ml-auto">
                          {pct}%
                        </span>
                      )}
                    </div>

                    {pct !== null && (
                      <div className="w-full h-1 rounded-full bg-[#1a2538] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 75
                              ? 'bg-emerald-400'
                              : pct >= 40
                              ? 'bg-sky-400'
                              : 'bg-amber-400'
                          }`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-[#223047] text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400" /> Carrera / Entrenamiento registrado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-400" /> Fuerza Nou Mestalla
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" /> Test Edupol realizado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-mono-num text-slate-300">T#</span> Tema asignado
            </span>
          </div>
        </div>

        {/* Right: Selected Day Live Inspector + Direct Cross-App Actions */}
        <div className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-sky-400">
                {DAY_LABELS_ES[selectedDayKey]} · {selectedDateIso}
                {selectedDateIso === todayIso ? ' (Hoy)' : ''}
              </p>
              <h3 className="font-display text-lg font-bold text-white mt-0.5">
                {selectedWorkoutInfo.title}
              </h3>
              <p className="text-xs text-slate-400">
                {selectedDayMeta.location} · Tema {selectedTopic.num} ({selectedTopicBlock.short})
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenTodayForDay(selectedDayKey)}
              className="min-h-[34px] px-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              Ver en Hoy <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Connected App Shortcuts */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => handleLaunchWorkoutForDay(selectedDayKey)}
              className="rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 p-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-emerald-400 text-[11px] font-bold">
                {selectedWorkoutInfo.modality === 'strength' ? (
                  <Dumbbell className="w-3.5 h-3.5" />
                ) : (
                  <Footprints className="w-3.5 h-3.5" />
                )}
                Entrenamiento
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                {selectedDateSummary.workouts.length > 0
                  ? `${selectedDateSummary.workouts.length} reg.`
                  : 'Abrir sesión'}
              </div>
            </button>

            {!nutritionDisabled && (
              <button
                type="button"
                onClick={onOpenNutrition}
                className="rounded-xl bg-[#090e17] border border-[#223047] hover:border-amber-400/60 p-2.5 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 text-amber-300 text-[11px] font-bold">
                  <Utensils className="w-3.5 h-3.5" />
                  Nutrición
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                  {selectedDateIso === todayIso
                    ? `${todayNutrition.eatenKcal} kcal`
                    : 'Menú déficit'}
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenStudy}
              className="rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400/60 p-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-sky-400 text-[11px] font-bold">
                <BookOpen className="w-3.5 h-3.5" />
                Estudio
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                {selectedDateSummary.studyTests.length > 0
                  ? `${selectedDateSummary.studyTests.length} test(s)`
                  : `Tema ${selectedTopic.num}`}
              </div>
            </button>
          </div>

          {/* Synced Topic Selector */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase text-sky-400">
                Tema Edupol · {DAY_LABELS_ES[selectedDayKey]}
              </div>
              <div className="text-xs font-semibold text-white truncate">
                T{selectedTopic.num} · {selectedTopic.titulo}
              </div>
            </div>
            <select
              aria-label={`Cambiar tema de ${DAY_LABELS_ES[selectedDayKey]} en Horarios`}
              value={selectedTopic.num}
              onChange={(e) => onSelectDailyTopic(selectedDayKey, Number(e.target.value))}
              className="min-h-[34px] max-w-[116px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs font-semibold text-slate-200 outline-none focus:border-sky-400 cursor-pointer shrink-0"
            >
              {TEMARIO.map((t) => (
                <option key={t.num} value={t.num}>
                  T{t.num} · {t.titulo.slice(0, 20)}
                </option>
              ))}
            </select>
          </div>

          {/* Editable Blocks for Selected Weekday */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-300">
                Bloques de {DAY_LABELS_ES[selectedDayKey]} ({selectedDayBlocks.length})
              </h4>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={openAddForm}
                  className="min-h-[32px] px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Añadir
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onResetDay(selectedDayKey);
                    onToast(`Horario de ${DAY_LABELS_ES[selectedDayKey]} restaurado`);
                  }}
                  aria-label={`Restaurar horario de ${DAY_LABELS_ES[selectedDayKey]}`}
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>

            {(adding || editingId) && (
              <form
                onSubmit={handleSaveBlockForm}
                className="rounded-xl bg-[#090e17] border border-sky-400/50 p-3 space-y-2.5"
              >
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="time"
                    value={fStart}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFStart(next);
                      if (!editingId && /^\d{2}:\d{2}$/.test(next)) {
                        setFEnd(addMinutesToHHMM(next, DEFAULT_CATEGORY_DURATION_MIN[fCategory] || 60));
                      }
                    }}
                    required
                    aria-label="Hora de inicio"
                    className="min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs font-mono-num text-white"
                  />
                  <input
                    type="time"
                    value={fEnd}
                    onChange={(e) => setFEnd(e.target.value)}
                    required
                    aria-label="Hora de fin"
                    className="min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs font-mono-num text-white"
                  />
                </div>
                <select
                  value={fCategory}
                  onChange={(e) => {
                    const cat = e.target.value as ScheduleCategory;
                    setFCategory(cat);
                    if (!editingId) {
                      setFEnd(addMinutesToHHMM(fStart, DEFAULT_CATEGORY_DURATION_MIN[cat] || 60));
                    }
                  }}
                  aria-label="Categoría del bloque"
                  className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
                >
                  {(Object.keys(SCHEDULE_CATEGORY_META) as ScheduleCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {SCHEDULE_CATEGORY_META[c].label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={fTitle}
                  onChange={(e) => setFTitle(e.target.value)}
                  placeholder="Título del bloque..."
                  required
                  maxLength={100}
                  className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white placeholder:text-slate-500"
                />
                <input
                  type="text"
                  value={fNote}
                  onChange={(e) => setFNote(e.target.value)}
                  placeholder="Nota opcional..."
                  maxLength={180}
                  className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white placeholder:text-slate-500"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAdding(false);
                      setEditingId(null);
                    }}
                    className="min-h-[32px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-slate-300 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="min-h-[32px] px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    {editingId ? 'Guardar' : 'Añadir'}
                  </button>
                </div>
              </form>
            )}

            {/* Natural-height fast-scan block list (zero nested vertical scroll) */}
            <div
              id="horarios-day-inspector"
              data-testid="horarios-inspector-list"
              className="space-y-1.5"
            >
              {selectedDayBlocks.map((blk) => {
                const meta =
                  SCHEDULE_CATEGORY_META[blk.category] || SCHEDULE_CATEGORY_META.personal;
                const st = getBlockStatus(blk);
                const isDone = st === 'done';
                const isMissed = st === 'missed';
                const isOpen = activeInspectorSlotId === blk.id;

                return (
                  <div
                    key={blk.id}
                    className={`rounded-xl border transition-colors ${
                      isDone
                        ? 'bg-emerald-500/[0.06] border-emerald-500/30'
                        : isMissed
                        ? 'bg-rose-500/[0.06] border-rose-500/30'
                        : 'bg-[#090e17] border-[#223047]'
                    }`}
                  >
                    <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveInspectorSlotId((prev) => (prev === blk.id ? null : blk.id))
                        }
                        className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer py-0.5"
                      >
                        <span
                          aria-hidden="true"
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isDone ? 'bg-emerald-400' : isMissed ? 'bg-rose-400' : meta.bar
                          }`}
                        />
                        <span className="font-mono-num text-[11px] font-bold text-slate-300 shrink-0">
                          {blk.start}
                        </span>
                        <span className="text-slate-600 shrink-0">·</span>
                        <span
                          className={`text-xs font-semibold truncate ${
                            isDone || isMissed ? 'line-through text-slate-400' : 'text-white'
                          }`}
                        >
                          {blk.title}
                        </span>
                        <span
                          className={`text-[10px] font-semibold shrink-0 ml-auto ${meta.text}`}
                        >
                          {meta.short}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onSetBlockStatus(selectedDayKey, blk.id, isDone ? 'pending' : 'done')
                        }
                        aria-label={`Hecho: ${blk.title}`}
                        className={`min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center shrink-0 cursor-pointer ${
                          isDone
                            ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                            : isMissed
                            ? 'bg-rose-500/15 border-rose-400/50 text-rose-300'
                            : 'bg-[#111927] border-[#26354f] text-slate-400 hover:text-emerald-300'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      </button>
                    </div>

                    {isOpen && (
                      <div className="px-2.5 pb-2.5 pt-1.5 border-t border-[#1a263c] flex flex-wrap items-center justify-between gap-2 bg-[#0b1220] rounded-b-xl">
                        <span className="font-mono-num text-[11px] text-slate-400">
                          {blk.start}–{blk.end} · {meta.label}
                          {blk.note ? ` · ${blk.note}` : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSetBlockStatus(
                                selectedDayKey,
                                blk.id,
                                isMissed ? 'pending' : 'missed'
                              );
                              setActiveInspectorSlotId(null);
                            }}
                            className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                              isMissed
                                ? 'bg-rose-500 border-rose-400 text-white'
                                : 'bg-[#111927] border-[#26354f] text-rose-300'
                            }`}
                          >
                            <X className="w-3 h-3" />
                            {isMissed ? 'Quitar fallo' : 'No hecho'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              openEditForm(blk);
                              setActiveInspectorSlotId(null);
                            }}
                            aria-label={`Editar bloque ${blk.title}`}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#26354f] text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteBlock(selectedDayKey, blk.id);
                              setActiveInspectorSlotId(null);
                              onToast('Bloque eliminado');
                            }}
                            aria-label={`Eliminar bloque ${blk.title}`}
                            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#26354f] text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: APARTADO GEMINI IA DEBAJO DE LOS CALENDARIOS */}
      <GeminiSchedulePanel
        mode="flexible"
        selectedDayKey={selectedDayKey}
        schedule={schedule}
        onApplyAiDay={onApplyAiDay}
        onApplyAiWeek={onApplyAiWeek}
        onToast={onToast}
      />

      {/* SECTION 4: CARGAR HORARIO SEMANAL DESDE PDF (LECTURA VISUAL POR 7 COLUMNAS) */}
      <SchedulePdfImportCard
        onApplyParsedWeeklySchedule={onApplyParsedWeeklySchedule}
        onToast={onToast}
      />
    </div>
  );
};
