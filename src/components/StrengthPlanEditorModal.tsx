import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { CircuitExerciseItem, StrengthStep, StrengthWorkoutPlan } from '../types/training';
import {
  buildAutoMetrics,
  deriveStrengthHighlights,
  EXERCISE_SVG_OPTIONS,
  formatShortRest,
  makeCustomStepId,
  PHASE_OPTIONS,
  removeStepSafe,
  reorderSteps,
  STRENGTH_EXERCISE_PRESETS,
} from '../utils/planUtils';

interface StrengthPlanEditorModalProps {
  plan: StrengthWorkoutPlan;
  onSave: (nextPlan: StrengthWorkoutPlan) => Promise<void>;
  onResetDefault: () => Promise<void>;
  onClose: () => void;
}

export const StrengthPlanEditorModal: React.FC<StrengthPlanEditorModalProps> = ({
  plan,
  onSave,
  onResetDefault,
  onClose,
}) => {
  const [name, setName] = useState(plan.name);
  const [duration, setDuration] = useState(plan.duration);
  const [subtitle, setSubtitle] = useState(plan.subtitle);
  const [steps, setSteps] = useState<StrengthStep[]>(() =>
    plan.steps.map((s) => ({
      ...s,
      metrics: s.metrics.map(([a, b]) => [a, b] as [string, string]),
      items: s.items ? s.items.map((it) => ({ ...it })) : undefined,
    }))
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showPresets, setShowPresets] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateStep = (idx: number, updater: (prev: StrengthStep) => StrengthStep) => {
    setSteps((prev) =>
      prev.map((st, i) => {
        if (i !== idx) return st;
        const next = updater(st);
        return {
          ...next,
          metrics: buildAutoMetrics(next),
        };
      })
    );
  };

  const handleAddBlankStep = () => {
    if (steps.length >= 25) {
      setError('El máximo permitido por sesión es de 25 ejercicios.');
      return;
    }
    const newStep: StrengthStep = {
      id: makeCustomStepId(plan.id),
      phase: 'Fase 2 · Fuerza Principal',
      phaseTone: 'sky',
      type: 'sets',
      title: 'Nuevo ejercicio',
      subtitle: 'Describe brevemente el objetivo del ejercicio.',
      svg: 'pullup',
      sets: 3,
      targetReps: 10,
      defaultWeight: 12,
      rest: 90,
      useWeight: true,
      isPullup: false,
      metrics: [
        ['3 × 10', 'Series×Reps'],
        ["1'30\"", 'Descanso'],
        ['12 kg', 'Base'],
      ],
      cue: 'Ejecución controlada y postura lumbar neutra.',
    };
    setSteps((prev) => [...prev, newStep]);
    setExpandedId(newStep.id);
    setShowPresets(false);
    setError(null);
  };

  const handleAddPreset = (presetIndex: number) => {
    if (steps.length >= 25) {
      setError('El máximo permitido por sesión es de 25 ejercicios.');
      return;
    }
    const preset = STRENGTH_EXERCISE_PRESETS[presetIndex];
    if (!preset) return;
    const newStep: StrengthStep = {
      ...preset.step,
      id: makeCustomStepId(plan.id),
      metrics: preset.step.metrics.map(([a, b]) => [a, b] as [string, string]),
    };
    // Insert right before Phase 4 cool-down if present, otherwise at end
    setSteps((prev) => {
      const coolDownIdx = prev.findIndex((s) => s.phase.includes('Fase 4'));
      if (coolDownIdx >= 0) {
        const next = [...prev];
        next.splice(coolDownIdx, 0, newStep);
        return next;
      }
      return [...prev, newStep];
    });
    setExpandedId(newStep.id);
    setShowPresets(false);
    setError(null);
  };

  const handleMove = (idx: number, dir: -1 | 1) => {
    setSteps((prev) => reorderSteps(prev, idx, idx + dir));
  };

  const handleDelete = (idx: number) => {
    if (steps.length <= 1) {
      setError('La sesión debe tener al menos un ejercicio.');
      return;
    }
    const targetId = steps[idx]?.id;
    setSteps((prev) => removeStepSafe(prev, idx));
    if (expandedId === targetId) setExpandedId(null);
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Escribe un nombre para la sesión.');
      return;
    }
    if (steps.length === 0) {
      setError('Añade al menos un ejercicio.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const nextPlan: StrengthWorkoutPlan = {
        ...plan,
        name: cleanName,
        duration: duration.trim() || plan.duration,
        subtitle: subtitle.trim(),
        highlights: deriveStrengthHighlights(steps),
        steps: steps.map((st) => ({
          ...st,
          title: st.title.trim() || 'Ejercicio',
          metrics: buildAutoMetrics(st),
        })),
      };
      await onSave(nextPlan);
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

  const stepSummaryLine = (st: StrengthStep) => {
    if (st.type === 'sets') {
      const w = st.useWeight && st.defaultWeight ? ` · ${st.defaultWeight} kg` : '';
      return `${st.sets || 3}×${st.targetReps || 8}${w} · Rec ${formatShortRest(st.rest ?? 90)}`;
    }
    if (st.type === 'timed') return `${st.duration || 30}s continuos`;
    if (st.type === 'timed_sides') return `${st.duration || 30}s por lado`;
    if (st.type === 'circuit') return `${st.rounds || 3} vueltas · Rec ${formatShortRest(st.rest ?? 90)}`;
    return 'Activación / Movilidad';
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Editar rutina de ${plan.shortName}`}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#223047] flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="text-xs font-semibold text-sky-400">
              Editor semanal · {plan.shortName}
            </p>
            <h2 className="font-display text-2xl font-bold text-white">
              Personalizar ejercicios
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de rutina"
            className="w-10 h-10 rounded-xl bg-[#172234] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Session Meta */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="ed-plan-name" className="text-xs font-medium text-slate-300 block mb-1">
                Nombre de la sesión
              </label>
              <input
                id="ed-plan-name"
                type="text"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label htmlFor="ed-plan-dur" className="text-xs font-medium text-slate-300 block mb-1">
                Duración estimada
              </label>
              <input
                id="ed-plan-dur"
                type="text"
                maxLength={40}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="ed-plan-sub" className="text-xs font-medium text-slate-300 block mb-1">
                Enfoque de la semana
              </label>
              <input
                id="ed-plan-sub"
                type="text"
                maxLength={240}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
          </div>

          {/* Add Exercise Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#223047]">
            <h3 className="text-sm font-bold text-white">
              Ejercicios de la sesión ({steps.length}/25)
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPresets((v) => !v)}
                className="min-h-[38px] px-3 rounded-lg bg-[#172234] border border-[#223047] text-xs font-semibold text-sky-300 hover:text-white cursor-pointer"
              >
                {showPresets ? 'Ocultar catálogo CNP' : '+ Añadir desde catálogo CNP'}
              </button>
              <button
                type="button"
                onClick={handleAddBlankStep}
                className="min-h-[38px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Nuevo ejercicio
              </button>
            </div>
          </div>

          {/* Quick Presets Drawer */}
          {showPresets && (
            <div className="rounded-xl bg-[#090e17] border border-sky-400/40 p-3.5 space-y-2.5">
              <p className="text-xs text-slate-400">
                Pulsa para insertar antes de la descarga lumbar (luego puedes editar pesos, series o reordenar):
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {STRENGTH_EXERCISE_PRESETS.map((preset, i) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleAddPreset(i)}
                    className="min-h-[44px] px-3 py-2 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400 text-left transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-white">{preset.label}</div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {preset.step.type === 'sets'
                        ? `${preset.step.sets}×${preset.step.targetReps} · ${formatShortRest(preset.step.rest || 90)}`
                        : `${preset.step.duration || 30}s / lado`}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Ordered Exercise List */}
          <div className="space-y-2">
            {steps.map((st, idx) => {
              const isOpen = expandedId === st.id;
              return (
                <div
                  key={st.id}
                  className={`rounded-xl border transition-colors ${
                    isOpen ? 'bg-[#0c1422] border-sky-400/60' : 'bg-[#090e17] border-[#223047]'
                  }`}
                >
                  {/* Collapsed Row */}
                  <div className="p-3 flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-md bg-[#172234] text-slate-400 font-mono-num text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>

                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : st.id)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="text-[11px] text-slate-400 truncate">{st.phase}</div>
                      <div className="text-sm font-semibold text-white truncate">{st.title}</div>
                      <div className="text-[11px] font-mono-num text-sky-400/90">
                        {stepSummaryLine(st)}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMove(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Subir ${st.title}`}
                        className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMove(idx, 1)}
                        disabled={idx === steps.length - 1}
                        aria-label={`Bajar ${st.title}`}
                        className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : st.id)}
                        aria-label={`Editar ${st.title}`}
                        className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] flex items-center justify-center text-sky-400 hover:text-white cursor-pointer"
                      >
                        {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(idx)}
                        disabled={steps.length <= 1}
                        aria-label={`Eliminar ${st.title}`}
                        className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] flex items-center justify-center text-slate-400 hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Inline Editor */}
                  {isOpen && (
                    <div className="px-3.5 pb-4 pt-2 border-t border-[#223047] space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="sm:col-span-2">
                          <label className="text-xs font-medium text-slate-300 block mb-1">
                            Nombre del ejercicio
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={st.title}
                            onChange={(e) =>
                              updateStep(idx, (p) => ({ ...p, title: e.target.value }))
                            }
                            className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-sm text-white outline-none focus:border-sky-400"
                          />
                        </div>

                        <div>
                          <label className="text-xs font-medium text-slate-300 block mb-1">
                            Fase de la sesión
                          </label>
                          <select
                            value={st.phase}
                            onChange={(e) => {
                              const found = PHASE_OPTIONS.find((o) => o.label === e.target.value);
                              updateStep(idx, (p) => ({
                                ...p,
                                phase: e.target.value,
                                phaseTone: found?.tone || 'sky',
                              }));
                            }}
                            className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                          >
                            {PHASE_OPTIONS.map((opt) => (
                              <option key={opt.label} value={opt.label}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-xs font-medium text-slate-300 block mb-1">
                            Tipo de registro
                          </label>
                          <select
                            value={st.type}
                            onChange={(e) => {
                              const nextType = e.target.value as StrengthStep['type'];
                              updateStep(idx, (p) => ({
                                ...p,
                                type: nextType,
                                sets: nextType === 'sets' ? p.sets || 3 : p.sets,
                                targetReps: nextType === 'sets' ? p.targetReps || 8 : p.targetReps,
                                rest: nextType === 'sets' || nextType === 'circuit' ? p.rest ?? 90 : p.rest,
                                duration:
                                  nextType === 'timed' || nextType === 'timed_sides'
                                    ? p.duration || 30
                                    : p.duration,
                                rounds: nextType === 'circuit' ? p.rounds || 3 : p.rounds,
                                items:
                                  nextType === 'circuit' && (!p.items || p.items.length === 0)
                                    ? [
                                        { code: 'A', name: 'Ejercicio A', desc: '10 reps controladas' },
                                        { code: 'B', name: 'Ejercicio B', desc: '12 reps' },
                                      ]
                                    : p.items,
                              }));
                            }}
                            className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                          >
                            <option value="sets">Series y peso / reps</option>
                            <option value="timed">Temporizador continuo</option>
                            <option value="timed_sides">Temporizador por lados (Izq/Der)</option>
                            <option value="circuit">Circuito por vueltas</option>
                            <option value="drill">Activación / Drill libre</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-xs font-medium text-slate-300 block mb-1">
                            Ilustración
                          </label>
                          <select
                            value={st.svg}
                            onChange={(e) =>
                              updateStep(idx, (p) => ({ ...p, svg: e.target.value }))
                            }
                            className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                          >
                            {EXERCISE_SVG_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-xs font-medium text-slate-300 block mb-1">
                            Subtítulo corto
                          </label>
                          <input
                            type="text"
                            maxLength={200}
                            value={st.subtitle}
                            onChange={(e) =>
                              updateStep(idx, (p) => ({ ...p, subtitle: e.target.value }))
                            }
                            className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                          />
                        </div>
                      </div>

                      {/* Type-Specific Controls */}
                      {st.type === 'sets' && (
                        <div className="space-y-3 pt-1">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Series</label>
                              <input
                                type="number"
                                min={1}
                                max={15}
                                value={st.sets ?? 3}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    sets: Math.max(1, Math.min(15, parseInt(e.target.value, 10) || 1)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Reps objetivo</label>
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={st.targetReps ?? 8}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    targetReps: Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Peso base (kg)</label>
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={400}
                                value={st.defaultWeight ?? 0}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    defaultWeight: Math.max(0, parseFloat(e.target.value) || 0),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Descanso (seg)</label>
                              <input
                                type="number"
                                step={15}
                                min={15}
                                max={360}
                                value={st.rest ?? 90}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    rest: Math.max(15, Math.min(360, parseInt(e.target.value, 10) || 60)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(st.useWeight)}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({ ...p, useWeight: e.target.checked }))
                                }
                                className="rounded border-slate-600 accent-sky-400"
                              />
                              Mostrar columna de peso (kg)
                            </label>
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(st.isPullup)}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({ ...p, isPullup: e.target.checked }))
                                }
                                className="rounded border-slate-600 accent-emerald-400"
                              />
                              Sumar al total de Dominadas CNP
                            </label>
                          </div>
                        </div>
                      )}

                      {(st.type === 'timed' || st.type === 'timed_sides') && (
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="text-[11px] text-slate-400 block mb-1">
                              Duración {st.type === 'timed_sides' ? 'por lado ' : ''}(seg)
                            </label>
                            <input
                              type="number"
                              min={5}
                              max={300}
                              value={st.duration ?? 30}
                              onChange={(e) =>
                                updateStep(idx, (p) => ({
                                  ...p,
                                  duration: Math.max(5, Math.min(300, parseInt(e.target.value, 10) || 30)),
                                }))
                              }
                              className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] text-slate-400 block mb-1">Etiqueta reloj</label>
                            <input
                              type="text"
                              maxLength={60}
                              value={st.timerLabel || ''}
                              placeholder="Ej. Mantén y respira"
                              onChange={(e) =>
                                updateStep(idx, (p) => ({ ...p, timerLabel: e.target.value }))
                              }
                              className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                            />
                          </div>
                        </div>
                      )}

                      {st.type === 'circuit' && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-3 gap-2.5">
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Vueltas</label>
                              <input
                                type="number"
                                min={1}
                                max={10}
                                value={st.rounds ?? 3}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    rounds: Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 3)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Descanso (seg)</label>
                              <input
                                type="number"
                                step={15}
                                min={15}
                                max={300}
                                value={st.rest ?? 90}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    rest: Math.max(15, Math.min(300, parseInt(e.target.value, 10) || 90)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Plancha/Reloj (s)</label>
                              <input
                                type="number"
                                min={10}
                                max={180}
                                value={st.plankSec ?? 30}
                                onChange={(e) =>
                                  updateStep(idx, (p) => ({
                                    ...p,
                                    plankSec: Math.max(10, Math.min(180, parseInt(e.target.value, 10) || 30)),
                                  }))
                                }
                                className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                              />
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-medium text-slate-400">
                                Estaciones del circuito
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateStep(idx, (p) => {
                                    const list: CircuitExerciseItem[] = p.items ? [...p.items] : [];
                                    const code = String.fromCharCode(65 + list.length);
                                    return {
                                      ...p,
                                      items: [...list, { code, name: 'Nueva estación', desc: '10 reps' }],
                                    };
                                  })
                                }
                                className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
                              >
                                + Añadir estación
                              </button>
                            </div>
                            {(st.items || []).map((it, itemIdx) => (
                              <div key={itemIdx} className="grid grid-cols-12 gap-1.5 items-center">
                                <input
                                  type="text"
                                  value={it.code}
                                  maxLength={8}
                                  onChange={(e) =>
                                    updateStep(idx, (p) => ({
                                      ...p,
                                      items: (p.items || []).map((x, j) =>
                                        j === itemIdx ? { ...x, code: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="col-span-2 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs font-mono-num text-white"
                                />
                                <input
                                  type="text"
                                  value={it.name}
                                  maxLength={80}
                                  onChange={(e) =>
                                    updateStep(idx, (p) => ({
                                      ...p,
                                      items: (p.items || []).map((x, j) =>
                                        j === itemIdx ? { ...x, name: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="col-span-5 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white"
                                />
                                <input
                                  type="text"
                                  value={it.desc}
                                  maxLength={140}
                                  onChange={(e) =>
                                    updateStep(idx, (p) => ({
                                      ...p,
                                      items: (p.items || []).map((x, j) =>
                                        j === itemIdx ? { ...x, desc: e.target.value } : x
                                      ),
                                    }))
                                  }
                                  className="col-span-4 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-slate-300"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateStep(idx, (p) => ({
                                      ...p,
                                      items: (p.items || []).filter((_, j) => j !== itemIdx),
                                    }))
                                  }
                                  aria-label="Eliminar estación"
                                  className="col-span-1 h-8 flex items-center justify-center text-slate-500 hover:text-rose-400 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Cue + Safety */}
                      <div className="grid grid-cols-1 gap-2.5">
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">
                            Ejecución clave
                          </label>
                          <textarea
                            rows={2}
                            maxLength={320}
                            value={st.cue}
                            onChange={(e) =>
                              updateStep(idx, (p) => ({ ...p, cue: e.target.value }))
                            }
                            className="w-full rounded-lg bg-[#111927] border border-[#223047] px-2.5 py-2 text-xs text-white outline-none focus:border-sky-400 resize-none"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">
                            Aviso preventivo hombro/lumbar (opcional)
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            value={st.safety || ''}
                            placeholder="Ej. Mantener codos a 45° para proteger infraespinoso derecho"
                            onChange={(e) =>
                              updateStep(idx, (p) => ({ ...p, safety: e.target.value }))
                            }
                            className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-amber-200 outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-300 font-medium">
              {error}
            </p>
          )}
        </div>

        {/* Sticky Footer */}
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
            {confirmReset ? 'Confirmar restaurar base CNP' : 'Restaurar rutina base'}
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
              className="min-h-[42px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Guardando...' : 'Guardar rutina'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
