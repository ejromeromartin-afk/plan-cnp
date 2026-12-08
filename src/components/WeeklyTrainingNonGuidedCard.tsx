import React, { useState } from 'react';
import { Clock, Coffee, Dumbbell, MapPin, Pencil, Waves } from 'lucide-react';
import type { DayKey, WeeklyTrainingDayPlan } from '../types/training';
import { DAY_FULL_LABELS } from '../utils/weeklyTrainingPlan';

interface WeeklyTrainingNonGuidedCardProps {
  dayKey: DayKey;
  dayPlan: WeeklyTrainingDayPlan;
  onEditDay: () => void;
  onLogRecovery?: () => Promise<void>;
}

export const WeeklyTrainingNonGuidedCard: React.FC<WeeklyTrainingNonGuidedCardProps> = ({
  dayKey,
  dayPlan,
  onEditDay,
  onLogRecovery,
}) => {
  const [saving, setSaving] = useState(false);
  const isRecovery = dayPlan.tipo === 'Recuperacion';
  const Icon = isRecovery ? Waves : Coffee;
  const paragraphs = dayPlan.descripcion
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const handleLog = async () => {
    if (!onLogRecovery || saving) return;
    setSaving(true);
    try {
      await onLogRecovery();
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      data-testid={`weekly-training-detail-${dayKey}`}
      className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${
        isRecovery
          ? 'bg-teal-500/[0.06] border-teal-400/35'
          : 'bg-[#111927] border-[#223047]'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`font-bold uppercase tracking-wider inline-flex items-center gap-1.5 ${
                isRecovery ? 'text-teal-300' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              {DAY_FULL_LABELS[dayKey]} · {isRecovery ? 'Recuperación activa' : 'Descanso'}
            </span>
            {dayPlan.horario && (
              <span className="inline-flex items-center gap-1 font-mono-num text-[11px] px-2 py-0.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200">
                <Clock className="w-3 h-3 text-slate-400" />
                {dayPlan.horario}
              </span>
            )}
            {dayPlan.ubicacion && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300">
                <MapPin className="w-3 h-3 text-slate-400" />
                {dayPlan.ubicacion}
              </span>
            )}
          </div>

          <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
            {dayPlan.tituloCorto}
          </h2>
          {dayPlan.subtituloRitmo && (
            <p className={`text-sm font-medium ${isRecovery ? 'text-teal-200' : 'text-slate-300'}`}>
              {dayPlan.subtituloRitmo}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isRecovery && onLogRecovery && (
            <button
              type="button"
              onClick={() => void handleLog()}
              disabled={saving}
              className="min-h-[40px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Waves className="w-3.5 h-3.5" />
              {saving ? 'Registrando...' : 'Registrar recuperación'}
            </button>
          )}
          <button
            type="button"
            data-testid="edit-weekly-day-btn"
            onClick={onEditDay}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-slate-200 hover:text-white hover:border-sky-400/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            Editar
          </button>
        </div>
      </div>

      {paragraphs.length > 0 && (
        <div className="rounded-xl bg-[#090e17]/80 border border-[#223047] p-4 space-y-2 text-sm text-slate-200 leading-relaxed">
          {paragraphs.map((line, idx) => (
            <p key={idx}>{line}</p>
          ))}
        </div>
      )}
    </section>
  );
};

interface WeeklyStrengthTableCardProps {
  dayKey: DayKey;
  dayPlan: WeeklyTrainingDayPlan;
  onEditDay: () => void;
}

export const WeeklyStrengthTableCard: React.FC<WeeklyStrengthTableCardProps> = ({
  dayKey,
  dayPlan,
  onEditDay,
}) => {
  if (dayPlan.ejercicios.length === 0) return null;

  return (
    <section
      data-testid={`weekly-strength-table-${dayKey}`}
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Dumbbell className="w-4 h-4 text-sky-400" />
          <h3 className="font-display text-sm sm:text-base font-bold text-white">
            Tabla completa de ejercicios · {DAY_FULL_LABELS[dayKey]} ({dayPlan.ejercicios.length})
          </h3>
          {dayPlan.horario && (
            <span className="font-mono-num text-[11px] px-2 py-0.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300">
              {dayPlan.horario}
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="edit-weekly-strength-table-btn"
          onClick={onEditDay}
          className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 hover:text-white hover:border-sky-400/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Pencil className="w-3.5 h-3.5" />
          Editar
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#223047]">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-[#090e17] text-slate-400 uppercase tracking-wider text-[10px]">
              <th className="py-2.5 px-3 font-semibold">Bloque</th>
              <th className="py-2.5 px-3 font-semibold">Ejercicio</th>
              <th className="py-2.5 px-3 font-semibold">Series / Reps</th>
              <th className="py-2.5 px-3 font-semibold">Descanso</th>
              <th className="py-2.5 px-3 font-semibold">Clave técnica</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1b273b] bg-[#0c1320]">
            {dayPlan.ejercicios.map((row, idx) => (
              <tr key={`${row.bloque}_${row.ejercicio}_${idx}`} className="hover:bg-[#111927]/80">
                <td className="py-2.5 px-3 font-semibold text-sky-300 whitespace-nowrap">
                  {row.bloque}
                </td>
                <td className="py-2.5 px-3 font-semibold text-white">
                  {row.ejercicio}
                </td>
                <td className="py-2.5 px-3 font-mono-num text-emerald-300 whitespace-nowrap">
                  {row.seriesReps || '—'}
                </td>
                <td className="py-2.5 px-3 font-mono-num text-amber-300 whitespace-nowrap">
                  {row.descanso || '—'}
                </td>
                <td className="py-2.5 px-3 text-slate-300 leading-snug min-w-[200px]">
                  {row.claveTecnica || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
