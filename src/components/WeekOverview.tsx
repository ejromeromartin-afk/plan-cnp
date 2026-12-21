import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Utensils,
  Waves,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { WEEKLY_SCHEDULE } from '../data/workouts';
import type {
  AthleteProfile,
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
  WeeklyDaySchedule,
  WeeklyTrainingPlan,
  WorkoutLog,
} from '../types/training';
import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import { summarizeDayCompletion } from '../utils/scheduleGrouping';
import { getDefaultTopicNumberForDay } from '../utils/scheduleUtils';
import {
  estimateWorkoutKcal,
  formatClock,
  formatPace,
  getDayKeyFromDate,
  getTodayISO,
} from '../utils/trainingMath';
import { DailyScheduleSection } from './DailyScheduleSection';

interface WeekOverviewProps {
  selectedDayKey: DayKey;
  onSelectDayKey: (dayKey: DayKey) => void;
  customTopics: Partial<Record<DayKey, number>>;
  onSelectDailyTopic: (dayKey: DayKey, topicNum: number) => void;
  profile: AthleteProfile;
  logs: WorkoutLog[];
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  weeklyTrainingPlan?: WeeklyTrainingPlan;
  syncStatus: 'local' | 'syncing' | 'synced' | 'error';
  todayNutrition: {
    eatenKcal: number;
    kcalTarget: number;
    eatenProt: number;
    protTarget: number;
    completedCount: number;
    totalSlots: number;
  };
  nutritionDisabled?: boolean;
  studySummary: {
    totalQuestions: number;
    testsCount: number;
    avgScore: number;
    cutoff: number;
    wrongCount: number;
  };
  onOpenStrength: (day: StrengthDayId) => void;
  onOpenRun: (day: RunDayId) => void;
  onOpenTrainingDay?: (day: DayKey) => void;
  onOpenNutrition: () => void;
  onOpenStudy: () => void;
  weeklySchedule: WeeklyScheduleData;
  onSetScheduleBlockStatus: (dayKey: DayKey, blockId: string, status: ScheduleBlockStatus) => void;
  onAddScheduleBlock: (
    dayKey: DayKey,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onUpdateScheduleBlock: (
    dayKey: DayKey,
    blockId: string,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onDeleteScheduleBlock: (dayKey: DayKey, blockId: string) => void;
  onReorderScheduleBlocks: (
    dayKey: DayKey,
    fromIndex: number,
    toIndex: number,
    blockCount?: number
  ) => void;
  onResetScheduleDay: (dayKey: DayKey) => void;
  onApplyAiDaySchedule: (dayKey: DayKey, blocks: ScheduleBlock[], summary: string) => void;
  onApplyAiWeeklySchedule: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onLogRecovery: (payload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onToast: (msg: string) => void;
}

export const WeekOverview: React.FC<WeekOverviewProps> = ({
  selectedDayKey,
  onSelectDayKey,
  customTopics,
  onSelectDailyTopic,
  profile,
  logs,
  strengthPlans,
  runPlans,
  weeklyTrainingPlan,
  syncStatus,
  todayNutrition,
  nutritionDisabled = false,
  studySummary,
  onOpenStrength,
  onOpenRun,
  onOpenTrainingDay,
  onOpenNutrition,
  onOpenStudy,
  weeklySchedule,
  onSetScheduleBlockStatus,
  onAddScheduleBlock,
  onUpdateScheduleBlock,
  onDeleteScheduleBlock,
  onReorderScheduleBlocks,
  onResetScheduleDay,
  onApplyAiDaySchedule,
  onApplyAiWeeklySchedule,
  onLogRecovery,
  onToast,
}) => {
  const todayIso = getTodayISO();
  const todayKey: DayKey = getDayKeyFromDate(todayIso);
  const [savingRecovery, setSavingRecovery] = useState(false);

  const selectedTopicNum =
    customTopics[selectedDayKey] ?? getDefaultTopicNumberForDay(selectedDayKey, todayIso);
  const selectedTopic = TEMARIO.find((t) => t.num === selectedTopicNum) || TEMARIO[0];
  const selectedTopicBlock = BLOQUE_INFO[selectedTopic.bloque];

  const handleSelectDailyTopic = (topicNum: number) => {
    onSelectDailyTopic(selectedDayKey, topicNum);
  };

  const liveSchedule = useMemo<WeeklyDaySchedule[]>(() => {
    return WEEKLY_SCHEDULE.map((d) => {
      const dyn = weeklyTrainingPlan?.[d.dayKey];
      if (dyn) {
        const modality: WeeklyDaySchedule['modality'] =
          dyn.tipo === 'Carrera'
            ? 'run'
            : dyn.tipo === 'Fuerza'
            ? 'strength'
            : dyn.tipo === 'Recuperacion'
            ? 'recovery'
            : 'rest';
        const firstDesc =
          dyn.descripcion
            .split(/\n+/)
            .map((l) => l.trim())
            .filter(Boolean)[0] || '';
        const targetLine =
          [dyn.horario, dyn.subtituloRitmo].filter(Boolean).join(' · ') ||
          (dyn.ejercicios.length > 0 ? `${dyn.ejercicios.length} ejercicios` : dyn.tituloCorto);
        return {
          ...d,
          modality,
          title: dyn.tituloCorto,
          subtitle: firstDesc || dyn.subtituloRitmo || d.subtitle,
          location: dyn.ubicacion || d.location,
          targetLine,
        };
      }

      if (d.actionTarget === 'strength_martes') {
        const p = strengthPlans.martes;
        return {
          ...d,
          title: p.name,
          subtitle: p.subtitle,
          location: p.location,
          targetLine: p.highlights.slice(0, 3).join(' · ') || `${p.steps.length} ejercicios`,
        };
      }
      if (d.actionTarget === 'strength_jueves') {
        const p = strengthPlans.jueves;
        return {
          ...d,
          title: p.name,
          subtitle: p.subtitle,
          location: p.location,
          targetLine: p.highlights.slice(0, 3).join(' · ') || `${p.steps.length} ejercicios`,
        };
      }
      if (d.actionTarget === 'run_lunes') {
        const p = runPlans.lunes;
        return { ...d, title: p.title, subtitle: p.subtitle, location: p.location, targetLine: `${p.targetDistanceKm} km · ${p.targetPaceLabel}` };
      }
      if (d.actionTarget === 'run_miercoles') {
        const p = runPlans.miercoles;
        return { ...d, title: p.title, subtitle: p.subtitle, location: p.location, targetLine: p.targetPaceLabel };
      }
      if (d.actionTarget === 'run_viernes') {
        const p = runPlans.viernes;
        return { ...d, title: p.title, subtitle: p.subtitle, location: p.location, targetLine: `${p.targetDistanceKm} km · ${p.targetPaceLabel}` };
      }
      return d;
    });
  }, [strengthPlans, runPlans, weeklyTrainingPlan]);

  const selectedDay: WeeklyDaySchedule =
    liveSchedule.find((d) => d.dayKey === selectedDayKey) || liveSchedule[0];

  const todayLogs = useMemo(() => logs.filter((l) => l.date === todayIso), [logs, todayIso]);
  const todayBurn = useMemo(
    () => todayLogs.reduce((acc, l) => acc + (l.estimatedKcalBurn || 0), 0),
    [todayLogs]
  );

  // Last 7 days summary metrics
  const recentStats = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 14);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    const recent = logs.filter((l) => l.date >= cutoffIso);
    const km = recent.reduce((acc, l) => acc + (l.distanceKm || 0), 0);
    const pullups = recent.reduce((acc, l) => acc + (l.pullupsTotal || 0), 0);
    const sessions = recent.length;
    const lastRun = logs.find((l) => l.modality === 'run' && l.avgPaceSecPerKm > 0);
    return {
      km: Number(km.toFixed(1)),
      pullups,
      sessions,
      lastRunPace: lastRun ? formatPace(lastRun.avgPaceSecPerKm) : '—',
    };
  }, [logs]);

