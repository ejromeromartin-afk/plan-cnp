import React, { useEffect, useState } from 'react';
import { Clock, Infinity as InfinityIcon, Play, SlidersHorizontal, X } from 'lucide-react';
import {
  computeOfficialMinutesForCount,
  loadTodayTestPreferences,
  resolveEffectiveQuestionCount,
  saveTodayTestPreferences,
  type TodayTestCountPreset,
} from '../utils/todayTestConfig';

interface TodayTestConfigModalProps {
  topicTitle: string;
  availableCount: number;
  onStart: (params: { count: number; timed: boolean; minutes: number }) => void;
  onClose: () => void;
}

const QUICK_PRESETS: Array<{ id: Exclude<TodayTestCountPreset, 'custom'>; label: string; numeric?: number }> = [
  { id: '10', label: '10', numeric: 10 },
  { id: '20', label: '20', numeric: 20 },
  { id: '30', label: '30', numeric: 30 },
  { id: '50', label: '50', numeric: 50 },
  { id: 'all', label: 'Todas' },
];

export const TodayTestConfigModal: React.FC<TodayTestConfigModalProps> = ({
  topicTitle,
  availableCount,
  onStart,
  onClose,
}) => {
  const initialPrefs = loadTodayTestPreferences();
  const initialPresetExceeds =
    initialPrefs.countPreset !== 'all' &&
    initialPrefs.countPreset !== 'custom' &&
    Number(initialPrefs.countPreset) > availableCount;
  const [countPreset, setCountPreset] = useState<TodayTestCountPreset>(
    initialPresetExceeds && availableCount > 0 ? 'all' : initialPrefs.countPreset
  );
  const [customCountStr, setCustomCountStr] = useState<string>(String(initialPrefs.customCount));
  const [timed, setTimed] = useState<boolean>(initialPrefs.timed);

  const parsedCustom = Math.max(1, Math.round(Number(customCountStr) || 1));
  const effectiveCount = resolveEffectiveQuestionCount(countPreset, parsedCustom, availableCount);
  const autoMinutes = computeOfficialMinutesForCount(Math.max(1, effectiveCount));

  const [minutesInput, setMinutesInput] = useState<string>(() =>
    String(initialPrefs.customMinutes ?? autoMinutes)
  );
  const [minutesEditedManually, setMinutesEditedManually] = useState<boolean>(
    initialPrefs.customMinutes !== null
  );

  // Auto-update minutes at 30s/question whenever count changes unless manually edited
  useEffect(() => {
    if (!minutesEditedManually) {
      setMinutesInput(String(autoMinutes));
    }
  }, [autoMinutes, minutesEditedManually]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSelectPreset = (preset: Exclude<TodayTestCountPreset, 'custom'>) => {
    setCountPreset(preset);
    setMinutesEditedManually(false);
    const nextEff = resolveEffectiveQuestionCount(preset, parsedCustom, availableCount);
    setMinutesInput(String(computeOfficialMinutesForCount(Math.max(1, nextEff))));
  };

  const handleStart = () => {
    if (availableCount <= 0 || effectiveCount <= 0) return;
    const parsedMins = Math.max(1, Math.min(300, Math.round(Number(minutesInput) || autoMinutes)));
    saveTodayTestPreferences({
      countPreset,
      customCount: parsedCustom,
      timed,
      customMinutes: minutesEditedManually ? parsedMins : null,
    });
    onStart({
      count: effectiveCount,
      timed,
      minutes: parsedMins,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="today-test-config-title"
      className="fixed inset-0 z-[85] bg-slate-950/90 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0b1220]">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-400">
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Configurar test de hoy</span>
            </div>
            <h2
              id="today-test-config-title"
              className="font-display text-lg font-bold text-white leading-snug break-words"
            >
              {topicTitle}
            </h2>
            <p className="text-xs text-slate-400">
              Disponibles en tu banco:{' '}
              <strong className="font-mono-num text-white">{availableCount}</strong>{' '}
              {availableCount === 1 ? 'pregunta' : 'preguntas'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configurador de test"
            className="w-9 h-9 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-5">
          {availableCount === 0 ? (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-4 text-xs text-rose-200 leading-relaxed">
              No hay preguntas en tu banco para el tema seleccionado hoy. Importa preguntas desde el Banco o cambia el tema asignado.
            </div>
          ) : (
            <>
              {/* 1. Question Count Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Número de preguntas
                  </span>
                  <span className="text-xs font-mono-num font-bold text-sky-400">
                    Se cargarán {effectiveCount}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  {QUICK_PRESETS.map((p) => {
                    const exceeds = typeof p.numeric === 'number' && p.numeric > availableCount;
                    const isActive = countPreset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={exceeds}
                        onClick={() => handleSelectPreset(p.id)}
                        className={`min-h-[40px] rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          isActive
                            ? 'bg-sky-400 border-sky-300 text-slate-950'
                            : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-sky-400/60'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="today-test-custom-count"
                    className="text-xs text-slate-400 shrink-0"
                  >
                    Cantidad exacta:
                  </label>
                  <input
                    id="today-test-custom-count"
                    type="number"
                    min={1}
                    max={availableCount}
                    value={countPreset === 'custom' ? customCountStr : String(effectiveCount)}
                    onChange={(e) => {
                      setCountPreset('custom');
                      setCustomCountStr(e.target.value);
                      setMinutesEditedManually(false);
                    }}
                    className="w-24 min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-mono-num font-bold text-white outline-none focus:border-sky-400"
                  />
                  <span className="text-[11px] text-slate-500">máx. {availableCount}</span>
                </div>
              </div>

              {/* 2. Timer Mode Selector */}
              <div className="space-y-2.5">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-300">
                  Modo de tiempo
                </span>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={!timed}
                    onClick={() => setTimed(false)}
                    className={`min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      !timed
                        ? 'bg-emerald-400/15 border-emerald-400 text-white'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <InfinityIcon className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      Sin tiempo
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Estudio tranquilo, sin límite
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={timed}
                    onClick={() => {
                      setTimed(true);
                      if (!minutesEditedManually) {
                        setMinutesInput(String(autoMinutes));
                      }
                    }}
                    className={`min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      timed
                        ? 'bg-sky-400/15 border-sky-400 text-white'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <Clock className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                      Con tiempo
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Ritmo oficial (30s/preg.)
                    </div>
                  </button>
                </div>

                {timed && (
                  <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <label
                        htmlFor="today-test-minutes"
                        className="block text-xs font-semibold text-white"
                      >
                        Minutos de cuenta atrás
                      </label>
                      <span className="text-[11px] text-slate-400">
                        Oficial para {effectiveCount} preg.: {autoMinutes} min
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="today-test-minutes"
                        type="number"
                        min={1}
                        max={300}
                        value={minutesInput}
                        onChange={(e) => {
                          setMinutesEditedManually(true);
                          setMinutesInput(e.target.value);
                        }}
                        className="w-20 min-h-[38px] rounded-xl bg-[#111927] border border-[#223047] px-3 text-xs font-mono-num font-bold text-sky-300 outline-none focus:border-sky-400 text-center"
                      />
                      <span className="text-xs text-slate-400 font-semibold">min</span>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Footer CTA */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#223047]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={availableCount === 0}
              onClick={handleStart}
              data-testid="start-today-test-confirm-btn"
              className="min-h-[42px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" /> Empezar test
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
