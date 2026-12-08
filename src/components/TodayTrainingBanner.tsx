import React, { useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  Coffee,
  Dumbbell,
  Footprints,
  MapPin,
  Play,
  RotateCcw,
  Waves,
} from 'lucide-react';
import type { DayKey, RunDayId, StrengthDayId } from '../types/training';
import type { TodayTrainingRecommendation, TrainingSubTab } from '../utils/todayTraining';

interface TodayTrainingBannerProps {
  todayTraining: TodayTrainingRecommendation;
  selectedTrainingDay?: DayKey;
  activeSubTab?: TrainingSubTab;
  selectedStrengthDay?: StrengthDayId;
  selectedRunDay?: RunDayId;
  onJumpToTodayWorkout: () => void;
  onStartTodayWorkout?: () => void;
  onLogRecovery?: () => Promise<void>;
}

export const TodayTrainingBanner: React.FC<TodayTrainingBannerProps> = ({
  todayTraining,
  selectedTrainingDay,
  activeSubTab,
  selectedStrengthDay,
  selectedRunDay,
  onJumpToTodayWorkout,
  onStartTodayWorkout,
  onLogRecovery,
}) => {
  const [savingRecovery, setSavingRecovery] = useState(false);

  const isViewingTodayWorkout = selectedTrainingDay
    ? selectedTrainingDay === todayTraining.dayKey
    : (todayTraining.modality === 'run' &&
        activeSubTab === 'carrera' &&
        selectedRunDay === todayTraining.recommendedRunDay) ||
      (todayTraining.modality === 'strength' &&
        activeSubTab === 'fuerza' &&
        selectedStrengthDay === todayTraining.recommendedStrengthDay);

  const isGuidedTodayModality =
    todayTraining.modality === 'run' || todayTraining.modality === 'strength';

  const showJumpButton = !isViewingTodayWorkout;

  const accentBorder =
    todayTraining.modality === 'run'
      ? 'border-emerald-400/45 bg-emerald-500/[0.07]'
      : todayTraining.modality === 'strength'
      ? 'border-sky-400/45 bg-sky-500/[0.07]'
      : todayTraining.modality === 'recovery'
      ? 'border-teal-400/45 bg-teal-500/[0.07]'
      : 'border-[#2b3c57] bg-[#111927]';

  const accentText =
    todayTraining.modality === 'run'
      ? 'text-emerald-400'
      : todayTraining.modality === 'strength'
      ? 'text-sky-400'
      : todayTraining.modality === 'recovery'
      ? 'text-teal-300'
      : 'text-slate-300';

  const ModalityIcon =
    todayTraining.modality === 'run'
      ? Footprints
      : todayTraining.modality === 'strength'
      ? Dumbbell
      : todayTraining.modality === 'recovery'
      ? Waves
      : Coffee;

  const handleRecoveryClick = async () => {
    if (!onLogRecovery || savingRecovery) return;
    setSavingRecovery(true);
    try {
      await onLogRecovery();
    } finally {
      setSavingRecovery(false);
    }
  };

  return (
    <section
      aria-label="Entrenamiento que toca hoy"
      data-testid="today-training-banner"
      className={`rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${accentBorder}`}
    >
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 font-bold uppercase tracking-wider ${accentText}`}>
            <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Hoy · {todayTraining.formattedDate}
          </span>
          {todayTraining.scheduledTimeWindow && (
            <span className="inline-flex items-center gap-1 font-mono-num text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-[#090e17]/80 border border-[#223047] text-slate-200">
              <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
              {todayTraining.scheduledTimeWindow}
            </span>
          )}
          {todayTraining.completedToday ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg bg-emerald-400/20 border border-emerald-400/40 text-emerald-300">
              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
              Registrado hoy
            </span>
          ) : (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-[#090e17]/70 border border-[#223047] text-slate-300">
              {todayTraining.modalityLabel}
            </span>
          )}
        </div>

        <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2 flex-wrap">
          <ModalityIcon className={`w-5 h-5 shrink-0 ${accentText}`} aria-hidden="true" />
          <span>
            {todayTraining.headlinePrefix}: {todayTraining.title}
          </span>
        </h1>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
          <span className="inline-flex items-center gap-1 text-slate-400">
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {todayTraining.location}
          </span>
          <span className={`font-mono-num font-semibold ${accentText}`}>
            {todayTraining.targetLine}
          </span>
        </div>

        {todayTraining.nextWorkoutHint && (
          <p className="text-xs text-slate-400 pt-0.5" data-testid="today-training-next-hint">
            {todayTraining.nextWorkoutHint}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {isGuidedTodayModality && onStartTodayWorkout && (
          <button
            type="button"
            data-testid="start-today-workout-btn"
            onClick={onStartTodayWorkout}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-bold text-slate-950 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              todayTraining.modality === 'run'
                ? 'bg-emerald-400 hover:bg-emerald-300'
                : 'bg-sky-400 hover:bg-sky-300'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Iniciar entrenamiento de hoy
          </button>
        )}

        {showJumpButton && (
          <button
            type="button"
            onClick={onJumpToTodayWorkout}
            className="min-h-[44px] px-4 rounded-xl text-xs font-semibold bg-[#090e17]/80 border border-[#223047] text-slate-200 hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Volver al día de hoy
          </button>
        )}

        {todayTraining.modality === 'recovery' && onLogRecovery && (
          <button
            type="button"
            onClick={() => void handleRecoveryClick()}
            disabled={savingRecovery}
            className="min-h-[44px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Waves className="w-3.5 h-3.5" />
            {savingRecovery ? 'Registrando...' : `Registrar ${todayTraining.title}`}
          </button>
        )}
      </div>
    </section>
  );
};
