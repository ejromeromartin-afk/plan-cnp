import React, { useMemo, useState } from 'react';
import { CalendarDays, Check, Copy, Trash2, X } from 'lucide-react';
import type { Modality, WorkoutLog } from '../types/training';
import {
  buildWorkoutSummaryText,
  formatPace,
  getTodayISO,
} from '../utils/trainingMath';
import {
  formatWeekdayShortDateES,
  isValidIsoCalendarDate,
  shiftIsoCalendarDate,
} from '../utils/workoutDateUtils';

interface TrainingHistoryCardProps {
  logs: WorkoutLog[];
  onChangeLogDate: (id: string, newDateIso: string) => Promise<WorkoutLog | null>;
  onDeleteLog: (id: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const TrainingHistoryCard: React.FC<TrainingHistoryCardProps> = ({
  logs,
  onChangeLogDate,
  onDeleteLog,
  onToast,
}) => {
  const [filter, setFilter] = useState<'all' | Modality>('all');
  const [editingDateId, setEditingDateId] = useState<string | null>(null);
  const [draftDate, setDraftDate] = useState<string>('');
  const [savingDate, setSavingDate] = useState(false);

  const todayIso = getTodayISO();
  const yesterdayIso = shiftIsoCalendarDate(todayIso, -1);
  const twoDaysAgoIso = shiftIsoCalendarDate(todayIso, -2);

  const filteredLogs = useMemo(() => {
    if (filter === 'all') return logs;
    return logs.filter((l) => l.modality === filter);
  }, [logs, filter]);

  const openDateEditor = (log: WorkoutLog) => {
    if (editingDateId === log.id) {
      setEditingDateId(null);
      return;
    }
    setEditingDateId(log.id);
    setDraftDate(log.date);
  };

  const commitDateChange = async (log: WorkoutLog, targetIso: string) => {
    const cleanTarget = targetIso.trim();
    if (!isValidIsoCalendarDate(cleanTarget)) {
      onToast('Selecciona una fecha válida.');
      return;
    }
    if (cleanTarget === log.date) {
      setEditingDateId(null);
      return;
    }
    setSavingDate(true);
    try {
      const updated = await onChangeLogDate(log.id, cleanTarget);
      if (updated) {
        onToast(`Entrenamiento movido al ${formatWeekdayShortDateES(updated.date)}`);
      }
      setEditingDateId(null);
    } finally {
      setSavingDate(false);
    }
  };

  return (
    <section
      aria-label="Histórico de Entrenamientos"
      data-testid="training-history-card"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4 mb-12 lg:mb-0"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-white">
            Histórico de Entrenamientos ({filteredLogs.length})
          </h2>
          <p className="text-xs text-slate-400">
            Todas tus sesiones de carrera, fuerza y recuperación sincronizadas. Puedes cambiar el día de cualquier sesión.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]">
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'run', label: 'Carrera' },
              { id: 'strength', label: 'Fuerza' },
              { id: 'recovery', label: 'Piscina' },
            ] as Array<{ id: 'all' | Modality; label: string }>
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                filter === btn.id
                  ? 'bg-[#1a273d] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      <div className="divide-y divide-[#223047]">
        {filteredLogs.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">
            No hay entrenamientos registrados en esta categoría todavía.
          </p>
        ) : (
          filteredLogs.map((log) => {
            const isEditingDate = editingDateId === log.id;
            return (
              <article
                key={log.id}
                data-testid={`workout-history-row-${log.id}`}
                className="py-4 flex flex-col gap-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                      <button
                        type="button"
                        onClick={() => openDateEditor(log)}
                        aria-expanded={isEditingDate}
                        aria-label={`Cambiar fecha de ${log.title} (${formatWeekdayShortDateES(log.date)})`}
                        className="font-mono-num font-semibold text-slate-200 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <CalendarDays className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        <span>{formatWeekdayShortDateES(log.date)}</span>
                      </button>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          log.modality === 'run'
                            ? 'text-emerald-400'
                            : log.modality === 'strength'
                            ? 'text-sky-400'
                            : 'text-slate-300'
                        }`}
                      >
                        {log.modality === 'run'
                          ? 'Carrera'
                          : log.modality === 'strength'
                          ? 'Fuerza'
                          : 'Recuperación'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{log.location}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">~{log.estimatedKcalBurn} kcal</span>
                    </div>

                    <h3 className="text-base font-bold text-white">{log.title}</h3>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-num text-slate-300">
                      {log.modality === 'run' && (
                        <>
                          <span className="text-emerald-400 font-semibold">
                            {log.distanceKm.toFixed(2)} km
                          </span>
                          <span>{log.durationMin} min</span>
                          {log.avgPaceSecPerKm > 0 && <span>{formatPace(log.avgPaceSecPerKm)}</span>}
                          {log.cadenceSpm > 0 && <span>{log.cadenceSpm} ppm</span>}
                          {log.avgHr > 0 && <span>{log.avgHr} lpm</span>}
                        </>
                      )}
                      {log.modality === 'strength' && (
                        <>
                          <span className="text-sky-400 font-semibold">
                            {log.pullupsTotal} dominadas
                          </span>
                          <span>{log.totalSets} series</span>
                          <span>{log.durationMin} min</span>
                        </>
                      )}
                      {log.modality === 'recovery' && <span>{log.durationMin} min</span>}
                      <span className="text-slate-400">RPE {log.effortRpe}/10</span>
                      <span
                        className={`font-sans text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                          log.shoulderStatus === 'pain'
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                            : log.shoulderStatus === 'caution'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        }`}
                      >
                        Hombro:{' '}
                        {log.shoulderStatus === 'pain'
                          ? 'Dolor'
                          : log.shoulderStatus === 'caution'
                          ? 'Molestia'
                          : 'OK'}
                      </span>
                      <span
                        className={`font-sans text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                          log.lumbarStatus === 'pain'
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                            : log.lumbarStatus === 'caution'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        }`}
                      >
                        Lumbar:{' '}
                        {log.lumbarStatus === 'pain'
                          ? 'Dolor'
                          : log.lumbarStatus === 'caution'
                          ? 'Molestia'
                          : 'OK'}
                      </span>
                    </div>

                    {log.splits.length > 0 && (
                      <p className="text-xs font-mono-num text-slate-400">
                        Parciales: {log.splits.join(' – ')}
                      </p>
                    )}

                    {log.notes && (
                      <p className="text-xs text-slate-400 leading-relaxed">{log.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openDateEditor(log)}
                      aria-expanded={isEditingDate}
                      aria-label={`Cambiar día de ${log.title}`}
                      className={`min-h-[40px] px-3 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        isEditingDate
                          ? 'bg-sky-500/15 border-sky-400/60 text-sky-200'
                          : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white hover:border-sky-500/40'
                      }`}
                    >
                      <CalendarDays className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Cambiar día</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const txt = buildWorkoutSummaryText(log);
                        if (navigator.clipboard?.writeText) {
                          void navigator.clipboard.writeText(txt).then(() => onToast('Resumen copiado'));
                        }
                      }}
                      aria-label={`Copiar resumen de ${log.title}`}
                      className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onDeleteLog(log.id);
                        onToast('Registro eliminado');
                      }}
                      aria-label={`Eliminar ${log.title}`}
                      className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {isEditingDate && (
                  <div
                    data-testid={`workout-date-editor-${log.id}`}
                    className="rounded-xl bg-[#090e17] border border-sky-500/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Mover al día:
                      </span>
                      <button
                        type="button"
                        disabled={savingDate}
                        onClick={() => void commitDateChange(log, yesterdayIso)}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          draftDate === yesterdayIso
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#111927] border-[#223047] text-slate-200 hover:border-sky-400/50'
                        }`}
                      >
                        Ayer
                      </button>
                      <button
                        type="button"
                        disabled={savingDate}
                        onClick={() => void commitDateChange(log, twoDaysAgoIso)}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          draftDate === twoDaysAgoIso
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#111927] border-[#223047] text-slate-200 hover:border-sky-400/50'
                        }`}
                      >
                        Anteayer
                      </button>
                      <button
                        type="button"
                        disabled={savingDate}
                        onClick={() => void commitDateChange(log, todayIso)}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                          draftDate === todayIso
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#111927] border-[#223047] text-slate-200 hover:border-sky-400/50'
                        }`}
                      >
                        Hoy
                      </button>
                      <input
                        type="date"
                        value={draftDate}
                        onChange={(e) => setDraftDate(e.target.value)}
                        aria-label={`Nueva fecha para ${log.title}`}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-mono-num text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={savingDate || !isValidIsoCalendarDate(draftDate)}
                        onClick={() => void commitDateChange(log, draftDate)}
                        className="min-h-[36px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Guardar fecha</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingDate}
                        onClick={() => setEditingDateId(null)}
                        aria-label="Cancelar cambio de fecha"
                        className="min-h-[36px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Cancelar</span>
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
};

