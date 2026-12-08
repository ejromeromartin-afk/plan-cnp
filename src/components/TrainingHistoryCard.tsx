import React, { useMemo, useState } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import type { Modality, WorkoutLog } from '../types/training';
import {
  buildWorkoutSummaryText,
  formatPace,
  formatShortDateES,
} from '../utils/trainingMath';

interface TrainingHistoryCardProps {
  logs: WorkoutLog[];
  onDeleteLog: (id: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const TrainingHistoryCard: React.FC<TrainingHistoryCardProps> = ({
  logs,
  onDeleteLog,
  onToast,
}) => {
  const [filter, setFilter] = useState<'all' | Modality>('all');

  const filteredLogs = useMemo(() => {
    if (filter === 'all') return logs;
    return logs.filter((l) => l.modality === filter);
  }, [logs, filter]);

  return (
    <section
      aria-label="Histórico de Entrenamientos"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4 mb-12 lg:mb-0"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-white">
            Histórico de Entrenamientos ({filteredLogs.length})
          </h2>
          <p className="text-xs text-slate-400">
            Todas tus sesiones de carrera, fuerza y recuperación sincronizadas.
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
          filteredLogs.map((log) => (
            <article
              key={log.id}
              className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                  <span className="font-mono-num font-semibold text-slate-200">
                    {formatShortDateES(log.date)}
                  </span>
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
                  onClick={() => {
                    const txt = buildWorkoutSummaryText(log);
                    if (navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(txt).then(() => onToast('Resumen copiado'));
                    }
                  }}
                  aria-label={`Copiar resumen de ${log.title}`}
                  className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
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
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
};
