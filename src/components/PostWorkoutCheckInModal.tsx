import React, { useState } from 'react';
import { Activity, CheckCircle2, HeartPulse, ShieldAlert, X } from 'lucide-react';
import type { BodyStatus } from '../types/training';

export interface PostWorkoutCheckInResult {
  shoulderStatus: BodyStatus;
  lumbarStatus: BodyStatus;
  effortRpe: number;
  notes: string;
}

interface PostWorkoutCheckInModalProps {
  open: boolean;
  workoutTitle: string;
  subtitle?: string;
  initialShoulder?: BodyStatus;
  initialLumbar?: BodyStatus;
  initialRpe?: number;
  initialNotes?: string;
  saving?: boolean;
  onConfirm: (result: PostWorkoutCheckInResult) => void;
  onCancel: () => void;
}

const STATUS_OPTIONS: Array<{
  id: BodyStatus;
  label: string;
  desc: string;
  activeClass: string;
}> = [
  {
    id: 'ok',
    label: 'OK · Sin molestias',
    desc: 'Sensaciones limpias',
    activeClass: 'bg-emerald-500/20 border-emerald-400 text-emerald-200',
  },
  {
    id: 'caution',
    label: 'Molestia leve',
    desc: 'Vigilar carga',
    activeClass: 'bg-amber-500/20 border-amber-400 text-amber-200',
  },
  {
    id: 'pain',
    label: 'Dolor',
    desc: 'Avisar a Raúl',
    activeClass: 'bg-rose-500/20 border-rose-400 text-rose-200',
  },
];

export const PostWorkoutCheckInModal: React.FC<PostWorkoutCheckInModalProps> = ({
  open,
  workoutTitle,
  subtitle,
  initialShoulder = 'ok',
  initialLumbar = 'ok',
  initialRpe = 7,
  initialNotes = '',
  saving = false,
  onConfirm,
  onCancel,
}) => {
  const [shoulderStatus, setShoulderStatus] = useState<BodyStatus>(initialShoulder);
  const [lumbarStatus, setLumbarStatus] = useState<BodyStatus>(initialLumbar);
  const [effortRpe, setEffortRpe] = useState<number>(initialRpe);
  const [notes, setNotes] = useState<string>(initialNotes);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chequeo final de hombro y zona lumbar"
      data-testid="post-workout-checkin-modal"
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-5"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111927] border border-sky-400/45 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#223047] bg-[#090e17] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-400">
              <HeartPulse className="w-3.5 h-3.5" />
              Chequeo post-entreno para Raúl
            </div>
            <h2 className="font-display text-xl font-bold text-white truncate mt-0.5">
              {workoutTitle}
            </h2>
            {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cerrar chequeo"
            className="min-w-[36px] min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75dvh] overflow-y-auto">
          {/* Shoulder check */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center justify-between">
              <span>1. ¿Cómo notas el hombro?</span>
              {shoulderStatus !== 'ok' && (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                  <ShieldAlert className="w-3.5 h-3.5" /> Se avisará a Raúl
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={`sh-${opt.id}`}
                  type="button"
                  onClick={() => setShoulderStatus(opt.id)}
                  data-testid={`checkin-shoulder-${opt.id}`}
                  className={`min-h-[54px] p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    shoulderStatus === opt.id
                      ? opt.activeClass
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="text-xs font-bold leading-tight">{opt.label}</div>
                  <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Lumbar check */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center justify-between">
              <span>2. ¿Cómo notas la zona lumbar?</span>
              {lumbarStatus !== 'ok' && (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                  <ShieldAlert className="w-3.5 h-3.5" /> Se avisará a Raúl
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={`lu-${opt.id}`}
                  type="button"
                  onClick={() => setLumbarStatus(opt.id)}
                  data-testid={`checkin-lumbar-${opt.id}`}
                  className={`min-h-[54px] p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    lumbarStatus === opt.id
                      ? opt.activeClass
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="text-xs font-bold leading-tight">{opt.label}</div>
                  <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* RPE */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-200 inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-sky-400" />
                3. Esfuerzo percibido (RPE)
              </span>
              <span className="font-mono-num font-bold text-sky-300">{effortRpe} / 10</span>
            </div>
            <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setEffortRpe(v)}
                  className={`min-h-[36px] rounded-lg font-mono-num text-xs font-bold border transition-colors cursor-pointer ${
                    effortRpe === v
                      ? 'bg-sky-400 border-sky-400 text-slate-950'
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Optional note */}
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-300">
              Sensaciones o comentarios para Raúl (opcional)
            </span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Buenas sensaciones en las últimas series, ligera fatiga..."
              className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] focus:border-sky-400 px-3 text-xs text-white outline-none"
            />
          </label>
        </div>

        <div className="p-4 border-t border-[#223047] bg-[#090e17] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[46px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving}
            data-testid="checkin-confirm-btn"
            onClick={() =>
              onConfirm({
                shoulderStatus,
                lumbarStatus,
                effortRpe,
                notes: notes.trim(),
              })
            }
            className="flex-1 min-h-[46px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar y preparar envío a Raúl'}
          </button>
        </div>
      </div>
    </div>
  );
};