  const handleLaunchDay = (day: WeeklyDaySchedule) => {
    if (onOpenTrainingDay) {
      onOpenTrainingDay(day.dayKey);
      return;
    }
    if (day.actionTarget === 'strength_martes') {
      onOpenStrength('martes');
    } else if (day.actionTarget === 'strength_jueves') {
      onOpenStrength('jueves');
    } else if (day.actionTarget === 'run_lunes') {
      onOpenRun('lunes');
    } else if (day.actionTarget === 'run_miercoles') {
      onOpenRun('miercoles');
    } else if (day.actionTarget === 'run_viernes') {
      onOpenRun('viernes');
    }
  };

  const handleQuickLogRecovery = async () => {
    const recoveryDay = weeklyTrainingPlan?.[selectedDayKey];
    setSavingRecovery(true);
    try {
      await onLogRecovery({
        date: todayIso,
        dayKey: selectedDayKey,
        modality: 'recovery',
        title: recoveryDay?.tituloCorto || selectedDay.title || 'Recuperación activa',
        location: recoveryDay?.ubicacion || selectedDay.location || 'Piscina / Sauna',
        durationMin: 45,
        estimatedKcalBurn: estimateWorkoutKcal({
          modality: 'recovery',
          weightKg: profile.currentWeightKg,
          durationMin: 45,
        }),
        distanceKm: 0,
        avgPaceSecPerKm: 0,
        cadenceSpm: 0,
        avgHr: 0,
        splits: [],
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: 3,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: ['Recuperación activa', 'Hombro OK', 'Lumbar OK'],
        notes: recoveryDay?.descripcion || selectedDay.subtitle || 'Sesión de recuperación activa.',
        source: 'manual',
      });
      onToast('Recuperación registrada y sincronizada');
    } finally {
      setSavingRecovery(false);
    }
  };

