import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Footprints,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import warmupImg from '../assets/images/workout_warmup_mobility_1796242748813.jpg';
import runTrackImg from '../assets/images/workout_running_track_1796242749170.jpg';
import cooldownImg from '../assets/images/workout_cooldown_stretch_1796242749497.jpg';
import type { RunWorkoutPlan } from '../types/training';
import { playBeep, unlockAudio, vibratePulse } from '../utils/audioAndWakeLock';
import {
  buildRunGuidedSteps,
  groupRunStepsByPhase,
  type GuidedPhaseKey,
} from '../utils/runGuidedSteps';
import { formatClock } from '../utils/trainingMath';
import {
  buildWarmupCountdownCue,
  speakCoachES,
  stopCoachSpeech,
} from '../utils/voiceCoach';
import { ExerciseSvg } from './ExerciseSvg';

interface RunGuidedPlayerProps {
  plan: RunWorkoutPlan;
  initialStepIdx?: number;
  soundEnabled: boolean;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  onExit: () => void;
  onOpenLiveRunTool: (mode: 'intervals' | 'gps' | 'apple_ai') => void;
  onToast: (msg: string) => void;
}

const PHASE_IMAGES: Record<GuidedPhaseKey, string> = {
  calentamiento: warmupImg,
  estiramiento: warmupImg,
  entrene: runTrackImg,
  enfriamiento: cooldownImg,
};

