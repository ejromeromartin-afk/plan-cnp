import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Footprints,
  List,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActiveStrengthSession,
  BodyStatus,
  DayKey,
  RunWorkoutPlan,
  SetLogRow,
  StrengthDayId,
  StrengthExerciseRecord,
  StrengthWorkoutPlan,
  WorkoutLog,
} from '../types/training';
import { playBeep, unlockAudio, vibratePulse } from '../utils/audioAndWakeLock';
import {
  buildFocusStepsFromRun,
  buildFocusStepsFromStrength,
  computeFocusProgressPct,
  getNextFocusStepIndex,
  getPrevFocusStepIndex,
  type FocusWorkoutStep,
} from '../utils/focusWorkoutSteps';
import { estimateWorkoutKcal, formatClock, getTodayISO } from '../utils/trainingMath';
import {
  buildRestCountdownCue,
  buildWarmupCountdownCue,
  speakCoachES,
  stopCoachSpeech,
} from '../utils/voiceCoach';
import { ExerciseSvg } from './ExerciseSvg';

interface FocusWorkoutModalProps {
  open: boolean;
  mode: 'strength' | 'run';
  dayKey: DayKey;
  strengthPlan?: StrengthWorkoutPlan;
  runPlan?: RunWorkoutPlan;
  activeStrengthSession?: ActiveStrengthSession;
  strengthProgress?: Record<string, StrengthExerciseRecord>;
  currentWeightKg: number;
  soundEnabled: boolean;
  onUpdateStrengthSession?: (
    day: DayKey,
    updater: (prev: ActiveStrengthSession) => ActiveStrengthSession
  ) => void;
  onResetStrengthSession?: (day: DayKey) => void;
  onCompleteStrengthSession?: (
    logPayload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
    exerciseUpdates: Array<{ exerciseId: string; lastWeightKg: number; lastReps: number }>
  ) => Promise<void>;
  onCompleteRunSession?: (
    logPayload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onOpenRunLiveTool?: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const FocusWorkoutModal: React.FC<FocusWorkoutModalProps> = ({
  open,
  mode,
  dayKey,
  strengthPlan,
  runPlan,
  activeStrengthSession,
  strengthProgress = {},
  currentWeightKg,
  soundEnabled,
  onUpdateStrengthSession,
  onResetStrengthSession,
  onCompleteStrengthSession,
  onCompleteRunSession,
  onOpenRunLiveTool,
  onClose,
  onToast,
}) => {
  const steps: FocusWorkoutStep[] = useMemo(() => {
    if (mode === 'strength' && strengthPlan) {
      return buildFocusStepsFromStrength(strengthPlan);
    }
    if (mode === 'run' && runPlan) {
      return buildFocusStepsFromRun(runPlan);
    }
    return [];
  }, [mode, strengthPlan, runPlan]);

  const [stepIdx, setStepIdx] = useState(0);
  const [finished, setFinished] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [finishShoulder, setFinishShoulder] = useState<BodyStatus>('ok');
  const [finishLumbar, setFinishLumbar] = useState<BodyStatus>('ok');
  const [finishRpe, setFinishRpe] = useState<number>(7);
  const [finishNote, setFinishNote] = useState<string>('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  // Local completion map for run mode (strength mode persists in activeStrengthSession)
  const [localDone, setLocalDone] = useState<Record<string, boolean>>({});
  const [localSides, setLocalSides] = useState<Record<string, { izq?: boolean; der?: boolean }>>({});

  // Per-step interactive state
  const [activeSetIdx, setActiveSetIdx] = useState(0);
  const [activeSide, setActiveSide] = useState<'izq' | 'der'>('izq');
  const [activeRound, setActiveRound] = useState(0);

  // Timed exercise & plank countdown
  const [workTotal, setWorkTotal] = useState(30);
  const [workRemaining, setWorkRemaining] = useState(30);
  const [workRunning, setWorkRunning] = useState(false);

  // Rest countdown between strength sets / circuit rounds
  const [restRemaining, setRestRemaining] = useState(0);
  const [restHint, setRestHint] = useState('');

  // Spoken rep pacer for running drills
  const [repRunning, setRepRunning] = useState(false);
  const [repCount, setRepCount] = useState(0);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const voiceRef = useRef(voiceEnabled);
  voiceRef.current = voiceEnabled;

  // Lock background page scroll on mobile while full-screen player is active
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      stopCoachSpeech();
    };
  }, [open]);