  const DAY_LETTER_ES: Record<DayKey, string> = {
    lunes: 'L',
    martes: 'M',
    miercoles: 'X',
    jueves: 'J',
    viernes: 'V',
    sabado: 'S',
    domingo: 'D',
  };

  const selectedDayCompletion = useMemo(
    () => summarizeDayCompletion(weeklySchedule.days[selectedDayKey] || []),
    [weeklySchedule.days, selectedDayKey]
  );

  return (
    <div className="space-y-4 sm:space-y-5 pb-8 lg:pb-0">
      {/* Sticky Compact Top Day Selector (L M X J V S D) + Completion Summary */}
      <div
        data-testid="hoy-weekday-switcher"
        className="sticky top-14 z-20 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-3.5 py-2 bg-[#090e17]/95 backdrop-blur-md border-b border-[#223047] lg:border lg:rounded-2xl space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display text-sm sm:text-base font-bold text-white truncate">
              {selectedDay.label}
            </span>
            {selectedDayKey === todayKey ? (
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Hoy
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onSelectDayKey(todayKey)}
                className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 transition-colors cursor-pointer shrink-0"
              >
                Volver a hoy
              </button>
            )}
          </div>

          <div
            data-testid="hoy-completion-summary"
            className="flex items-center gap-1.5 shrink-0"
          >
            <span className="font-mono-num text-xs font-bold text-emerald-300">
              {selectedDayCompletion.done}/{selectedDayCompletion.total}
            </span>
            <span className="text-[11px] font-medium text-slate-400">
              completados
            </span>
            {selectedDayCompletion.total > 0 && (
              <span className="font-mono-num text-[11px] font-semibold text-slate-500">
                ({selectedDayCompletion.pct}%)
              </span>
            )}
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Selector compacto de día de la semana (L M X J V S D)"
          className="grid grid-cols-7 gap-1 sm:gap-1.5"
        >
          {WEEKLY_SCHEDULE.map((d) => {
            const isSelected = d.dayKey === selectedDayKey;
            const isToday = d.dayKey === todayKey;
            const hasLog = logs.some((l) => l.dayKey === d.dayKey && l.date === todayIso);
            const letter = DAY_LETTER_ES[d.dayKey];

            return (
              <button
                key={d.dayKey}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-label={`${d.label}${isToday ? ' (Hoy)' : ''}`}
                onClick={() => onSelectDayKey(d.dayKey)}
                className={`relative min-h-[40px] sm:min-h-[42px] rounded-xl border px-1 py-1 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-sky-400 text-slate-950 border-sky-300 font-extrabold'
                    : isToday
                    ? 'bg-emerald-500/12 border-emerald-400/50 text-emerald-200 hover:border-emerald-300'
                    : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500 hover:text-white'
                }`}
              >
                <span className="text-[13px] font-extrabold leading-none">{letter}</span>
                <span
                  className={`text-[9px] leading-none font-semibold ${
                    isSelected ? 'text-slate-900' : isToday ? 'text-emerald-300' : 'text-slate-500'
                  }`}
                >
                  {isToday ? 'HOY' : d.short}
                </span>
                {hasLog && (
                  <Check
                    className={`w-2.5 h-2.5 absolute top-1 right-1 ${
                      isSelected ? 'text-slate-950' : 'text-emerald-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Automatic Editable Daily Schedule + Inline Daily Gemini IA */}
      <DailyScheduleSection
        selectedDayKey={selectedDayKey}
        selectedDayLabel={selectedDay.label}
        schedule={weeklySchedule}
        onSetBlockStatus={onSetScheduleBlockStatus}
        onAddBlock={onAddScheduleBlock}
        onUpdateBlock={onUpdateScheduleBlock}
        onDeleteBlock={onDeleteScheduleBlock}
        onReorderBlocks={onReorderScheduleBlocks}
        onResetDay={onResetScheduleDay}
        onApplyAiDay={onApplyAiDaySchedule}
        onApplyAiWeek={onApplyAiWeeklySchedule}
        onToast={onToast}
      />

      {/* Compact Split Hero: Left Half = Entreno del día | Right Half = Tema que toca hoy + Compact Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#223047] overflow-hidden">
          {/* Left Vertical Half: Workout Session */}
          <div className="p-4 sm:p-5 flex flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wide">
                Entrenamiento · {selectedDay.label}
                {selectedDay.dayKey === todayKey ? ' (Hoy)' : ''}
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white leading-snug">
                {selectedDay.title}
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                {selectedDay.location} · {selectedDay.subtitle}
              </p>
              <p className="font-mono-num text-xs font-semibold text-sky-400">
                {selectedDay.targetLine}
              </p>
            </div>

            <div className="pt-1">
              {selectedDay.modality === 'strength' || selectedDay.modality === 'run' ? (
                <button
                  type="button"
                  onClick={() => handleLaunchDay(selectedDay)}
                  className={`min-h-[40px] px-4 rounded-xl font-bold text-xs text-slate-950 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    selectedDay.modality === 'run'
                      ? 'bg-emerald-400 hover:bg-emerald-300'
                      : 'bg-sky-400 hover:bg-sky-300'
                  }`}
                >
                  {selectedDay.modality === 'run' ? 'Abrir carrera' : 'Abrir fuerza'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : selectedDay.modality === 'recovery' ? (
                <button
                  type="button"
                  onClick={handleQuickLogRecovery}
                  disabled={savingRecovery}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Waves className="w-3.5 h-3.5" />
                  {savingRecovery ? 'Registrando...' : 'Registrar Piscina'}
                </button>
              ) : (
                <span className="text-xs text-slate-400">
                  Recuperación total · Preparar menú de lunes.
                </span>
              )}
            </div>
          </div>

          {/* Right Vertical Half: Tema que toca ese día (Edupol BOE 2026) */}
          <div className="p-4 sm:p-5 flex flex-col justify-between gap-3.5 bg-[#0d1421]/60">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-sky-400 uppercase tracking-wide inline-flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  Tema que toca · {selectedDay.short}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-300">
                  Bloque {selectedTopic.bloque} · {selectedTopicBlock.short}
                </span>
              </div>

              <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white leading-snug">
                Tema {selectedTopic.num} · {selectedTopic.titulo}
              </h2>

              <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                {selectedTopic.norm}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenStudy}
                className="min-h-[40px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                Estudiar / Test
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <label htmlFor="daily-topic-select" className="sr-only">
                Cambiar tema del día
              </label>
              <select
                id="daily-topic-select"
                value={selectedTopic.num}
                onChange={(e) => handleSelectDailyTopic(Number(e.target.value))}
                aria-label={`Cambiar tema de ${selectedDay.label}`}
                className="min-h-[40px] max-w-[140px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs font-semibold text-slate-200 outline-none focus:border-sky-400 cursor-pointer"
              >
                {TEMARIO.map((t) => (
                  <option key={t.num} value={t.num}>
                    T{t.num} · {t.titulo.slice(0, 26)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Compact Right Side: Live CNP Targets */}
        <section className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">Estado Plan CNP</h2>
            <span className="text-[11px] text-slate-400 truncate">
              {syncStatus === 'synced' ? 'Firebase en vivo' : 'Guardado local'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-2.5">
              <div className="text-[11px] text-slate-400">Objetivo 1.000 m</div>
              <div className="font-mono-num text-lg font-bold text-emerald-400 mt-0.5">
                &lt; {formatClock(profile.target1000mSec)}
              </div>
              <div className="text-[10px] text-slate-500">
                Ritmo: {recentStats.lastRunPace}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-2.5">
              <div className="text-[11px] text-slate-400">Dominadas</div>
              <div className="font-mono-num text-lg font-bold text-sky-400 mt-0.5">
                {profile.currentPullupsMax} → {profile.targetPullups}
              </div>
              <div className="text-[10px] text-slate-500">Estrictas CNP</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-2.5">
              <div className="text-[11px] text-slate-400">Últimos 14 días</div>
              <div className="font-mono-num text-lg font-bold text-white mt-0.5">
                {recentStats.km} km
              </div>
              <div className="text-[10px] text-slate-500">
                {recentStats.sessions} sesiones
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-2.5">
              <div className="text-[11px] text-slate-400">Entrenamiento hoy</div>
              <div className="font-mono-num text-lg font-bold text-white mt-0.5">
                {todayBurn > 0 ? `+${todayBurn}` : '0'} kcal
              </div>
              <div className="text-[10px] text-slate-500">Puente nutrición</div>
            </div>
          </div>
        </section>
      </div>

      {/* Unified Plan CNP Live Hub: Nutrición Hoy (when enabled) + Estudio Edupol 2026 */}
      <div className={`grid grid-cols-1 ${nutritionDisabled ? '' : 'md:grid-cols-2'} gap-5`}>
        {!nutritionDisabled && (
          <section
            data-testid="hoy-nutrition-card"
            className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-emerald-400">
                  <Utensils className="w-4 h-4" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-white">Nutrición hoy · Plan Déficit</h2>
                </div>
                <p className="text-xs text-slate-400">
                  {todayNutrition.completedCount}/{todayNutrition.totalSlots} comidas registradas
                  {todayBurn > 0 ? ` · Entrenamiento hoy −${todayBurn} kcal` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenNutrition}
                className="min-h-[36px] px-3 rounded-xl bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950 text-xs font-bold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
              >
                Abrir <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Calorías</div>
                <div className="font-mono-num text-lg font-bold text-emerald-400 mt-0.5">
                  {todayNutrition.eatenKcal} <span className="text-xs font-normal text-slate-400">/ {todayNutrition.kcalTarget}</span>
                </div>
              </div>
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Proteína</div>
                <div className="font-mono-num text-lg font-bold text-sky-400 mt-0.5">
                  {todayNutrition.eatenProt} g <span className="text-xs font-normal text-slate-400">/ {todayNutrition.protTarget} g</span>
                </div>
              </div>
            </div>
          </section>
        )}

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sky-400">
                <BookOpen className="w-4 h-4" aria-hidden="true" />
                <h2 className="text-sm font-bold text-white">Estudio · Edupol BOE 2026</h2>
              </div>
              <p className="text-xs text-slate-400">
                45 temas oficiales · {studySummary.totalQuestions} preguntas en banco
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenStudy}
              className="min-h-[36px] px-3 rounded-xl bg-sky-400/15 border border-sky-400/40 text-sky-300 hover:bg-sky-400 hover:text-slate-950 text-xs font-bold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
            >
              Hacer test <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
              <div className="text-[11px] text-slate-400">Nota media</div>
              <div className="font-mono-num text-lg font-bold text-white mt-0.5">
                {studySummary.testsCount > 0 ? studySummary.avgScore.toFixed(2) : '—'}{' '}
                <span className="text-xs font-normal text-slate-400">/ 10</span>
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
              <div className="text-[11px] text-slate-400">Fallos a repasar</div>
              <div className="font-mono-num text-lg font-bold text-rose-400 mt-0.5">
                {studySummary.wrongCount}{' '}
                <span className="text-xs font-normal text-slate-400">({studySummary.testsCount} tests)</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
