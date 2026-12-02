import React, { useState } from 'react';
import { Check, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { RunWorkoutPlan } from '../types/training';
import { formatShortRest } from '../utils/planUtils';

interface RunPlanEditorModalProps {
  plan: RunWorkoutPlan;
  onSave: (nextPlan: RunWorkoutPlan) => Promise<void>;
  onResetDefault: () => Promise<void>;
  onClose: () => void;
}

export const RunPlanEditorModal: React.FC<RunPlanEditorModalProps> = ({
  plan,
  onSave,
  onResetDefault,
  onClose,
}) => {
  const [title, setTitle] = useState(plan.title);
  const [subtitle, setSubtitle] = useState(plan.subtitle);
  const [location, setLocation] = useState(plan.location);
  const [targetDistanceKm, setTargetDistanceKm] = useState(String(plan.targetDistanceKm));
  const [targetPaceLabel, setTargetPaceLabel] = useState(plan.targetPaceLabel);
  const [structure, setStructure] = useState<string[]>([...plan.structure]);
  const [cues, setCues] = useState<string[]>([...plan.cues]);

  const [isInterval, setIsInterval] = useState(Boolean(plan.isInterval));
  const [intervalReps, setIntervalReps] = useState(String(plan.intervalReps || 6));
  const [intervalDistanceM, setIntervalDistanceM] = useState(String(plan.intervalDistanceM || 400));
  const [intervalTargetSecMin, setIntervalTargetSecMin] = useState(
    String(plan.intervalTargetSecMin || 100)
  );
  const [intervalTargetSecMax, setIntervalTargetSecMax] = useState(
    String(plan.intervalTargetSecMax || 105)
  );
  const [intervalRestSec, setIntervalRestSec] = useState(String(plan.intervalRestSec || 90));

  const [confirmReset, setConfirmReset] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const dist = parseFloat(targetDistanceKm);
    if (!cleanTitle) {
      setError('Escribe un título para la sesión de carrera.');
      return;
    }
    if (!Number.isFinite(dist) || dist < 0.2 || dist > 50) {
      setError('Introduce una distancia objetivo válida entre 0.2 y 50 km.');
      return;
    }
    const cleanStructure = structure.map((s) => s.trim()).filter(Boolean);
    if (cleanStructure.length === 0) {
      setError('Añade al menos un bloque en la estructura de la sesión.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const repsNum = Math.max(1, Math.min(30, parseInt(intervalReps, 10) || 6));
      const distM = Math.max(50, Math.min(5000, parseInt(intervalDistanceM, 10) || 400));
      const minSec = Math.max(10, Math.min(3600, parseInt(intervalTargetSecMin, 10) || 100));
      const maxSec = Math.max(minSec, Math.min(3600, parseInt(intervalTargetSecMax, 10) || minSec + 5));
      const restSec = Math.max(15, Math.min(600, parseInt(intervalRestSec, 10) || 90));

      await onSave({
        ...plan,
        title: cleanTitle,
        subtitle: subtitle.trim(),
        location: location.trim() || plan.location,
        targetDistanceKm: dist,
        targetPaceLabel: targetPaceLabel.trim() || plan.targetPaceLabel,
        structure: cleanStructure,
        cues: cues.map((c) => c.trim()).filter(Boolean),
        isInterval,
        intervalReps: isInterval ? repsNum : 0,
        intervalDistanceM: isInterval ? distM : 0,
        intervalTargetSecMin: isInterval ? minSec : 0,
        intervalTargetSecMax: isInterval ? maxSec : 0,
        intervalRestSec: isInterval ? restSec : 0,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      await onResetDefault();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Editar sesión de carrera · ${plan.dayLabel}`}
        className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#223047] flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="text-xs font-semibold text-emerald-400">
              Editor semanal · {plan.dayLabel}
            </p>
            <h2 className="font-display text-2xl font-bold text-white">
              Personalizar sesión de carrera
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de carrera"
            className="w-10 h-10 rounded-xl bg-[#172234] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="ed-run-title" className="text-xs font-medium text-slate-300 block mb-1">
                Título de la sesión
              </label>
              <input
                id="ed-run-title"
                type="text"
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Series 8 × 400 m · Turia"
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label htmlFor="ed-run-dist" className="text-xs font-medium text-slate-300 block mb-1">
                Distancia objetivo (km)
              </label>
              <input
                id="ed-run-dist"
                type="number"
                step="0.1"
                min={0.2}
                max={50}
                value={targetDistanceKm}
                onChange={(e) => setTargetDistanceKm(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label htmlFor="ed-run-pace" className="text-xs font-medium text-slate-300 block mb-1">
                Ritmo objetivo
              </label>
              <input
                id="ed-run-pace"
                type="text"
                maxLength={60}
                value={targetPaceLabel}
                onChange={(e) => setTargetPaceLabel(e.target.value)}
                placeholder={`Ej. 5'30"–5'45"/km`}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ed-run-sub" className="text-xs font-medium text-slate-300 block mb-1">
                Objetivo / Descripción
              </label>
              <input
                id="ed-run-sub"
                type="text"
                maxLength={240}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ed-run-loc" className="text-xs font-medium text-slate-300 block mb-1">
                Lugar
              </label>
              <input
                id="ed-run-loc"
                type="text"
                maxLength={120}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          {/* Interval Stopwatch Config */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-white">
                  Configurar cronómetro de series
                </div>
                <div className="text-[11px] text-slate-400">
                  Actualiza repeticiones, distancia, objetivo y recuperación del reloj guiado.
                </div>
              </div>
              <input
                type="checkbox"
                checked={isInterval}
                onChange={(e) => setIsInterval(e.target.checked)}
                className="w-4 h-4 accent-emerald-400"
              />
            </label>

            {isInterval && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#223047]">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Repeticiones</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={intervalReps}
                    onChange={(e) => setIntervalReps(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Distancia (m)</label>
                  <input
                    type="number"
                    step={50}
                    min={50}
                    max={5000}
                    value={intervalDistanceM}
                    onChange={(e) => setIntervalDistanceM(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Recup. ({formatShortRest(parseInt(intervalRestSec, 10) || 90)})
                  </label>
                  <input
                    type="number"
                    step={15}
                    min={15}
                    max={600}
                    value={intervalRestSec}
                    onChange={(e) => setIntervalRestSec(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Obj. mín ({formatShortRest(parseInt(intervalTargetSecMin, 10) || 100)})
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={3600}
                    value={intervalTargetSecMin}
                    onChange={(e) => setIntervalTargetSecMin(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Obj. máx ({formatShortRest(parseInt(intervalTargetSecMax, 10) || 105)})
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={3600}
                    value={intervalTargetSecMax}
                    onChange={(e) => setIntervalTargetSecMax(e.target.value)}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Structure Steps */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Estructura de la sesión</span>
              <button
                type="button"
                onClick={() => setStructure((prev) => [...prev, 'Nuevo bloque'])}
                disabled={structure.length >= 10}
                className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Añadir bloque
              </button>
            </div>
            {structure.map((line, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="font-mono-num text-xs text-emerald-400 w-6">0{i + 1}.</span>
                <input
                  type="text"
                  maxLength={240}
                  value={line}
                  onChange={(e) =>
                    setStructure((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))
                  }
                  className="flex-1 min-h-[38px] rounded-lg bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
                />
                <button
                  type="button"
                  onClick={() => setStructure((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={structure.length <= 1}
                  aria-label="Quitar bloque"
                  className="w-8 h-8 rounded-lg bg-[#090e17] border border-[#223047] flex items-center justify-center text-slate-400 hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Cues */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Claves de ejecución</span>
              <button
                type="button"
                onClick={() => setCues((prev) => [...prev, ''])}
                disabled={cues.length >= 10}
                className="text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Añadir clave
              </button>
            </div>
            {cues.map((line, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={240}
                  value={line}
                  onChange={(e) =>
                    setCues((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))
                  }
                  placeholder="Ej. Mantener cadencia alta y postura relajada"
                  className="flex-1 min-h-[38px] rounded-lg bg-[#090e17] border border-[#223047] px-3 text-xs text-slate-200 outline-none focus:border-emerald-400"
                />
                <button
                  type="button"
                  onClick={() => setCues((prev) => prev.filter((_, idx) => idx !== i))}
                  aria-label="Quitar clave"
                  className="w-8 h-8 rounded-lg bg-[#090e17] border border-[#223047] flex items-center justify-center text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-300 font-medium">
              {error}
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#223047] bg-[#0e1522] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            disabled={saving}
            className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              confirmReset
                ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                : 'bg-[#172234] border-[#223047] text-slate-300 hover:text-white'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {confirmReset ? 'Confirmar restaurar base' : 'Restaurar plan base'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="min-h-[42px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar sesión'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