  // Initialize cleanly whenever modal opens
  useEffect(() => {
    if (!open) return;
    setFinished(false);
    setListOpen(false);
    setRestRemaining(0);
    setWorkRunning(false);
    setRepRunning(false);
    if (mode === 'strength' && strengthPlan && activeStrengthSession) {
      const clampedIdx = Math.max(
        0,
        Math.min(activeStrengthSession.stepIdx || 0, Math.max(0, steps.length - 1))
      );
      setStepIdx(clampedIdx);
      onUpdateStrengthSession?.(strengthPlan.id, (curr) => ({
        ...curr,
        startedAt: curr.startedAt || Date.now(),
      }));
    } else {
      setStepIdx(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, strengthPlan?.id, runPlan?.id]);

  const step = steps[Math.min(stepIdx, Math.max(0, steps.length - 1))];

  // Reset per-step controls when switching exercise
  useEffect(() => {
    if (!open || !step) return;
    setWorkRunning(false);
    setRepRunning(false);
    setRepCount(0);
    setRestRemaining(0);
    setActiveSide('izq');
    setActiveRound(0);
    const dur = step.kind === 'circuit' ? step.plankSec || 40 : step.durationSec || 30;
    setWorkTotal(dur);
    setWorkRemaining(dur);

    if (step.kind === 'sets') {
      const existing = activeStrengthSession?.logs[step.id];
      const firstPending = existing ? existing.findIndex((r) => !r.done) : 0;
      setActiveSetIdx(firstPending >= 0 ? firstPending : 0);
    } else {
      setActiveSetIdx(0);
    }
  }, [open, step?.id, step?.kind, step?.durationSec, step?.plankSec]);

  // Rest countdown timer
  useEffect(() => {
    if (!open || restRemaining <= 0) return;
    const id = window.setInterval(() => {
      setRestRemaining((prev) => {
        const next = prev - 1;
        if (next <= 3 && next > 0) playBeep(soundRef.current, 740, 0.08);
        const cue = buildRestCountdownCue(next, restHint || 'Siguiente serie');
        if (cue) speakCoachES(cue, voiceRef.current, { interrupt: next <= 3 });
        if (next <= 0) {
          playBeep(soundRef.current, 1046, 0.24, 0.22);
          vibratePulse([120, 70, 120]);
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, restRemaining > 0, restHint]);

  // Work timer (timed / timed_sides / circuit plank)
  useEffect(() => {
    if (!open || !workRunning || !step) return;
    const id = window.setInterval(() => {
      setWorkRemaining((prev) => {
        const next = prev - 1;
        if (next <= 3 && next > 0) playBeep(soundRef.current, 740, 0.08);
        const cue = buildWarmupCountdownCue(next);
        if (cue && next > 0) {
          speakCoachES(cue, voiceRef.current, { interrupt: next <= 5, rate: 1.08 });
        }
        if (next <= 0) {
          setWorkRunning(false);
          playBeep(soundRef.current, 1046, 0.26, 0.24);
          vibratePulse([120, 70, 120]);

          if (step.kind === 'timed_sides') {
            if (mode === 'strength' && strengthPlan && onUpdateStrengthSession) {
              onUpdateStrengthSession(strengthPlan.id, (curr) => {
                const prevSides = curr.sideLogs[step.id] || {};
                const nextSides = { ...prevSides, [activeSide]: true };
                const bothDone = Boolean(nextSides.izq && nextSides.der);
                return {
                  ...curr,
                  sideLogs: { ...curr.sideLogs, [step.id]: nextSides },
                  completedSteps: bothDone
                    ? { ...curr.completedSteps, [step.id]: true }
                    : curr.completedSteps,
                };
              });
            } else {
              setLocalSides((prevMap) => {
                const curr = prevMap[step.id] || {};
                const nextSides = { ...curr, [activeSide]: true };
                if (nextSides.izq && nextSides.der) {
                  setLocalDone((d) => ({ ...d, [step.id]: true }));
                }
                return { ...prevMap, [step.id]: nextSides };
              });
            }

            if (activeSide === 'izq') {
              speakCoachES('Tiempo. Cambia al lado derecho.', voiceRef.current);
              setActiveSide('der');
              const dur = step.durationSec || 30;
              setWorkTotal(dur);
              return dur;
            }
            speakCoachES('Ambos lados completados. Pulsa siguiente ejercicio.', voiceRef.current);
          } else {
            if (mode === 'strength' && strengthPlan && onUpdateStrengthSession) {
              onUpdateStrengthSession(strengthPlan.id, (curr) => ({
                ...curr,
                completedSteps: { ...curr.completedSteps, [step.id]: true },
              }));
            } else {
              setLocalDone((d) => ({ ...d, [step.id]: true }));
            }
            speakCoachES('Tiempo cumplido. Pasa al siguiente ejercicio.', voiceRef.current);
          }
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, workRunning, step, activeSide, mode, strengthPlan, onUpdateStrengthSession]);

  // Spoken rep pacer for running drills
  useEffect(() => {
    if (!open || !repRunning || !step) return;
    const target = step.targetReps || 10;
    const id = window.setInterval(() => {
      setRepCount((prev) => {
        const next = prev + 1;
        if (next >= target) {
          setRepRunning(false);
          setLocalDone((d) => ({ ...d, [step.id]: true }));
          playBeep(soundRef.current, 1046, 0.22, 0.22);
          vibratePulse([100, 60, 100]);
          speakCoachES(`${next}. Listo, pasa al siguiente.`, voiceRef.current, { interrupt: true });
          return next;
        }
        playBeep(soundRef.current, 660, 0.06);
        speakCoachES(String(next), voiceRef.current, { interrupt: true, rate: 1.08 });
        return next;
      });
    }, 1900);
    return () => window.clearInterval(id);
  }, [open, repRunning, step]);

  if (!open || !step) return null;

  const isStrength = mode === 'strength' && Boolean(strengthPlan);
  const accentBtnClass = isStrength
    ? 'bg-sky-400 hover:bg-sky-300 text-slate-950'
    : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950';
  const accentTextClass = isStrength ? 'text-sky-400' : 'text-emerald-400';
  const accentBarClass = isStrength ? 'bg-sky-400' : 'bg-emerald-400';
  const ringStroke = isStrength ? '#38bdf8' : '#10b981';

  const getSetRows = (target: FocusWorkoutStep): SetLogRow[] => {
    const existing = activeStrengthSession?.logs[target.id];
    const setsCount = target.sets || 3;
    if (existing && existing.length === setsCount) return existing;
    const prevRec = strengthProgress[target.id];
    const initWeight =
      prevRec && prevRec.lastWeightKg > 0 ? prevRec.lastWeightKg : target.defaultWeight || 0;
    const initReps =
      prevRec && prevRec.lastReps > 0 ? prevRec.lastReps : target.targetReps || 8;
    return Array.from({ length: setsCount }, () => ({
      weight: initWeight,
      reps: initReps,
      done: false,
    }));
  };

  const adjustActiveSet = (field: 'weight' | 'reps', delta: number) => {
    if (!isStrength || !strengthPlan || !onUpdateStrengthSession) return;
    const rows = getSetRows(step);
    const nextRows = rows.map((row, idx) => {
      if (idx !== activeSetIdx) return row;
      const baseVal = Number(row[field]) || 0;
      const nextVal = Math.max(0, Math.round((baseVal + delta) * 10) / 10);
      return { ...row, [field]: nextVal };
    });
    onUpdateStrengthSession(strengthPlan.id, (curr) => ({
      ...curr,
      logs: { ...curr.logs, [step.id]: nextRows },
    }));
  };

  const handleToggleActiveSetDone = () => {
    if (!isStrength || !strengthPlan || !onUpdateStrengthSession) return;
    unlockAudio(soundEnabled);
    const rows = getSetRows(step);
    const currRow = rows[activeSetIdx];
    if (!currRow) return;
    const nowDone = !currRow.done;
    const nextRows = rows.map((row, idx) => {
      if (idx === activeSetIdx) return { ...row, done: nowDone };
      if (nowDone && step.useWeight && currRow.weight !== '' && idx > activeSetIdx && !row.done) {
        return { ...row, weight: currRow.weight };
      }
      return row;
    });
    const allDone = nextRows.every((r) => r.done);

    onUpdateStrengthSession(strengthPlan.id, (curr) => ({
      ...curr,
      logs: { ...curr.logs, [step.id]: nextRows },
      completedSteps: { ...curr.completedSteps, [step.id]: allDone },
    }));

    if (nowDone) {
      playBeep(soundEnabled, 880, 0.09);
      vibratePulse([60]);
      if (!allDone) {
        const nextPending = nextRows.findIndex((r, i) => i > activeSetIdx && !r.done);
        const fallbackPending = nextRows.findIndex((r) => !r.done);
        const nextSet = nextPending >= 0 ? nextPending : fallbackPending;
        if (nextSet >= 0) setActiveSetIdx(nextSet);
        setRestHint(`Serie ${nextSet + 1} de ${nextRows.length}`);
        setRestRemaining(step.restSec || 90);
      } else {
        setRestRemaining(0);
        speakCoachES('Todas las series listas. Pasa al siguiente ejercicio.', voiceRef.current);
      }
    }
  };

  const handleToggleCircuitItem = (itemIdx: number) => {
    if (!isStrength || !strengthPlan || !onUpdateStrengthSession) return;
    unlockAudio(soundEnabled);
    const prevMap = activeStrengthSession?.circuit[step.id] || {};
    const key = `${activeRound}_${itemIdx}`;
    const nextVal = !prevMap[key];
    const nextMap = { ...prevMap, [key]: nextVal };
    const items = step.circuitItems || [];
    const rounds = step.rounds || 3;
    const roundDone = items.every((_, i) => nextMap[`${activeRound}_${i}`]);
    const allDone = Array.from({ length: rounds }, (_, r) =>
      items.every((_, i) => nextMap[`${r}_${i}`])
    ).every(Boolean);

    onUpdateStrengthSession(strengthPlan.id, (curr) => ({
      ...curr,
      circuit: { ...curr.circuit, [step.id]: nextMap },
      completedSteps: { ...curr.completedSteps, [step.id]: allDone },
    }));

    if (nextVal) playBeep(soundEnabled, 820, 0.08);
    if (roundDone && !allDone && activeRound < rounds - 1) {
      setRestHint(`Vuelta ${activeRound + 2} de ${rounds}`);
      setRestRemaining(step.restSec || 90);
      setActiveRound((r) => Math.min(rounds - 1, r + 1));
    }
  };

  const goToStep = (idx: number) => {
    const safe = Math.max(0, Math.min(idx, steps.length - 1));
    setStepIdx(safe);
    setListOpen(false);
    if (isStrength && strengthPlan && onUpdateStrengthSession) {
      onUpdateStrengthSession(strengthPlan.id, (curr) => ({
        ...curr,
        stepIdx: safe,
      }));
    }
  };

  const handleNextExercise = () => {
    unlockAudio(soundEnabled);
    playBeep(soundEnabled, 780, 0.06);

    if (isStrength && strengthPlan && onUpdateStrengthSession) {
      onUpdateStrengthSession(strengthPlan.id, (curr) => ({
        ...curr,
        completedSteps: { ...curr.completedSteps, [step.id]: true },
      }));
    } else {
      setLocalDone((d) => ({ ...d, [step.id]: true }));
    }

    const { nextIdx, isComplete } = getNextFocusStepIndex(stepIdx, steps.length);
    if (isComplete) {
      setWorkRunning(false);
      setRepRunning(false);
      setRestRemaining(0);
      setFinished(true);
      speakCoachES('Entrenamiento completado. Gran trabajo.', voiceRef.current);
      return;
    }

    goToStep(nextIdx);
    const upcoming = steps[nextIdx];
    if (upcoming) {
      speakCoachES(`Siguiente ejercicio: ${upcoming.title}`, voiceRef.current, { interrupt: true });
    }
  };

  const handlePrevExercise = () => {
    const prevIdx = getPrevFocusStepIndex(stepIdx);
    if (prevIdx !== stepIdx) goToStep(prevIdx);
  };

  const handleSaveFinishedStrength = async () => {
    if (!isStrength || !strengthPlan || !onCompleteStrengthSession || !activeStrengthSession) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      let totalPullups = 0;
      let totalSets = 0;
      const notesParts: string[] = [];
      const exerciseUpdates: Array<{ exerciseId: string; lastWeightKg: number; lastReps: number }> = [];

      strengthPlan.steps.forEach((st) => {
        if (st.type === 'sets') {
          const rows = activeStrengthSession.logs[st.id] || [];
          const done = rows.filter((r) => r.done);
          if (done.length > 0) {
            totalSets += done.length;
            const last = done[done.length - 1];
            exerciseUpdates.push({
              exerciseId: st.id,
              lastWeightKg: Number(last.weight) || 0,
              lastReps: Number(last.reps) || 0,
            });
            const cleanTitle = st.title.replace(/^\d+\.º\s*/, '');
            if (st.isPullup) {
              const sumReps = done.reduce((acc, r) => acc + (Number(r.reps) || 0), 0);
              totalPullups += sumReps;
              notesParts.push(`${cleanTitle}: ${done.map((r) => r.reps).join('-')} (${sumReps} reps)`);
            } else {
              const maxW = Math.max(...done.map((r) => Number(r.weight) || 0));
              const repsList = done.map((r) => Number(r.reps) || 0).filter((n) => n > 0);
              const detail =
                maxW > 0
                  ? `${done.length}s @ ${maxW} kg`
                  : repsList.length > 0
                  ? `${done.length}s (${repsList.join('-')} reps)`
                  : `${done.length} series`;
              notesParts.push(`${cleanTitle}: ${detail}`);
            }
          }
        } else if (st.type === 'circuit') {
          const cMap = activeStrengthSession.circuit[st.id] || {};
          const rounds = st.rounds || 3;
          const items = st.items || [];
          let completedRounds = 0;
          for (let r = 0; r < rounds; r++) {
            if (items.length > 0 && items.every((_, i) => cMap[`${r}_${i}`])) {
              completedRounds += 1;
            }
          }
          if (completedRounds > 0) {
            notesParts.push(`Circuito: ${completedRounds}/${rounds} vueltas`);
          }
        }
      });

      const durationMin = activeStrengthSession.startedAt
        ? Math.max(15, Math.round((Date.now() - activeStrengthSession.startedAt) / 60000))
        : 55;
      const kcal = estimateWorkoutKcal({
        modality: 'strength',
        weightKg: currentWeightKg,
        durationMin,
      });

      await onCompleteStrengthSession(
        {
          date: getTodayISO(),
          dayKey,
          modality: 'strength',
          title: `${strengthPlan.shortName} · ${strengthPlan.name}`,
          location: strengthPlan.location,
          durationMin,
          estimatedKcalBurn: kcal,
          distanceKm: 0,
          avgPaceSecPerKm: 0,
          cadenceSpm: 0,
          avgHr: 0,
          splits: [],
          pullupsTotal: totalPullups,
          totalSets,
          effortRpe: finishRpe,
          shoulderStatus: finishShoulder,
          lumbarStatus: finishLumbar,
          sensations: activeStrengthSession.sensations,
          notes:
            [finishNote.trim(), notesParts.join(' · ')].filter(Boolean).join(' · ') ||
            'Sesión guiada móvil completada.',
          source: 'guided',
        },
        exerciseUpdates
      );
      onResetStrengthSession?.(strengthPlan.id);
      onToast('Entrenamiento guardado y reporte para Raúl listo');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFinishedRun = async () => {
    if (!runPlan || !onCompleteRunSession) {
      onToast('Entrenamiento guiado completado');
      onClose();
      return;
    }
    setSaving(true);
    try {
      const distKm = Math.max(1, runPlan.targetDistanceKm || 5);
      const durationMin = Math.max(20, Math.round(distKm * 5.6));
      const avgPaceSecPerKm = Math.round((durationMin * 60) / distKm);
      const kcal = estimateWorkoutKcal({
        modality: 'run',
        weightKg: currentWeightKg,
        durationMin,
        distanceKm: distKm,
      });

      await onCompleteRunSession({
        date: getTodayISO(),
        dayKey,
        modality: 'run',
        title: runPlan.title,
        location: runPlan.location,
        durationMin,
        estimatedKcalBurn: kcal,
        distanceKm: distKm,
        avgPaceSecPerKm,
        cadenceSpm: 0,
        avgHr: 0,
        splits: [],
        pullupsTotal: 0,
        totalSets: runPlan.isInterval ? runPlan.intervalReps || 6 : 0,
        effortRpe: finishRpe,
        shoulderStatus: finishShoulder,
        lumbarStatus: finishLumbar,
        sensations: ['Entreno guiado móvil'],
        notes: finishNote.trim() || `${runPlan.title} · ${runPlan.targetPaceLabel}`,
        source: 'guided',
      });
      onToast('Carrera guardada y reporte para Raúl listo');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const progressPct = finished ? 100 : computeFocusProgressPct(stepIdx, steps.length);
  const currentSides =
    isStrength
      ? activeStrengthSession?.sideLogs[step.id] || {}
      : localSides[step.id] || {};
  const circ = 2 * Math.PI * 44;
  const ringOffset = circ * (1 - (workTotal > 0 ? workRemaining / workTotal : 0));

  const sessionTitle = isStrength
    ? strengthPlan?.name || 'Fuerza'
    : runPlan?.title || 'Carrera';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Entrenamiento guiado: ${sessionTitle}`}
      data-testid="focus-workout-modal"
      className="fixed inset-0 z-50 h-[100dvh] w-full bg-[#070b13] text-white flex flex-col overflow-hidden select-none"
    >
      <div className="h-full w-full max-w-md lg:max-w-lg mx-auto flex flex-col px-4 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),16px)]">
        {/* TOP BAR — Compact, below iPhone 16 Dynamic Island */}
        <header className="shrink-0 space-y-2 pb-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Salir del entrenamiento"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#111927] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="min-w-0 text-center flex-1">
              <div className="text-xs font-semibold text-slate-300 truncate">
                {finished ? (
                  <span>Sesión finalizada</span>
                ) : (
                  <>
                    <span className="font-mono-num font-bold text-white">
                      {stepIdx + 1}/{steps.length}
                    </span>
                    <span className="mx-1.5 text-slate-500" aria-hidden="true">
                      ·
                    </span>
                    <span className={accentTextClass}>{step.phaseShort}</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">{sessionTitle}</div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !voiceEnabled;
                  setVoiceEnabled(next);
                  if (!next) stopCoachSpeech();
                }}
                aria-label={voiceEnabled ? 'Silenciar voz' : 'Activar voz'}
                className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center cursor-pointer ${
                  voiceEnabled
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-[#111927] border-[#223047] text-slate-400'
                }`}
              >
                {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setListOpen(true)}
                aria-label="Ver lista de ejercicios"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#111927] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="h-1.5 w-full rounded-full bg-[#172234] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${accentBarClass}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </header>

        {/* CENTER FOCUS STAGE — Strictly fits inside viewport with zero vertical scroll */}
        {finished ? (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-3 py-1 overflow-y-auto">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h2 className="font-display text-2xl font-bold text-white leading-tight">
                Entrenamiento completado
              </h2>
              <p className="text-xs text-slate-300">
                Antes de avisar a Raúl, confirma cómo notas hombro y lumbar:
              </p>
            </div>

            <div className="rounded-2xl bg-[#111927] border border-[#223047] p-3.5 space-y-3 text-left">
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  1. Estado del hombro
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'ok', label: 'OK', cls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200' },
                      { id: 'caution', label: 'Molestia', cls: 'bg-amber-500/20 border-amber-400 text-amber-200' },
                      { id: 'pain', label: 'Dolor', cls: 'bg-rose-500/20 border-rose-400 text-rose-200' },
                    ] as Array<{ id: BodyStatus; label: string; cls: string }>
                  ).map((opt) => (
                    <button
                      key={`f-sh-${opt.id}`}
                      type="button"
                      data-testid={`focus-shoulder-${opt.id}`}
                      onClick={() => setFinishShoulder(opt.id)}
                      className={`min-h-[42px] rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                        finishShoulder === opt.id
                          ? opt.cls
                          : 'bg-[#090e17] border-[#223047] text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  2. Estado zona lumbar
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'ok', label: 'OK', cls: 'bg-emerald-500/20 border-emerald-400 text-emerald-200' },
                      { id: 'caution', label: 'Molestia', cls: 'bg-amber-500/20 border-amber-400 text-amber-200' },
                      { id: 'pain', label: 'Dolor', cls: 'bg-rose-500/20 border-rose-400 text-rose-200' },
                    ] as Array<{ id: BodyStatus; label: string; cls: string }>
                  ).map((opt) => (
                    <button
                      key={`f-lu-${opt.id}`}
                      type="button"
                      data-testid={`focus-lumbar-${opt.id}`}
                      onClick={() => setFinishLumbar(opt.id)}
                      className={`min-h-[42px] rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                        finishLumbar === opt.id
                          ? opt.cls
                          : 'bg-[#090e17] border-[#223047] text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  <span>3. Esfuerzo RPE</span>
                  <span className="font-mono-num text-sky-300">{finishRpe}/10</span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[6, 7, 8, 9, 10].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setFinishRpe(v)}
                      className={`min-h-[36px] rounded-lg border font-mono-num text-xs font-bold cursor-pointer ${
                        finishRpe === v
                          ? 'bg-sky-400 border-sky-400 text-slate-950'
                          : 'bg-[#090e17] border-[#223047] text-slate-300'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={finishNote}
                onChange={(e) => setFinishNote(e.target.value)}
                placeholder="Nota breve para Raúl (opcional)..."
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="w-full space-y-2 shrink-0">
              <button
                type="button"
                disabled={saving}
                data-testid="focus-save-workout-btn"
                onClick={() =>
                  void (isStrength ? handleSaveFinishedStrength() : handleSaveFinishedRun())
                }
                className="w-full min-h-[52px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-5 h-5" />
                {saving ? 'Guardando...' : 'Guardar y preparar envío a Raúl'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFinished(false);
                  goToStep(steps.length - 1);
                }}
                className="w-full min-h-[42px] rounded-2xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
              >
                Revisar último ejercicio
              </button>
            </div>
          </div>
        ) : (
          <main
            data-testid="focus-workout-stage"
            className="flex-1 min-h-0 flex flex-col justify-evenly gap-2.5 py-1 overflow-hidden"
          >
            {/* Exercise Title & Unmistakable Target */}
            <div className="space-y-1 text-center shrink-0">
              <h1
                data-testid="focus-workout-title"
                className="font-display text-[28px] sm:text-3xl font-bold text-white leading-[1.08] text-balance line-clamp-2"
              >
                {step.title}
              </h1>
              <p className={`font-mono-num text-sm sm:text-base font-bold ${accentTextClass}`}>
                {step.headlineTarget}
              </p>
            </div>

            {/* Compact Illustration (hidden for circuit & main_run so interactive block never overflows) */}
            {step.kind !== 'circuit' && step.kind !== 'main_run' && (
              <div className="shrink-0 rounded-2xl bg-[#111927] border border-[#1d2a3f] px-3 py-2 flex items-center justify-center h-[92px] sm:h-[108px] overflow-hidden">
                <ExerciseSvg name={step.svg} compact />
              </div>
            )}

            {/* ACTIVE INTERACTION BLOCK */}
            <div className="shrink-0">
              {/* 1. TIMED / TIMED_SIDES */}
              {(step.kind === 'timed' || step.kind === 'timed_sides') && (
                <div className="rounded-2xl bg-[#111927] border border-[#1d2a3f] p-3.5 space-y-3">
                  {step.kind === 'timed_sides' && (
                    <div className="grid grid-cols-2 gap-2">
                      {(['izq', 'der'] as const).map((side) => {
                        const isDone = Boolean(currentSides[side]);
                        return (
                          <button
                            key={side}
                            type="button"
                            onClick={() => {
                              setWorkRunning(false);
                              setActiveSide(side);
                              const dur = step.durationSec || 30;
                              setWorkTotal(dur);
                              setWorkRemaining(dur);
                            }}
                            className={`min-h-[40px] rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              activeSide === side
                                ? isStrength
                                  ? 'bg-sky-400/15 border-sky-400 text-sky-300'
                                  : 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                                : isDone
                                ? 'bg-emerald-500/10 border-emerald-400/50 text-emerald-300'
                                : 'bg-[#090e17] border-[#223047] text-slate-400'
                            }`}
                          >
                            {isDone ? '✓ ' : ''}
                            {side === 'izq' ? 'Izquierdo' : 'Derecho'} ({step.durationSec || 30}s)
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-5">
                    <div className="relative w-28 h-28 shrink-0">
                      <svg viewBox="0 0 104 104" className="w-full h-full -rotate-90">
                        <circle cx="52" cy="52" r="44" stroke="#1a2538" strokeWidth="8" fill="none" />
                        <circle
                          cx="52"
                          cy="52"
                          r="44"
                          stroke={ringStroke}
                          strokeWidth="8"
                          fill="none"
                          strokeLinecap="round"
                          strokeDasharray={circ}
                          strokeDashoffset={ringOffset}
                          className="transition-all duration-300"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="font-mono-num text-2xl font-bold text-white">
                          {workTotal >= 60 ? formatClock(workRemaining) : `${workRemaining}s`}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {step.kind === 'timed_sides'
                            ? activeSide === 'izq'
                              ? 'Izquierdo'
                              : 'Derecho'
                            : 'Tiempo'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 flex-1 max-w-[160px]">
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio(soundEnabled);
                          const dur = step.durationSec || 30;
                          if (workRunning) {
                            setWorkRunning(false);
                            stopCoachSpeech();
                          } else {
                            if (workRemaining <= 0) {
                              setWorkTotal(dur);
                              setWorkRemaining(dur);
                            }
                            setWorkRunning(true);
                            speakCoachES(`${step.title}. ¡Vamos!`, voiceRef.current);
                          }
                        }}
                        className={`min-h-[48px] px-4 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer ${accentBtnClass}`}
                      >
                        {workRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                        {workRunning ? 'Pausar' : 'Iniciar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWorkRunning(false);
                          const dur = step.durationSec || 30;
                          setWorkTotal(dur);
                          setWorkRemaining(dur);
                        }}
                        className="min-h-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reiniciar
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. SETS (Strength — Single Active Set View, Zero Scroll!) */}
              {step.kind === 'sets' && (() => {
                const rows = getSetRows(step);
                const currentRow = rows[Math.min(activeSetIdx, rows.length - 1)] || rows[0];
                const doneSets = rows.filter((r) => r.done).length;
                return (
                  <div className="rounded-2xl bg-[#111927] border border-[#1d2a3f] p-3.5 space-y-3">
                    {/* Horizontal 1-row set switcher */}
                    <div className="flex items-center gap-1.5">
                      {rows.map((row, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveSetIdx(idx)}
                          className={`flex-1 min-h-[38px] rounded-xl font-mono-num text-xs font-bold border transition-colors cursor-pointer ${
                            idx === activeSetIdx
                              ? 'bg-sky-400/20 border-sky-400 text-sky-300'
                              : row.done
                              ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                              : 'bg-[#090e17] border-[#223047] text-slate-400'
                          }`}
                        >
                          {row.done ? '✓' : `S${idx + 1}`}
                        </button>
                      ))}
                    </div>

                    {/* Active Set Weight & Reps Quick Steppers */}
                    <div className={`grid gap-2 ${step.useWeight ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      {step.useWeight && (
                        <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 py-2 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => adjustActiveSet('weight', -2.5)}
                            aria-label="Restar 2.5 kg"
                            className="w-10 h-10 rounded-lg bg-[#172234] flex items-center justify-center text-slate-200 cursor-pointer"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <div className="text-center">
                            <div className="font-mono-num text-lg font-bold text-white leading-none">
                              {currentRow.weight === '' ? 0 : currentRow.weight}
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5">kg</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => adjustActiveSet('weight', 2.5)}
                            aria-label="Sumar 2.5 kg"
                            className="w-10 h-10 rounded-lg bg-[#172234] flex items-center justify-center text-slate-200 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2 py-2 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => adjustActiveSet('reps', -1)}
                          aria-label="Restar 1 repetición"
                          className="w-10 h-10 rounded-lg bg-[#172234] flex items-center justify-center text-slate-200 cursor-pointer"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <div className="text-center">
                          <div className="font-mono-num text-lg font-bold text-white leading-none">
                            {currentRow.reps === '' ? 0 : currentRow.reps}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">reps</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => adjustActiveSet('reps', 1)}
                          aria-label="Sumar 1 repetición"
                          className="w-10 h-10 rounded-lg bg-[#172234] flex items-center justify-center text-slate-200 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Complete Active Set Button or Inline Rest Countdown */}
                    {restRemaining > 0 ? (
                      <div className="rounded-xl bg-amber-400/15 border border-amber-400/50 px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Timer className="w-4 h-4 text-amber-300 shrink-0" />
                          <div>
                            <div className="text-[11px] font-semibold text-amber-200">
                              Descanso · {restHint}
                            </div>
                            <div className="font-mono-num text-lg font-bold text-white leading-tight">
                              {formatClock(restRemaining)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setRestRemaining(0)}
                          className="min-h-[40px] px-3 rounded-lg bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                        >
                          Saltar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleToggleActiveSetDone}
                        className={`w-full min-h-[46px] rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                          currentRow.done
                            ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
                            : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                        }`}
                      >
                        <Check className="w-4 h-4" />
                        {currentRow.done
                          ? `Serie ${activeSetIdx + 1} completada (${doneSets}/${rows.length})`
                          : `Marcar Serie ${activeSetIdx + 1} hecha (${doneSets}/${rows.length})`}
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* 3. DRILL (Running technique rep counter) */}
              {step.kind === 'drill' && (
                <div className="rounded-2xl bg-[#111927] border border-[#1d2a3f] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-400">Repeticiones por voz</div>
                    <div className="font-mono-num text-2xl font-bold text-white mt-0.5">
                      {repCount} / {step.targetReps || 10}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudio(soundEnabled);
                      if (repRunning) {
                        setRepRunning(false);
                        stopCoachSpeech();
                      } else {
                        setRepCount(0);
                        setRepRunning(true);
                        speakCoachES(`Empezamos ${step.targetReps || 10} repeticiones.`, voiceRef.current);
                      }
                    }}
                    className={`min-h-[48px] px-5 rounded-xl font-bold text-sm inline-flex items-center gap-2 cursor-pointer ${
                      repRunning ? 'bg-amber-400 text-slate-950' : accentBtnClass
                    }`}
                  >
                    {repRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                    {repRunning ? 'Parar' : 'Contar'}
                  </button>
                </div>
              )}

              {/* 4. CIRCUIT (3-Round Strength Finisher) */}
              {step.kind === 'circuit' && (
                <div className="rounded-2xl bg-[#111927] border border-[#1d2a3f] p-3 space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {Array.from({ length: step.rounds || 3 }, (_, r) => {
                      const cMap = activeStrengthSession?.circuit[step.id] || {};
                      const rDone = (step.circuitItems || []).every((_, i) => cMap[`${r}_${i}`]);
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setActiveRound(r)}
                          className={`min-h-[38px] rounded-xl text-xs font-bold border cursor-pointer ${
                            activeRound === r
                              ? 'bg-sky-400/20 border-sky-400 text-sky-300'
                              : rDone
                              ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                              : 'bg-[#090e17] border-[#223047] text-slate-400'
                          }`}
                        >
                          {rDone ? '✓ ' : ''}Vuelta {r + 1}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5">
                    {(step.circuitItems || []).map((item, idx) => {
                      const done = Boolean(
                        activeStrengthSession?.circuit[step.id]?.[`${activeRound}_${idx}`]
                      );
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => handleToggleCircuitItem(idx)}
                          className={`w-full min-h-[48px] text-left flex items-center gap-2.5 px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                            done
                              ? 'bg-emerald-500/10 border-emerald-500/40'
                              : 'bg-[#090e17] border-[#223047]'
                          }`}
                        >
                          <span className="font-mono-num text-xs font-bold text-sky-400 shrink-0">
                            {item.code}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-white truncate">{item.name}</div>
                            <div className="text-[11px] text-slate-400 truncate">{item.desc}</div>
                          </div>
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              done
                                ? 'bg-emerald-400 text-slate-950'
                                : 'bg-[#172234] text-slate-400'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {restRemaining > 0 ? (
                    <div className="rounded-xl bg-amber-400/15 border border-amber-400/50 px-3 py-2 flex items-center justify-between">
                      <span className="font-mono-num text-sm font-bold text-amber-200">
                        Descanso {formatClock(restRemaining)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRestRemaining(0)}
                        className="px-3 py-1 rounded-lg bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                      >
                        Saltar
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between pt-1 border-t border-[#223047]">
                      <span className="font-mono-num text-xs font-bold text-slate-300 truncate pr-2">
                        {step.timerCustomLabel || 'Plancha'}:{' '}
                        <span className="text-white text-sm">{workRemaining}s</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio(soundEnabled);
                          if (workRunning) {
                            setWorkRunning(false);
                          } else {
                            if (workRemaining <= 0) setWorkRemaining(step.plankSec || 40);
                            setWorkRunning(true);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        {workRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                        {workRunning ? 'Pausar' : 'Iniciar'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 5. MAIN RUN BLOCK */}
              {step.kind === 'main_run' && (
                <div className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-3.5 space-y-3">
                  <ol className="space-y-1.5">
                    {(step.structureLines || []).slice(0, 4).map((line, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-200 leading-snug">
                        <span className="font-mono-num font-bold text-emerald-400 shrink-0">
                          0{i + 1}.
                        </span>
                        <span className="line-clamp-2">{line}</span>
                      </li>
                    ))}
                  </ol>
                  {onOpenRunLiveTool && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenRunLiveTool();
                      }}
                      className="w-full min-h-[46px] px-4 rounded-xl bg-emerald-400/15 border border-emerald-400/60 text-emerald-300 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {step.isIntervalRun ? (
                        <>
                          <Timer className="w-4 h-4" /> Abrir Cronómetro de Series
                        </>
                      ) : (
                        <>
                          <Footprints className="w-4 h-4" /> Abrir GPS Brazalete en vivo
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Concise 2-Line Technique Cue */}
            <p className="shrink-0 text-xs text-slate-300 text-center leading-snug px-2 line-clamp-2">
              {step.shortCue}
            </p>
          </main>
        )}

        {/* BOTTOM THUMB-ZONE NAVIGATION — Always reachable without scrolling */}
        {!finished && (
          <footer className="shrink-0 pt-2 space-y-2 border-t border-[#162033]">
            {step.nextTitle && (
              <div className="text-[11px] text-slate-400 text-center truncate">
                Después: <span className="text-slate-200 font-medium">{step.nextTitle}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={stepIdx === 0}
                onClick={handlePrevExercise}
                aria-label="Ejercicio anterior"
                className="min-h-[54px] px-4 rounded-2xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 font-semibold text-sm inline-flex items-center justify-center gap-1 cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-5 h-5" />
                <span className="hidden xs:inline">Atrás</span>
              </button>

              <button
                type="button"
                data-testid="focus-workout-next-btn"
                onClick={handleNextExercise}
                className={`flex-1 min-h-[54px] px-5 rounded-2xl font-bold text-base inline-flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer ${accentBtnClass}`}
              >
                {stepIdx === steps.length - 1 ? (
                  <>
                    Finalizar entrenamiento <Check className="w-5 h-5" />
                  </>
                ) : (
                  <>
                    Siguiente ejercicio <ChevronRight className="w-5 h-5" />
                  </>
                )}
              </button>
            </div>
          </footer>
        )}
      </div>

      {/* Quick Jump Exercise List Drawer */}
      {listOpen && (
        <div
          className="fixed inset-0 z-60 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center"
          onClick={() => setListOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Lista de ejercicios de hoy"
            className="w-full max-w-md max-h-[78dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] p-4 pb-[max(env(safe-area-inset-bottom),16px)] space-y-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-1">
              <h3 className="font-display text-xl font-bold text-white">
                Ejercicios de hoy ({steps.length})
              </h3>
              <button
                type="button"
                onClick={() => setListOpen(false)}
                aria-label="Cerrar lista"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#172234] flex items-center justify-center text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {steps.map((st, idx) => {
                const isDone = isStrength
                  ? Boolean(activeStrengthSession?.completedSteps[st.id])
                  : Boolean(localDone[st.id]);
                const isCurrent = idx === stepIdx && !finished;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setFinished(false);
                      goToStep(idx);
                    }}
                    className={`w-full min-h-[52px] text-left flex items-center gap-3 px-3 py-2 rounded-xl border cursor-pointer ${
                      isCurrent
                        ? isStrength
                          ? 'bg-sky-400/15 border-sky-400'
                          : 'bg-emerald-400/15 border-emerald-400'
                        : isDone
                        ? 'bg-emerald-500/10 border-emerald-500/35'
                        : 'bg-[#090e17] border-[#223047]'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg font-mono-num text-xs font-bold flex items-center justify-center shrink-0 ${
                        isCurrent
                          ? isStrength
                            ? 'bg-sky-400 text-slate-950'
                            : 'bg-emerald-400 text-slate-950'
                          : isDone
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-[#172234] text-slate-400'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-400 truncate">
                        {st.phaseShort} · {st.headlineTarget}
                      </div>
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
