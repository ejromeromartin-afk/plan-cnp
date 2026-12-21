import React from 'react';
import { CalendarClock, CheckCircle2, ArrowRight, X } from 'lucide-react';

interface MondayScheduleReminderModalProps {
  open: boolean;
  onGoToSchedule: () => void;
  onMarkAlreadyUpdated: () => void;
  onRemindLater: () => void;
}

export const MondayScheduleReminderModal: React.FC<MondayScheduleReminderModalProps> = ({
  open,
  onGoToSchedule,
  onMarkAlreadyUpdated,
  onRemindLater,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="monday-schedule-reminder-title"
      data-testid="monday-schedule-reminder-modal"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111927] border border-amber-400/50 p-5 sm:p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-400/15 border border-amber-400/45 text-amber-300 flex items-center justify-center shrink-0">
              <CalendarClock className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Recordatorio de lunes · Plan CNP
              </div>
              <h2
                id="monday-schedule-reminder-title"
                className="font-display text-lg font-bold text-white leading-snug mt-0.5"
              >
                Actualiza los horarios de esta semana
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onRemindLater}
            aria-label="Recordar más tarde"
            className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] text-slate-400 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 text-sm text-slate-200 leading-relaxed space-y-1.5">
          <p>
            Ayer domingo quedó pendiente actualizar tus horarios para esta semana.
          </p>
          <p className="text-xs text-slate-400">
            Revisa tus bloques de estudio, entrenamiento y comidas (o impórtalos desde tu PDF/IA) para tener toda la semana organizada. En cuanto guardes cualquier cambio, este aviso desaparecerá hasta el próximo domingo.
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onGoToSchedule}
            data-testid="monday-reminder-go-horarios"
            className="w-full min-h-[44px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            Actualizar horarios ahora
            <ArrowRight className="w-4 h-4" />
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onMarkAlreadyUpdated}
              data-testid="monday-reminder-mark-done"
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 hover:bg-emerald-500/25 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Ya están actualizados
            </button>

            <button
              type="button"
              onClick={onRemindLater}
              data-testid="monday-reminder-later"
              className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] hover:border-slate-500 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Más tarde
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
