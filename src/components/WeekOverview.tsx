import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Dumbbell,
  Footprints,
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
  WorkoutLog,
} from '../types/training';
import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import { getDefaultTopicNumberForDay } from '../utils/scheduleUtils';
import {
  estimateWorkoutKcal,
  formatClock,
  formatPace,
  getDayKeyFromDate,
  getTodayISO,
} from '../utils/trainingMath';
import { DailyScheduleSection } from './DailyScheduleSection';

const DAILY_TOPICS_KEY = 'plan_cnp_daily_topics_v1';

function loadSavedDailyTopics(): Partial<Record<DayKey, number>> {
  try {
    const raw = window.localStorage.getItem(DAILY_TOPICS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<DayKey, number>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 45) {
        out[k as DayKey] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

interface WeekOverviewProps {
  profile: AthleteProfile;
  logs: WorkoutLog[];
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  syncStatus: 'local' | 'syncing' | 'synced' | 'error';
  todayNutrition: {
    eatenKcal: number;
    kcalTarget: number;
    eatenProt: number;
    protTarget: number;
    completedCount: number;
    totalSlots: number;
  };
  studySummary: {
    totalQuestions: number;
    testsCount: number;
    avgScore: number;
    cutoff: number;
    wrongCount: number;
  };
  onOpenStrength: (day: StrengthDayId) => void;
  onOpenRun: (day: RunDayId) => void;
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
  onReorderScheduleBlocks: (dayKey: DayKey, fromIndex: number, toIndex: number) => void;
  onResetScheduleDay: (dayKey: DayKey) => void;
  onApplyAiWeeklySchedule: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onLogRecovery: (payload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onToast: (msg: string) => void;
}

export const WeekOverview: React.FC<WeekOverviewProps> = ({
  profile,
  logs,
  strengthPlans,
  runPlans,
  syncStatus,
  todayNutrition,
  studySummary,
  onOpenStrength,
  onOpenRun,
  onOpenNutrition,
  onOpenStudy,
  weeklySchedule,
  onSetScheduleBlockStatus,
  onAddScheduleBlock,
  onUpdateScheduleBlock,
  onDeleteScheduleBlock,
  onReorderScheduleBlocks,
  onResetScheduleDay,
  onApplyAiWeeklySchedule,
  onLogRecovery,
  onToast,
}) => {
  const todayIso = getTodayISO();
  const todayKey: DayKey = getDayKeyFromDate(todayIso);
  const [selectedDayKey, setSelectedDayKey] = useState<DayKey>(todayKey);
  const [savingRecovery, setSavingRecovery] = useState(false);
  const [customTopics, setCustomTopics] = useState<Partial<Record<DayKey, number>>>(() =>
    loadSavedDailyTopics()
  );

  const selectedTopicNum =
    customTopics[selectedDayKey] ?? getDefaultTopicNumberForDay(selectedDayKey, todayIso);
  const selectedTopic = TEMARIO.find((t) => t.num === selectedTopicNum) || TEMARIO[0];
  const selectedTopicBlock = BLOQUE_INFO[selectedTopic.bloque];

  const handleSelectDailyTopic = (topicNum: number) => {
    setCustomTopics((prev) => {
      const next = { ...prev, [selectedDayKey]: topicNum };
      try {
        window.localStorage.setItem(DAILY_TOPICS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
    onToast(`Tema ${topicNum} asignado a ${selectedDay.label}`);
  };

  const liveSchedule = useMemo<WeeklyDaySchedule[]>(() => {
    return WEEKLY_SCHEDULE.map((d) => {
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
  }, [strengthPlans, runPlans]);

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
    setSavingRecovery(true);
    try {
      await onLogRecovery({
        date: todayIso,
        dayKey: 'sabado',
        modality: 'recovery',
        title: 'Piscina, Sauna y Contrastes',
        location: 'Activa Club Nou Mestalla',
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
        notes: 'Piscina, sauna y contrastes de agua fría en Nou Mestalla.',
        source: 'manual',
      });
      onToast('Recuperación registrada y sincronizada');
    } finally {
      setSavingRecovery(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 7-Day Interactive Strip */}
      <div
        role="tablist"
        aria-label="Plan semanal de entrenamiento"
        className="grid grid-cols-7 gap-1.5 sm:gap-2"
      >
        {WEEKLY_SCHEDULE.map((d) => {
          const isSelected = d.dayKey === selectedDayKey;
          const isToday = d.dayKey === todayKey;
          const hasLog = logs.some((l) => l.dayKey === d.dayKey && l.date === todayIso);

          return (
            <button
              key={d.dayKey}
              role="tab"
              type="button"
              aria-selected={isSelected}
              onClick={() => setSelectedDayKey(d.dayKey)}
              className={`min-h-[58px] rounded-xl border px-1 py-2 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                isSelected
                  ? d.modality === 'run'
                    ? 'bg-emerald-400/15 border-emerald-400 text-white'
                    : d.modality === 'strength'
                    ? 'bg-sky-400/15 border-sky-400 text-white'
                    : 'bg-[#1a273d] border-slate-500 text-white'
                  : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="text-xs font-bold">{d.short}</span>
              <span className="text-[10px] text-slate-400">
                {d.modality === 'run'
                  ? 'Correr'
                  : d.modality === 'strength'
                  ? 'Fuerza'
                  : d.modality === 'recovery'
                  ? 'Piscina'
                  : 'Libre'}
              </span>
              {isToday && !hasLog && (
                <span className="text-[9px] font-semibold text-sky-400 leading-none">HOY</span>
              )}
              {hasLog && <Check className="w-3 h-3 text-emerald-400" />}
            </button>
          );
        })}
      </div>

      {/* Compact Split Hero: Left Half = Entreno del día | Right Half = Tema que toca hoy + Compact Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#223047] overflow-hidden">
          {/* Left Vertical Half: Workout Session */}
          <div className="p-4 sm:p-5 flex flex-col justify-between gap-3.5">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wide">
                Entreno · {selectedDay.label}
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
              <div className="text-[11px] text-slate-400">Entreno hoy</div>
              <div className="font-mono-num text-lg font-bold text-white mt-0.5">
                {todayBurn > 0 ? `+${todayBurn}` : '0'} kcal
              </div>
              <div className="text-[10px] text-slate-500">Puente nutrición</div>
            </div>
          </div>
        </section>
      </div>

      {/* Automatic Editable Daily Schedule + Gemini Weekly Planner */}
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
        onApplyAiWeek={onApplyAiWeeklySchedule}
        onToast={onToast}
      />

      {/* Unified Plan CNP Live Hub: Nutrición Hoy + Estudio Edupol 2026 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-400">
                <Utensils className="w-4 h-4" aria-hidden="true" />
                <h2 className="text-sm font-bold text-white">Nutrición hoy · Plan Déficit</h2>
              </div>
              <p className="text-xs text-slate-400">
                {todayNutrition.completedCount}/{todayNutrition.totalSlots} comidas registradas
                {todayBurn > 0 ? ` · Entreno hoy −${todayBurn} kcal` : ''}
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
              <div className="text-[11px] text-slate-400">Nota media / Corte</div>
              <div className="font-mono-num text-lg font-bold text-white mt-0.5">
                {studySummary.testsCount > 0 ? studySummary.avgScore.toFixed(2) : '—'}{' '}
                <span className="text-xs font-normal text-amber-300">/ {studySummary.cutoff.toFixed(2)}</span>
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

      {/* Quick Direct Access Row (Fuerza A/B + Carrera L/X/V) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sky-400">
            <Dumbbell className="w-4 h-4" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Fuerza · Activa Club Nou Mestalla</h2>
          </div>
          <div className="divide-y divide-[#223047]">
            <button
              type="button"
              onClick={() => onOpenStrength('martes')}
              className="w-full min-h-[56px] py-3 flex items-center justify-between gap-3 text-left hover:text-sky-300 transition-colors cursor-pointer"
            >
              <div>
                <div className="text-sm font-semibold text-white">
                  Martes · {strengthPlans.martes.name}
                </div>
                <div className="text-xs text-slate-400">
                  {strengthPlans.martes.highlights.join(' · ')}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onOpenStrength('jueves')}
              className="w-full min-h-[56px] py-3 flex items-center justify-between gap-3 text-left hover:text-sky-300 transition-colors cursor-pointer"
            >
              <div>
                <div className="text-sm font-semibold text-white">
                  Jueves · {strengthPlans.jueves.name}
                </div>
                <div className="text-xs text-slate-400">
                  {strengthPlans.jueves.highlights.join(' · ')}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </section>

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <div className="flex items-center gap-2 text-emerald-400">
            <Footprints className="w-4 h-4" aria-hidden="true" />
            <h2 className="text-sm font-bold text-white">Carrera · Antiguo Cauce del Río Turia</h2>
          </div>
          <div className="divide-y divide-[#223047]">
            {(['lunes', 'miercoles', 'viernes'] as RunDayId[]).map((id) => {
              const p = runPlans[id];
              const dayPrefix = id === 'lunes' ? 'Lunes' : id === 'miercoles' ? 'Miércoles' : 'Viernes';
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onOpenRun(id)}
                  className="w-full min-h-[52px] py-2.5 flex items-center justify-between gap-3 text-left hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">
                      {dayPrefix} · {p.title}
                    </div>
                    <div className="text-xs text-slate-400">
                      {p.targetDistanceKm} km · {p.targetPaceLabel}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
