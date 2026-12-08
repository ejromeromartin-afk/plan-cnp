import React, { useState } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import type {
  DayKey,
  WeeklyTrainingDayPlan,
  WeeklyTrainingExercise,
  WeeklyTrainingType,
} from '../types/training';
import { DAY_FULL_LABELS } from '../utils/weeklyTrainingPlan';

interface WeeklyTrainingDayEditorModalProps {
  dayKey: DayKey;
  initialDay: WeeklyTrainingDayPlan;
  onSave: (dayKey: DayKey, nextDay: WeeklyTrainingDayPlan) => Promise<void>;
  onClose: () => void;
}

const TRAINING_TYPES: Array<{ value: WeeklyTrainingType; label: string }> = [
  { value: 'Carrera', label: 'Carrera' },
  { value: 'Fuerza', label: 'Fuerza' },
  { value: 'Recuperacion', label: 'Recuperación' },
  { value: 'Descanso', label: 'Descanso' },
];

export const WeeklyTrainingDayEditorModal: React.FC<WeeklyTrainingDayEditorModalProps> = ({
  dayKey,
  initialDay,
  onSave,
  onClose,
}) => {
  const [tituloCorto, setTituloCorto] = useState(initialDay.tituloCorto);
  const [tipo, setTipo] = useState<WeeklyTrainingType>(initialDay.tipo);
  const [horario, setHorario] = useState(initialDay.horario);
  const [ubicacion, setUbicacion] = useState(initialDay.ubicacion);
  const [subtituloRitmo, setSubtituloRitmo] = useState(initialDay.subtituloRitmo);
  const [descripcion, setDescripcion] = useState(initialDay.descripcion);
  const [ejercicios, setEjercicios] = useState<WeeklyTrainingExercise[]>(
    initialDay.ejercicios.map((e) => ({ ...e }))
  );
  const [saving, setSaving] = useState(false);

  const handleUpdateExercise = (
    idx: number,
    field: keyof WeeklyTrainingExercise,
    value: string
  ) => {
    setEjercicios((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleAddExercise = () => {
    setEjercicios((prev) => [
      ...prev,
      {
        bloque: prev[prev.length - 1]?.bloque || 'Fuerza',
        ejercicio: '',
        seriesReps: '3×10',
        descanso: '90"',
        claveTecnica: '',
      },
    ]);
  };

  const handleRemoveExercise = (idx: number) => {
    setEjercicios((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const cleanExercises = ejercicios
        .map((row) => ({
          bloque: row.bloque.trim() || 'Principal',
          ejercicio: row.ejercicio.trim(),
          seriesReps: row.seriesReps.trim(),
          descanso: row.descanso.trim(),
          claveTecnica: row.claveTecnica.trim(),
        }))
        .filter((row) => row.ejercicio.length > 0);

      await onSave(dayKey, {
        tituloCorto: tituloCorto.trim() || DAY_FULL_LABELS[dayKey],
        tipo,
        horario: horario.trim(),
        ubicacion: ubicacion.trim(),
        subtituloRitmo: subtituloRitmo.trim(),
        descripcion: descripcion.trim(),
        ejercicios: cleanExercises,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Editar entrenamiento de ${DAY_FULL_LABELS[dayKey]}`}
      data-testid="weekly-training-day-editor-modal"
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#223047] bg-[#090e17] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-white truncate">
                Editar sesión · {DAY_FULL_LABELS[dayKey]}
              </h2>
              <p className="text-[11px] text-slate-400">
                Los cambios se guardan al instante en este dispositivo y en Firestore.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de entrenamiento"
            className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Título corto (selector del día)
              </span>
              <input
                type="text"
                data-testid="edit-day-titulo-input"
                value={tituloCorto}
                onChange={(e) => setTituloCorto(e.target.value)}
                maxLength={80}
                required
                placeholder="Ej. Series 6×200m, Fuerza A, Rodaje 5 km"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Tipo de sesión
              </span>
              <select
                data-testid="edit-day-tipo-select"
                value={tipo}
                onChange={(e) => setTipo(e.target.value as WeeklyTrainingType)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400"
              >
                {TRAINING_TYPES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Horario
              </span>
              <input
                type="text"
                data-testid="edit-day-horario-input"
                value={horario}
                onChange={(e) => setHorario(e.target.value)}
                maxLength={40}
                placeholder="Ej. 16:00-17:00"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Ubicación
              </span>
              <input
                type="text"
                data-testid="edit-day-ubicacion-input"
                value={ubicacion}
                onChange={(e) => setUbicacion(e.target.value)}
                maxLength={80}
                placeholder="Ej. Turia, Pistas, Gym, Casa"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Ritmo / Foco resumen
            </span>
            <input
              type="text"
              data-testid="edit-day-subtitulo-input"
              value={subtituloRitmo}
              onChange={(e) => setSubtituloRitmo(e.target.value)}
              maxLength={140}
              placeholder="Ej. 5'50&quot;-6'00&quot;/km · 30 min · o 50&quot;-54&quot; · Rec. 2'00&quot;"
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400"
            />
          </label>

          <label className="space-y-1 block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Descripción completa (calentamiento, bloque principal, vuelta a la calma)
            </span>
            <textarea
              data-testid="edit-day-descripcion-input"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              rows={4}
              maxLength={2600}
              placeholder="Calentamiento, bloque principal, ritmos, recuperaciones y descarga..."
              className="w-full p-3 rounded-xl bg-[#090e17] border border-[#223047] text-sm text-white focus:outline-none focus:border-sky-400 leading-relaxed"
            />
          </label>

          {(tipo === 'Fuerza' || ejercicios.length > 0) && (
            <div className="space-y-2.5 pt-2 border-t border-[#223047]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-sky-300">
                    Tabla de ejercicios ({ejercicios.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Calentamiento, activación, fuerza principal, circuito y descarga.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddExercise}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-500/15 border border-sky-400/40 text-sky-300 hover:bg-sky-500/25 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Añadir ejercicio
                </button>
              </div>

              {ejercicios.length === 0 ? (
                <p className="text-xs text-slate-400 bg-[#090e17] border border-[#223047] rounded-xl p-3">
                  Sin ejercicios en tabla todavía. Pulsa «Añadir ejercicio» para agregar filas.
                </p>
              ) : (
                <div className="space-y-2">
                  {ejercicios.map((ex, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl bg-[#090e17] border border-[#223047] p-3 space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          value={ex.bloque}
                          onChange={(e) => handleUpdateExercise(idx, 'bloque', e.target.value)}
                          placeholder="Bloque"
                          aria-label={`Bloque ejercicio ${idx + 1}`}
                          className="sm:col-span-3 px-2.5 py-2 rounded-lg bg-[#111927] border border-[#223047] text-xs text-sky-300 font-semibold focus:outline-none focus:border-sky-400"
                        />
                        <input
                          type="text"
                          value={ex.ejercicio}
                          onChange={(e) => handleUpdateExercise(idx, 'ejercicio', e.target.value)}
                          placeholder="Nombre del ejercicio"
                          aria-label={`Nombre ejercicio ${idx + 1}`}
                          className="sm:col-span-4 px-2.5 py-2 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white font-semibold focus:outline-none focus:border-sky-400"
                        />
                        <input
                          type="text"
                          value={ex.seriesReps}
                          onChange={(e) => handleUpdateExercise(idx, 'seriesReps', e.target.value)}
                          placeholder="Series×Reps"
                          aria-label={`Series y reps ejercicio ${idx + 1}`}
                          className="sm:col-span-2 px-2.5 py-2 rounded-lg bg-[#111927] border border-[#223047] text-xs text-emerald-300 font-mono-num focus:outline-none focus:border-sky-400"
                        />
                        <input
                          type="text"
                          value={ex.descanso}
                          onChange={(e) => handleUpdateExercise(idx, 'descanso', e.target.value)}
                          placeholder="Descanso"
                          aria-label={`Descanso ejercicio ${idx + 1}`}
                          className="sm:col-span-2 px-2.5 py-2 rounded-lg bg-[#111927] border border-[#223047] text-xs text-amber-300 font-mono-num focus:outline-none focus:border-sky-400"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveExercise(idx)}
                          aria-label={`Eliminar ejercicio ${idx + 1}`}
                          className="sm:col-span-1 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={ex.claveTecnica}
                        onChange={(e) => handleUpdateExercise(idx, 'claveTecnica', e.target.value)}
                        placeholder="Clave técnica / nota articular..."
                        aria-label={`Clave técnica ejercicio ${idx + 1}`}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-xs text-slate-300 focus:outline-none focus:border-sky-400"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#223047] bg-[#090e17] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            data-testid="edit-day-save-btn"
            className="min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </div>
  );
};