export const RunGuidedPlayer: React.FC<RunGuidedPlayerProps> = ({
  plan,
  initialStepIdx = 0,
  soundEnabled,
  voiceEnabled,
  onToggleVoice,
  onExit,
  onOpenLiveRunTool,
  onToast,
}) => {
  const steps = useMemo(() => buildRunGuidedSteps(plan), [plan]);
  const phaseGroups = useMemo(() => groupRunStepsByPhase(steps), [steps]);

  const [stepIdx, setStepIdx] = useState(
    Math.max(0, Math.min(initialStepIdx, steps.length - 1))
  );
  const [completed, setCompleted] = useState<Record<string, boolean>>({});
  const [sideLogs, setSideLogs] = useState<Record<string, { izq?: boolean; der?: boolean }>>({});
  const [activeSide, setActiveSide] = useState<'izq' | 'der'>('izq');
  const [mapOpen, setMapOpen] = useState(false);

  const step = steps[Math.min(stepIdx, steps.length - 1)];

  const [workTotal, setWorkTotal] = useState(step.duration || 30);
  const [workRemaining, setWorkRemaining] = useState(step.duration || 30);
  const [workRunning, setWorkRunning] = useState(false);

  const [repPacerRunning, setRepPacerRunning] = useState(false);
  const [repPacerCount, setRepPacerCount] = useState(0);
  const [repPacerTarget, setRepPacerTarget] = useState(step.targetReps || 10);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const voiceRef = useRef(voiceEnabled);
  voiceRef.current = voiceEnabled;

  useEffect(() => {
    setWorkRunning(false);
    setRepPacerRunning(false);
    setRepPacerCount(0);
    setActiveSide('izq');
    const dur = step.duration || 30;
    setWorkTotal(dur);
    setWorkRemaining(dur);
    setRepPacerTarget(step.targetReps || 10);
  }, [step.id, step.duration, step.targetReps]);

  useEffect(() => {
    return () => stopCoachSpeech();
  }, []);

  // Countdown timer for timed / timed_sides steps
  useEffect(() => {
    if (!workRunning) return;
    const id = window.setInterval(() => {
      setWorkRemaining((prev) => {
        const next = prev - 1;
        if (next <= 3 && next > 0) playBeep(soundRef.current, 740, 0.08);
        const secCue = buildWarmupCountdownCue(next);
        if (secCue && next > 0) {
          speakCoachES(secCue, voiceRef.current, { interrupt: next <= 5, rate: 1.08 });
        }
        if (next <= 0) {
          setWorkRunning(false);
          playBeep(soundRef.current, 1046, 0.26, 0.24);
          vibratePulse([120, 70, 120]);
          if (step.type === 'timed_sides') {
            setSideLogs((prevMap) => {
              const curr = prevMap[step.id] || {};
              const nextSides = { ...curr, [activeSide]: true };
              if (nextSides.izq && nextSides.der) {
                setCompleted((c) => ({ ...c, [step.id]: true }));
              }
              return { ...prevMap, [step.id]: nextSides };
            });
            if (activeSide === 'izq') {
              speakCoachES('Tiempo. Lado izquierdo listo, cambia al derecho.', voiceRef.current);
              onToast('Lado izquierdo listo · Cambia al derecho');
              setActiveSide('der');
              const dur = step.duration || 30;
              setWorkTotal(dur);
              return dur;
            }
            speakCoachES('Tiempo. Estiramiento completado en ambos lados.', voiceRef.current);
            onToast('Completado en ambos lados');
          } else {
            speakCoachES('Tiempo cumplido. Pasa al siguiente ejercicio.', voiceRef.current);
            setCompleted((c) => ({ ...c, [step.id]: true }));
            onToast('Tiempo cumplido');
          }
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [workRunning, step.id, step.type, step.duration, activeSide, onToast]);

  // Spoken Rep Counter for drills
  useEffect(() => {
    if (!repPacerRunning) return;
    const id = window.setInterval(() => {
      setRepPacerCount((prev) => {
        const next = prev + 1;
        if (next >= repPacerTarget) {
          setRepPacerRunning(false);
          setCompleted((c) => ({ ...c, [step.id]: true }));
          playBeep(soundRef.current, 1046, 0.22, 0.22);
          vibratePulse([100, 60, 100]);
          speakCoachES(`${next}. Ejercicio completado.`, voiceRef.current, { interrupt: true });
          return next;
        }
        playBeep(soundRef.current, 660, 0.06);
        speakCoachES(String(next), voiceRef.current, { interrupt: true, rate: 1.08 });
        return next;
      });
    }, 2000);
    return () => window.clearInterval(id);
  }, [repPacerRunning, repPacerTarget, step.id]);

  const stepPct = Math.round(((stepIdx + 1) / steps.length) * 100);
  const circ = 2 * Math.PI * 58;
  const ringOffset = circ * (1 - (workTotal > 0 ? workRemaining / workTotal : 0));
  const currentSides = sideLogs[step.id] || {};

  const handleGoStep = (idx: number) => {
    setWorkRunning(false);
    setRepPacerRunning(false);
    setStepIdx(Math.max(0, Math.min(idx, steps.length - 1)));
    setMapOpen(false);
  };

  const handleNext = () => {
    setCompleted((c) => ({ ...c, [step.id]: true }));
    if (stepIdx < steps.length - 1) {
      handleGoStep(stepIdx + 1);
    } else {
      onToast('Entrenamiento guiado completado · Recuerda registrar tu carrera');
      onExit();
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-10">
      {/* Top Controls */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onExit}
          className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" /> Volver a {plan.dayLabel}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleVoice}
            className={`min-h-[40px] px-3 rounded-xl border inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
              voiceEnabled
                ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                : 'bg-[#111927] border-[#223047] text-slate-400'
            }`}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>{voiceEnabled ? 'Voz ON' : 'Voz OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMapOpen(true)}
            className="min-h-[40px] px-3 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <MapIcon className="w-4 h-4 text-emerald-400" />
            <span>
              Mapa ({stepIdx + 1}/{steps.length})
            </span>
          </button>
        </div>
      </div>

      {/* 4-Phase Stepper Bar */}
      <nav
        aria-label="Fases del entrenamiento de carrera"
        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#111927] border border-[#223047]"
      >
        {phaseGroups.map((group) => {
          const isCurrent = step.phaseKey === group.key;
          const allGroupDone = group.items.every(({ step: s }) => Boolean(completed[s.id]));
          const firstIdx = group.items[0]?.index ?? 0;
          return (
            <button
              key={group.key}
              type="button"
              onClick={() => handleGoStep(firstIdx)}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold transition-colors truncate cursor-pointer ${
                isCurrent
                  ? group.tone === 'amber'
                    ? 'bg-amber-400 text-slate-950'
                    : group.tone === 'emerald'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-sky-400 text-slate-950'
                  : allGroupDone
                  ? 'bg-emerald-500/12 text-emerald-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {allGroupDone && !isCurrent ? '✓ ' : ''}
              {group.label.replace(/^\d+\.\s*/, '')}
            </button>
          );
        })}
      </nav>

      {/* Progress Strip */}
      <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
        <div
          className="h-full rounded-full bg-emerald-400 transition-all duration-300"
          style={{ width: `${stepPct}%` }}
        />
      </div>

      {/* Main Guided Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Visual + Metrics Column */}
        <div className="lg:col-span-5 space-y-4">
          <div>
            <p
              className={`text-xs font-semibold ${
                step.phaseTone === 'amber'
                  ? 'text-amber-400'
                  : step.phaseTone === 'emerald'
                  ? 'text-emerald-400'
                  : 'text-sky-400'
              }`}
            >
              {step.phaseLabel}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1 leading-tight">
              {step.title}
            </h2>
            <p className="text-sm text-slate-400 mt-1 leading-relaxed">{step.subtitle}</p>
          </div>

          <div className="rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden">
            <div className="relative h-28 w-full overflow-hidden border-b border-[#223047]">
              <img
                src={PHASE_IMAGES[step.phaseKey]}
                alt={step.phaseLabel}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-80"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#111927] via-[#111927]/35 to-transparent" />
              <span className="absolute bottom-2 left-3 text-[11px] font-bold text-white">
                Demostración visual · Paso {stepIdx + 1}/{steps.length}
              </span>
            </div>
            <div className="p-4 flex items-center justify-center">
              <ExerciseSvg name={step.svg} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {step.metrics.map(([val, lbl]) => (
              <div
                key={lbl}
                className="rounded-xl bg-[#111927] border border-[#223047] py-3 px-2 text-center"
              >
                <div className="font-mono-num text-sm font-bold text-white">{val}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{lbl}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Interactive Action Column */}
        <div className="lg:col-span-7 space-y-4">
          {(step.type === 'timed' || step.type === 'timed_sides') && (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 text-center space-y-4">
              {step.type === 'timed_sides' && (
                <div className="grid grid-cols-2 gap-2 max-w-xs mx-auto">
                  {(['izq', 'der'] as const).map((side) => {
                    const isDone = Boolean(currentSides[side]);
                    return (
                      <button
                        key={side}
                        type="button"
                        onClick={() => {
                          setWorkRunning(false);
                          setActiveSide(side);
                          setWorkTotal(step.duration || 30);
                          setWorkRemaining(step.duration || 30);
                        }}
                        className={`min-h-[42px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                          activeSide === side
                            ? 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                            : isDone
                            ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                            : 'bg-[#090e17] border-[#223047] text-slate-400'
                        }`}
                      >
                        {isDone ? '✓ ' : ''}
                        {side === 'izq' ? 'Izquierdo' : 'Derecho'} ({step.duration}s)
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="relative w-36 h-36 mx-auto">
                <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                  <circle cx="70" cy="70" r="58" stroke="#1a2538" strokeWidth="9" fill="none" />
                  <circle
                    cx="70"
                    cy="70"
                    r="58"
                    stroke="#10b981"
                    strokeWidth="9"
                    fill="none"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={ringOffset}
                    className="transition-all duration-300"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono-num text-3xl font-bold text-white">
                    {workTotal >= 60 ? formatClock(workRemaining) : `${workRemaining}s`}
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">
                    {step.type === 'timed_sides'
                      ? activeSide === 'izq'
                        ? 'Lado izquierdo'
                        : 'Lado derecho'
                      : step.timerLabel || 'Temporizador'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio(soundEnabled);
                    const dur = step.duration || 30;
                    if (workRunning) {
                      setWorkRunning(false);
                      stopCoachSpeech();
                    } else {
                      if (workRemaining <= 0) {
                        setWorkTotal(dur);
                        setWorkRemaining(dur);
                      }
                      setWorkRunning(true);
                      speakCoachES(
                        `${step.title.replace(/^\d+\.\s*/, '')}. ¡Vamos!`,
                        voiceRef.current
                      );
                    }
                  }}
                  className="min-h-[44px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  {workRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {workRunning ? 'Pausar' : 'Iniciar tiempo'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWorkRunning(false);
                    const dur = step.duration || 30;
                    setWorkTotal(dur);
                    setWorkRemaining(dur);
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" /> Reiniciar
                </button>
              </div>
            </section>
          )}

          {step.type === 'drill' && (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-amber-300">
                    Contador de repeticiones por voz
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {repPacerRunning
                      ? `Contando: ${repPacerCount} / ${repPacerTarget} reps`
                      : `Objetivo: ${repPacerTarget} repeticiones controladas`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio(soundEnabled);
                    if (repPacerRunning) {
                      setRepPacerRunning(false);
                      stopCoachSpeech();
                    } else {
                      setRepPacerCount(0);
                      setRepPacerRunning(true);
                      speakCoachES(
                        `Preparado para ${repPacerTarget} repeticiones. Empezamos.`,
                        voiceRef.current
                      );
                    }
                  }}
                  className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                    repPacerRunning
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                  }`}
                >
                  {repPacerRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {repPacerRunning
                    ? `Parar (${repPacerCount}/${repPacerTarget})`
                    : `Contar ${repPacerTarget} reps`}
                </button>
              </div>
            </section>
          )}

          {step.type === 'main_run' && (
            <section className="rounded-2xl bg-[#111927] border border-sky-400/40 p-5 space-y-4">
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  Bloque principal · {plan.location}
                </h3>
                <ol className="space-y-2">
                  {plan.structure.map((line, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2.5 text-sm text-slate-200 leading-relaxed"
                    >
                      <span className="font-mono-num text-xs font-bold text-emerald-400 mt-0.5">
                        0{i + 1}.
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-2 border-t border-[#223047]">
                {plan.isInterval ? (
                  <button
                    type="button"
                    onClick={() => onOpenLiveRunTool('intervals')}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Timer className="w-4 h-4" /> Abrir Cronómetro de Series
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenLiveRunTool('gps')}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Footprints className="w-4 h-4" /> Abrir GPS Brazalete en vivo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenLiveRunTool('apple_ai')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#172234] border border-[#223047] hover:border-sky-400 text-slate-200 hover:text-white font-semibold text-xs cursor-pointer"
                >
                  Subir captura Apple Watch
                </button>
              </div>
            </section>
          )}

          {/* Execution Cue */}
          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-emerald-400">Ejecución clave</p>
            <p className="text-sm text-slate-200 leading-relaxed">{step.cue}</p>
          </div>

          {/* Step Navigation */}
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => (stepIdx > 0 ? handleGoStep(stepIdx - 1) : onExit())}
              className="min-h-[48px] px-5 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              {stepIdx === 0 ? 'Resumen' : 'Atrás'}
            </button>
            <button
              type="button"
              onClick={handleNext}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {stepIdx === steps.length - 1 ? (
                <>
                  Finalizar sesión guiada <Check className="w-4 h-4" />
                </>
              ) : (
                <>
                  Siguiente paso <ChevronRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Map Modal */}
      {mapOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setMapOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mapa de la sesión de carrera"
            className="w-full max-w-lg max-h-[82vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold text-white">Mapa de la sesión</h3>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                aria-label="Cerrar mapa"
                className="w-10 h-10 rounded-xl bg-[#172234] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              {steps.map((st, idx) => {
                const done = Boolean(completed[st.id]);
                const current = stepIdx === idx;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleGoStep(idx)}
                    className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                      current
                        ? 'bg-emerald-400/15 border-emerald-400'
                        : done
                        ? 'bg-emerald-500/10 border-emerald-500/30'
                        : 'bg-[#090e17] border-[#223047] hover:border-slate-600'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg font-mono-num text-xs font-bold flex items-center justify-center shrink-0 ${
                        current
                          ? 'bg-emerald-400 text-slate-950'
                          : done
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-[#172234] text-slate-400'
                      }`}
                    >
                      {done ? '✓' : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-400 truncate">{st.phaseLabel}</div>
                      <div className="text-sm font-semibold text-white truncate">{st.title}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
