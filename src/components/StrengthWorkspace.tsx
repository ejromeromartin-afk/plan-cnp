import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Map as MapIcon,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActiveStrengthSession,
  BodyStatus,
  DayKey,
  SetLogRow,
  StrengthDayId,
  StrengthExerciseRecord,
  StrengthStep,
  StrengthWorkoutPlan,
  WeeklyTrainingDayPlan,
  WorkoutLog,
} from '../types/training';
import { playBeep, unlockAudio, vibratePulse } from '../utils/audioAndWakeLock';
import { TrainingLockScreenController } from '../utils/lockScreenTimer';
import { buildLockScreenTimerSnapshot } from '../utils/seriesTimerClock';
import {
  buildWorkoutSummaryText,
  estimateWorkoutKcal,
  formatClock,
  getTodayISO,
} from '../utils/trainingMath';
import {
  buildRestCountdownCue,
  buildWarmupCountdownCue,
  speakCoachES,
  stopCoachSpeech,
} from '../utils/voiceCoach';
import { DAY_FULL_LABELS } from '../utils/weeklyTrainingPlan';
import warmupImg from '../assets/images/workout_warmup_mobility_1796242748813.jpg';
import cooldownImg from '../assets/images/workout_cooldown_stretch_1796242749497.jpg';
import {
  classifyStrengthStepPhase,
  groupStrengthStepsByPhase,
} from '../utils/runGuidedSteps';
import { ExerciseSvg } from './ExerciseSvg';
import { StrengthPlanEditorModal } from './StrengthPlanEditorModal';
import { WeeklyStrengthTableCard } from './WeeklyTrainingNonGuidedCard';
import { WorkoutStartCountdownModal } from './WorkoutStartCountdownModal';

interface StrengthWorkspaceProps {
  selectedDay: DayKey;
  onSelectDay: (day: DayKey) => void;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  dynamicPlan?: StrengthWorkoutPlan;
  weeklyDayPlan?: WeeklyTrainingDayPlan;
  onRequestEditWeeklyDay?: () => void;
  activeSessions: Record<DayKey, ActiveStrengthSession>;
  strengthProgress: Record<string, StrengthExerciseRecord>;
  currentWeightKg: number;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onUpdateSession: (
    day: DayKey,
    updater: (prev: ActiveStrengthSession) => ActiveStrengthSession
  ) => void;
  onResetSession: (day: DayKey) => void;
  onSavePlan: (day: StrengthDayId, plan: StrengthWorkoutPlan) => Promise<void>;
  onResetPlan: (day: StrengthDayId) => Promise<void>;
  onCompleteSession: (
    logPayload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
    exerciseUpdates: Array<{ exerciseId: string; lastWeightKg: number; lastReps: number }>
  ) => Promise<void>;
  externalStartNonce?: number;
  onConsumeExternalStart?: () => void;
  onToast: (msg: string) => void;
}

const SENSATION_OPTIONS = [
  'Hombro OK',
  'Lumbar OK',
  'Dominadas sólidas',
  'Piernas frescas',
  'Fatiga alta',
];

export const StrengthWorkspace: React.FC<StrengthWorkspaceProps> = ({
  selectedDay,
  onSelectDay,
  strengthPlans,
  dynamicPlan,
  weeklyDayPlan,
  onRequestEditWeeklyDay,
  activeSessions,
  strengthProgress,
  currentWeightKg,
  soundEnabled,
  onToggleSound,
  onUpdateSession,
  onResetSession,
  onSavePlan,
  onResetPlan,
  onCompleteSession,
  externalStartNonce = 0,
  onConsumeExternalStart,
  onToast,
}) => {
  const [mode, setMode] = useState<'overview' | 'guided' | 'summary'>('overview');
  const [mapOpen, setMapOpen] = useState(false);
  const [editingDay, setEditingDay] = useState<StrengthDayId | null>(null);
  const [activeSide, setActiveSide] = useState<'izq' | 'der'>('izq');
  const [activeRound, setActiveRound] = useState(0);
  const [savingSummary, setSavingSummary] = useState(false);

  // Floating rest timer state
  const [restRemaining, setRestRemaining] = useState(0);
  const [restHint, setRestHint] = useState('Respira y suelta hombros');
  const restActive = restRemaining > 0;

  // Work countdown timer state (for timed / timed_sides / circuit plank/farmer)
  const [workTotal, setWorkTotal] = useState(30);
  const [workRemaining, setWorkRemaining] = useState(30);
  const [workRunning, setWorkRunning] = useState(false);

  // Spanish Audio Coach & Spoken Rep Pacer state
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [repPacerRunning, setRepPacerRunning] = useState(false);
  const [repPacerCount, setRepPacerCount] = useState(0);
  const [repPacerTarget, setRepPacerTarget] = useState(10);
  const [repCadenceSec, setRepCadenceSec] = useState<2 | 3 | 4>(3);

  const fallbackPlan =
    selectedDay === 'martes' || selectedDay === 'jueves'
      ? strengthPlans[selectedDay]
      : strengthPlans.martes;
  const workout = dynamicPlan ?? fallbackPlan;
  const session = activeSessions[selectedDay] ?? activeSessions.martes;
  const step: StrengthStep = workout.steps[Math.min(session.stepIdx, Math.max(0, workout.steps.length - 1))];

  const handleOpenEditor = () => {
    if (onRequestEditWeeklyDay) {
      onRequestEditWeeklyDay();
      return;
    }
    if (selectedDay === 'martes' || selectedDay === 'jueves') {
      setEditingDay(selectedDay);
    }
  };

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const voiceRef = useRef(voiceEnabled);
  voiceRef.current = voiceEnabled;

  const strengthLockCtrlRef = useRef<TrainingLockScreenController | null>(null);
  const restTotalRef = useRef<number>(90);
  const restEndsAtRef = useRef<number | null>(null);
  const workEndsAtRef = useRef<number | null>(null);

  useEffect(() => {
    const ctrl = new TrainingLockScreenController();
    strengthLockCtrlRef.current = ctrl;
    return () => {
      stopCoachSpeech();
      ctrl.dispose();
      strengthLockCtrlRef.current = null;
    };
  }, []);

  // Sync work timer & rep pacer when step changes
  useEffect(() => {
    setWorkRunning(false);
    setRepPacerRunning(false);
    setRepPacerCount(0);
    setActiveSide('izq');
    setActiveRound(0);
    if (step.type === 'timed' || step.type === 'timed_sides') {
      const dur = step.duration || 30;
      setWorkTotal(dur);
      setWorkRemaining(dur);
    } else if (step.type === 'circuit') {
      const dur = step.plankSec || 40;
      setWorkTotal(dur);
      setWorkRemaining(dur);
    } else if (step.type === 'sets') {
      setRepPacerTarget(Math.max(1, step.targetReps || 8));
    } else {
      // Try parsing rep count from first metric (e.g., "10 reps", "2×10")
      const match = step.metrics?.[0]?.[0]?.match(/(\d+)\s*$/);
      setRepPacerTarget(match ? Math.max(3, Math.min(30, parseInt(match[1], 10))) : 10);
    }
  }, [step.id, step.type, step.duration, step.plankSec, step.targetReps, step.metrics]);

  // Spoken Rep Counter Pacer interval (1, 2, 3... N)
  useEffect(() => {
    if (!repPacerRunning) return;
    const intervalMs = repCadenceSec * 1000;
    const timer = window.setInterval(() => {
      setRepPacerCount((prev) => {
        const next = prev + 1;
        if (next >= repPacerTarget) {
          setRepPacerRunning(false);
          playBeep(soundRef.current, 1046, 0.22, 0.22);
          vibratePulse([100, 60, 100]);
          speakCoachES(`${next}. Serie completada.`, voiceRef.current, { interrupt: true });
          return next;
        }
        playBeep(soundRef.current, 660, 0.06);
        speakCoachES(String(next), voiceRef.current, { interrupt: true, rate: 1.08 });
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [repPacerRunning, repCadenceSec, repPacerTarget]);

  // Rest countdown interval (drift-free across screen lock + keeps screen awake & lock-screen counter active)
  useEffect(() => {
    if (restRemaining <= 0) {
      restEndsAtRef.current = null;
      if (!workRunning) {
        void strengthLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
      }
      return;
    }

    if (restEndsAtRef.current === null) {
      restTotalRef.current = Math.max(restRemaining, 1);
      restEndsAtRef.current = Date.now() + restRemaining * 1000;
    }
    strengthLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: true,
      lockScreen: true,
    });

    let lastSec = -1;
    const syncRest = (forceNotif = false) => {
      const endsAt = restEndsAtRef.current;
      if (endsAt === null) return;
      const remainingMs = endsAt - Date.now();
      const next = Math.max(0, Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        restEndsAtRef.current = null;
        setRestRemaining(0);
        playBeep(soundRef.current, 1046, 0.25, 0.24);
        vibratePulse([120, 80, 120]);
        const restCue = buildRestCountdownCue(0, restHint);
        if (restCue) {
          speakCoachES(restCue, voiceRef.current, { interrupt: true });
        }
        onToast('Descanso terminado · A por la siguiente serie');
        return;
      }
      if (next !== lastSec || forceNotif) {
        if (next !== lastSec) {
          lastSec = next;
          setRestRemaining(next);
          if (next <= 3 && next > 0) {
            playBeep(soundRef.current, 700, 0.09);
          }
          const restCue = buildRestCountdownCue(next, restHint);
          if (restCue) {
            speakCoachES(restCue, voiceRef.current, { interrupt: next <= 3 });
          }
        }
        strengthLockCtrlRef.current?.syncLivePayload(
          buildLockScreenTimerSnapshot({
            mode: 'strength_rest',
            secondsValue: next,
            totalSeconds: restTotalRef.current,
            label: restHint,
          }),
          { forceNotification: forceNotif, notificationsEnabled: true }
        );
      }
    };

    syncRest(true);
    const timer = window.setInterval(() => syncRest(false), 250);
    const onVis = () => syncRest(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [restRemaining > 0, workRunning, restHint, onToast]);

  // Work countdown interval (Warm-up / Isometric / Plank seconds in Spanish audio, drift-free)
  useEffect(() => {
    if (!workRunning) {
      workEndsAtRef.current = null;
      if (restRemaining <= 0) {
        void strengthLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
      }
      return;
    }

    workEndsAtRef.current = Date.now() + Math.max(1, workRemaining) * 1000;
    strengthLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: true,
      lockScreen: true,
    });

    let lastSec = -1;
    const syncWork = (forceNotif = false) => {
      const endsAt = workEndsAtRef.current;
      if (endsAt === null) return;
      const remainingMs = endsAt - Date.now();
      const next = Math.max(0, Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        workEndsAtRef.current = null;
        setWorkRunning(false);
        playBeep(soundRef.current, 1046, 0.28, 0.24);
        vibratePulse([120, 70, 120]);

        if (step.type === 'timed_sides') {
          onUpdateSession(selectedDay, (curr) => {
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
          if (activeSide === 'izq') {
            speakCoachES('Tiempo. Lado izquierdo listo, cambia al lado derecho.', voiceRef.current);
            onToast('Lado izquierdo listo · Cambia al derecho');
            setActiveSide('der');
            const dur = step.duration || 30;
            setWorkTotal(dur);
            setWorkRemaining(dur);
            return;
          } else {
            speakCoachES('Tiempo. Ejercicio completado en ambos lados.', voiceRef.current);
            onToast('Ejercicio completado en ambos lados');
          }
        } else if (step.type === 'timed') {
          speakCoachES('Tiempo cumplido. Buen trabajo.', voiceRef.current);
          onUpdateSession(selectedDay, (curr) => ({
            ...curr,
            completedSteps: { ...curr.completedSteps, [step.id]: true },
          }));
          onToast('Tiempo cumplido');
        } else {
          speakCoachES('Tiempo de plancha completado.', voiceRef.current);
          onToast('Bloque de tiempo completado');
        }
        setWorkRemaining(0);
        return;
      }

      if (next !== lastSec || forceNotif) {
        if (next !== lastSec) {
          lastSec = next;
          setWorkRemaining(next);
          if (next <= 3 && next > 0) {
            playBeep(soundRef.current, 740, 0.08);
          }
          const secCue = buildWarmupCountdownCue(next);
          if (secCue && next > 0) {
            speakCoachES(secCue, voiceRef.current, { interrupt: next <= 5, rate: 1.08 });
          }
        }
        strengthLockCtrlRef.current?.syncLivePayload(
          buildLockScreenTimerSnapshot({
            mode: 'strength_work',
            secondsValue: next,
            totalSeconds: Math.max(workTotal, 1),
            label: step.title,
          }),
          { forceNotification: forceNotif, notificationsEnabled: true }
        );
      }
    };

    syncWork(true);
    const timer = window.setInterval(() => syncWork(false), 250);
    const onVis = () => syncWork(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [workRunning, restRemaining <= 0, step.id, step.title, step.type, step.duration, workTotal, activeSide, selectedDay, onUpdateSession, onToast]);

  const getSetRows = (targetStep: StrengthStep): SetLogRow[] => {
    const existing = session.logs[targetStep.id];
    if (existing && existing.length === (targetStep.sets || 0)) {
      return existing;
    }
    const prevRec = strengthProgress[targetStep.id];
    const initWeight =
      prevRec && prevRec.lastWeightKg > 0 ? prevRec.lastWeightKg : targetStep.defaultWeight || 0;
    const initReps =
      prevRec && prevRec.lastReps > 0 ? prevRec.lastReps : targetStep.targetReps || 8;
    return Array.from({ length: targetStep.sets || 3 }, () => ({
      weight: initWeight,
      reps: initReps,
      done: false,
    }));
  };

  const [pendingCountdown, setPendingCountdown] = useState<
    | { kind: 'session'; dayId: DayKey; title: string; subtitle: string; startStepIdx?: number }
    | { kind: 'timed'; title: string; subtitle: string; duration: number }
    | null
  >(null);

  const launchStrengthDay = (dayId: DayKey, startStepIdx?: number) => {
    unlockAudio(soundEnabled);
    onSelectDay(dayId);
    onUpdateSession(dayId, (curr) => ({
      ...curr,
      startedAt: curr.startedAt || Date.now(),
      stepIdx: typeof startStepIdx === 'number' ? startStepIdx : curr.stepIdx,
    }));
    setMode('guided');
  };

  const handleStartDay = (dayId: DayKey, startStepIdx?: number) => {
    unlockAudio(soundEnabled);
    const plan =
      dayId === selectedDay
        ? workout
        : dayId === 'martes' || dayId === 'jueves'
        ? strengthPlans[dayId]
        : workout;
    setPendingCountdown({
      kind: 'session',
      dayId,
      title: plan.name,
      subtitle: `${plan.badge} · ${plan.duration}`,
      startStepIdx,
    });
  };

  useEffect(() => {
    if (externalStartNonce > 0) {
      handleStartDay(selectedDay);
      onConsumeExternalStart?.();
    }
  }, [externalStartNonce, selectedDay, onConsumeExternalStart]);

  const handleCountdownComplete = () => {
    const req = pendingCountdown;
    setPendingCountdown(null);
    if (!req) return;
    if (req.kind === 'session') {
      launchStrengthDay(req.dayId, req.startStepIdx);
    } else if (req.kind === 'timed') {
      if (workRemaining <= 0) {
        setWorkTotal(req.duration);
        setWorkRemaining(req.duration);
      }
      setWorkRunning(true);
      const sideTxt =
        step.type === 'timed_sides'
          ? activeSide === 'izq'
            ? 'Lado izquierdo, '
            : 'Lado derecho, '
          : '';
      speakCoachES(
        `${sideTxt}${workRemaining > 0 ? workRemaining : req.duration} segundos. ¡Vamos!`,
        voiceRef.current
      );
    }
  };

  const countdownModalNode = (
    <WorkoutStartCountdownModal
      open={Boolean(pendingCountdown)}
      workoutTitle={pendingCountdown?.title || ''}
      subtitle={pendingCountdown?.subtitle}
      soundEnabled={soundEnabled}
      voiceEnabled={voiceEnabled}
      accent="sky"
      onComplete={handleCountdownComplete}
      onCancel={() => setPendingCountdown(null)}
    />
  );

  const handleGoToStep = (idx: number) => {
    setWorkRunning(false);
    onUpdateSession(selectedDay, (curr) => ({
      ...curr,
      stepIdx: Math.max(0, Math.min(idx, workout.steps.length - 1)),
    }));
    setMode('guided');
    setMapOpen(false);
  };

  const handleNextStep = () => {
    onUpdateSession(selectedDay, (curr) => ({
      ...curr,
      completedSteps: { ...curr.completedSteps, [step.id]: true },
    }));
    if (session.stepIdx < workout.steps.length - 1) {
      handleGoToStep(session.stepIdx + 1);
    } else {
      setWorkRunning(false);
      setRestRemaining(0);
      setMode('summary');
    }
  };

  const handlePrevStep = () => {
    if (session.stepIdx > 0) {
      handleGoToStep(session.stepIdx - 1);
    } else {
      setMode('overview');
    }
  };

  const handleUpdateSetField = (
    targetStep: StrengthStep,
    rowIdx: number,
    field: 'weight' | 'reps',
    value: string
  ) => {
    const base = getSetRows(targetStep);
    const num = value === '' ? '' : Number(value);
    const nextRows = base.map((r, i) => (i === rowIdx ? { ...r, [field]: num } : r));
    onUpdateSession(selectedDay, (curr) => ({
      ...curr,
      logs: { ...curr.logs, [targetStep.id]: nextRows },
    }));
  };

  const handleToggleSetDone = (targetStep: StrengthStep, rowIdx: number) => {
    unlockAudio(soundEnabled);
    const base = getSetRows(targetStep);
    const nowDone = !base[rowIdx].done;
    const nextRows = base.map((row, idx) => {
      if (idx === rowIdx) return { ...row, done: nowDone };
      if (nowDone && targetStep.useWeight && base[rowIdx].weight !== '' && idx > rowIdx && !row.done) {
        return { ...row, weight: base[rowIdx].weight };
      }
      return row;
    });
    const allDone = nextRows.every((r) => r.done);

    onUpdateSession(selectedDay, (curr) => ({
      ...curr,
      logs: { ...curr.logs, [targetStep.id]: nextRows },
      completedSteps: { ...curr.completedSteps, [targetStep.id]: allDone },
    }));

    if (nowDone) {
      playBeep(soundEnabled, 880, 0.09);
      if (!allDone) {
        const restSec = targetStep.rest || 90;
        restTotalRef.current = restSec;
        restEndsAtRef.current = Date.now() + restSec * 1000;
        strengthLockCtrlRef.current?.activateFromUserGesture({
          keepAwake: true,
          lockScreen: true,
        });
        setRestHint(`Siguiente: Serie ${rowIdx + 2}/${nextRows.length}`);
        setRestRemaining(restSec);
      } else {
        restEndsAtRef.current = null;
        setRestRemaining(0);
        onToast('Todas las series completadas');
      }
    }
  };

  const handleToggleCircuitItem = (targetStep: StrengthStep, roundIdx: number, itemIdx: number) => {
    unlockAudio(soundEnabled);
    const prevMap = session.circuit[targetStep.id] || {};
    const key = `${roundIdx}_${itemIdx}`;
    const nextVal = !prevMap[key];
    const nextMap = { ...prevMap, [key]: nextVal };

    const items = targetStep.items || [];
    const rounds = targetStep.rounds || 3;
    const roundDone = items.every((_, i) => nextMap[`${roundIdx}_${i}`]);
    const allDone = Array.from({ length: rounds }, (_, r) =>
      items.every((_, i) => nextMap[`${r}_${i}`])
    ).every(Boolean);

    onUpdateSession(selectedDay, (curr) => ({
      ...curr,
      circuit: { ...curr.circuit, [targetStep.id]: nextMap },
      completedSteps: { ...curr.completedSteps, [targetStep.id]: allDone },
    }));

    if (nextVal) playBeep(soundEnabled, 820, 0.08);
    if (roundDone && !allDone && roundIdx < rounds - 1) {
      const restSec = targetStep.rest || 90;
      restTotalRef.current = restSec;
      restEndsAtRef.current = Date.now() + restSec * 1000;
      strengthLockCtrlRef.current?.activateFromUserGesture({
        keepAwake: true,
        lockScreen: true,
      });
      setRestHint(`Descanso tras Vuelta ${roundIdx + 1}/${rounds}`);
      setRestRemaining(restSec);
      setActiveRound(roundIdx + 1);
    } else if (allDone) {
      restEndsAtRef.current = null;
      setRestRemaining(0);
      onToast('Circuito de 3 vueltas completado');
    }
  };

  const summaryStats = useMemo(() => {
    let totalPullups = 0;
    let totalSets = 0;
    const notesParts: string[] = [];
    const exerciseUpdates: Array<{ exerciseId: string; lastWeightKg: number; lastReps: number }> = [];

    workout.steps.forEach((st) => {
      if (st.type === 'sets') {
        const rows = session.logs[st.id] || [];
        const done = rows.filter((r) => r.done);
        if (done.length > 0) {
          totalSets += done.length;
          const last = done[done.length - 1];
          exerciseUpdates.push({
            exerciseId: st.id,
            lastWeightKg: Number(last.weight) || 0,
            lastReps: Number(last.reps) || 0,
          });
          if (st.isPullup) {
            const sumReps = done.reduce((acc, r) => acc + (Number(r.reps) || 0), 0);
            totalPullups += sumReps;
            notesParts.push(
              `${st.title.replace(/^\d+\.º\s*/, '')}: ${done.map((r) => r.reps).join('-')} (${sumReps})`
            );
          } else {
            const maxW = Math.max(...done.map((r) => Number(r.weight) || 0));
            notesParts.push(
              `${st.title.replace(/^\d+\.º\s*/, '')}: ${done.length}s @ ${maxW} kg`
            );
          }
        }
      } else if (st.type === 'circuit') {
        const cMap = session.circuit[st.id] || {};
        const rounds = st.rounds || 3;
        const items = st.items || [];
        let completedRounds = 0;
        for (let r = 0; r < rounds; r++) {
          if (items.every((_, i) => cMap[`${r}_${i}`])) completedRounds++;
        }
        if (completedRounds > 0) {
          notesParts.push(`Circuito: ${completedRounds}/${rounds} vueltas`);
        }
      }
    });

    const durationMin = session.startedAt
      ? Math.max(10, Math.round((Date.now() - session.startedAt) / 60000))
      : 55;
    const kcal = estimateWorkoutKcal({
      modality: 'strength',
      weightKg: currentWeightKg,
      durationMin,
    });

    const draftLog: WorkoutLog = {
      id: 'preview',
      userId: 'local',
      date: getTodayISO(),
      dayKey: selectedDay,
      modality: 'strength',
      title: `${workout.shortName} · ${workout.name}`,
      location: workout.location,
      durationMin,
      estimatedKcalBurn: kcal,
      distanceKm: 0,
      avgPaceSecPerKm: 0,
      cadenceSpm: 0,
      avgHr: 0,
      splits: [],
      pullupsTotal: totalPullups,
      totalSets,
      effortRpe: 8,
      shoulderStatus: session.shoulderStatus,
      lumbarStatus: session.lumbarStatus,
      sensations: session.sensations,
      notes: notesParts.join(' · ') || 'Sesión guiada de fuerza completada.',
      source: 'guided',
    };

    return { totalPullups, totalSets, durationMin, kcal, draftLog, exerciseUpdates };
  }, [workout, session, currentWeightKg, selectedDay]);

  const handleSaveCompletedSession = async () => {
    setSavingSummary(true);
    try {
      const { id: _id, userId: _uid, ...payload } = summaryStats.draftLog;
      await onCompleteSession(payload, summaryStats.exerciseUpdates);
      onResetSession(selectedDay);
      setMode('overview');
      onToast('Sesión guardada y sincronizada');
    } finally {
      setSavingSummary(false);
    }
  };

  const handleCopySummary = () => {
    const text = buildWorkoutSummaryText(summaryStats.draftLog);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => onToast('Resumen copiado al portapapeles'));
    } else {
      onToast('Copia manual desde el recuadro de resumen');
    }
  };

  // ==================== OVERVIEW MODE ====================
  const strengthPhaseGroups = useMemo(
    () => groupStrengthStepsByPhase(workout.steps),
    [workout.steps]
  );

  if (mode === 'overview') {
    const doneCount = Object.values(session.completedSteps).filter(Boolean).length;
    const pct = Math.min(100, Math.round((doneCount / Math.max(1, workout.steps.length)) * 100));
    const isStarted = doneCount > 0 || session.stepIdx > 0;
    const isMartes = selectedDay === 'martes';

    return (
      <div className="space-y-5">
        {countdownModalNode}

        {/* Active Strength Session Header Card */}
        <section className="rounded-2xl bg-[#111927] border border-sky-400/35 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`font-bold ${isMartes ? 'text-sky-400' : 'text-emerald-400'}`}>
                  {workout.badge} · {workout.duration}
                </span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-300">{workout.location}</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight">
                {workout.name}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
                {workout.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleStartDay(selectedDay)}
                className={`min-h-[48px] px-5 rounded-xl font-bold text-sm text-slate-950 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  isMartes ? 'bg-sky-400 hover:bg-sky-300' : 'bg-emerald-400 hover:bg-emerald-300'
                }`}
              >
                <Play className="w-4 h-4 fill-current" />
                {isStarted
                  ? `Continuar entrenamiento (${doneCount}/${workout.steps.length})`
                  : 'Iniciar entrenamiento'}
              </button>
              <button
                type="button"
                data-testid="edit-weekly-day-btn"
                onClick={handleOpenEditor}
                aria-label={`Editar rutina de ${DAY_FULL_LABELS[selectedDay]}`}
                className="min-h-[48px] px-3.5 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-sky-400" />
                Editar
              </button>
              {isStarted && (
                <button
                  type="button"
                  onClick={() => {
                    onResetSession(selectedDay);
                    onToast(`Sesión de ${DAY_FULL_LABELS[selectedDay]} reiniciada`);
                  }}
                  className="min-h-[48px] px-3.5 rounded-xl bg-[#172234] border border-[#223047] text-slate-300 hover:text-white text-xs font-medium cursor-pointer"
                >
                  Reiniciar
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">{workout.highlights.join(' · ')}</span>
              <span className="font-mono-num font-bold text-white">
                {doneCount}/{workout.steps.length} pasos ({pct}%)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isMartes ? 'bg-sky-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </section>

        {/* Full Visual Blueprint: Calentamiento, Estiramiento, Entrene y Enfriamiento */}
        <div className="space-y-4">
          {strengthPhaseGroups.map((group) => {
            const phaseBannerImg =
              group.key === 'calentamiento' || group.key === 'estiramiento'
                ? warmupImg
                : group.key === 'enfriamiento'
                ? cooldownImg
                : null;
            const toneBadge =
              group.tone === 'amber'
                ? 'text-amber-300 border-amber-400/35 bg-amber-500/10'
                : group.tone === 'emerald'
                ? 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10'
                : 'text-sky-300 border-sky-400/35 bg-sky-500/10';

            return (
              <section
                key={group.key}
                className="rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden"
              >
                <div className="relative flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0d1523]">
                  {phaseBannerImg && (
                    <img
                      src={phaseBannerImg}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover opacity-20 pointer-events-none"
                    />
                  )}
                  <div className="relative flex items-center gap-2.5">
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg border ${toneBadge}`}
                    >
                      {group.label}
                    </span>
                  </div>
                  <span className="relative font-mono-num text-xs font-semibold text-slate-300">
                    {group.items.length} {group.items.length === 1 ? 'ejercicio' : 'ejercicios'}
                  </span>
                </div>

                <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {group.items.map(({ step: st, index }) => {
                    const isDone = Boolean(session.completedSteps[st.id]);
                    const primaryMetric = st.metrics[0];
                    const secondaryMetric = st.metrics[1];

                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => handleStartDay(selectedDay, index)}
                        className={`text-left rounded-xl border p-3 flex items-center gap-3.5 transition-colors cursor-pointer group ${
                          isDone
                            ? 'bg-emerald-500/10 border-emerald-500/40'
                            : 'bg-[#090e17] border-[#223047] hover:border-sky-400/60'
                        }`}
                      >
                        <div className="w-20 h-16 rounded-lg bg-[#111927] border border-[#223047] p-1 flex items-center justify-center shrink-0 overflow-hidden">
                          <ExerciseSvg name={st.svg} compact />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-num text-[11px] font-bold text-slate-400">
                              {isDone ? '✓' : `${index + 1}.`}
                            </span>
                            <h3 className="text-sm font-bold text-white truncate group-hover:text-sky-300 transition-colors">
                              {st.title.replace(/^\d+(?:\.º|\.)\s*/, '')}
                            </h3>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {primaryMetric && (
                              <span className="font-mono-num font-bold px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 border border-sky-400/25">
                                {primaryMetric[0]} · {primaryMetric[1]}
                              </span>
                            )}
                            {secondaryMetric && (
                              <span className="font-mono-num text-slate-400">
                                {secondaryMetric[0]} {secondaryMetric[1]}
                              </span>
                            )}
                          </div>
                        </div>

                        <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-sky-300 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex items-start gap-3.5">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-sm text-slate-300 leading-relaxed">
            <p className="font-semibold text-amber-300">
              Regla médica activa · Hombro derecho (Infraespinoso) & Lumbar McGill
            </p>
            <p className="text-slate-400">
              Activación obligatoria antes de colgarse de la barra. Pulsa <strong className="text-slate-200">Iniciar entrenamiento</strong> o toca cualquier ejercicio para entrar en la guía paso a paso con imágenes, repeticiones y descansos.
            </p>
          </div>
        </section>

        {weeklyDayPlan && weeklyDayPlan.ejercicios.length > 0 && (
          <WeeklyStrengthTableCard
            dayKey={selectedDay}
            dayPlan={weeklyDayPlan}
            onEditDay={handleOpenEditor}
          />
        )}

        {editingDay && (
          <StrengthPlanEditorModal
            plan={strengthPlans[editingDay]}
            onSave={async (nextPlan) => {
              await onSavePlan(editingDay, nextPlan);
              onToast(`Rutina de ${editingDay === 'martes' ? 'Martes' : 'Jueves'} actualizada`);
            }}
            onResetDefault={async () => {
              await onResetPlan(editingDay);
              onToast(`Rutina base de ${editingDay === 'martes' ? 'Martes' : 'Jueves'} restaurada`);
            }}
            onClose={() => setEditingDay(null)}
          />
        )}
      </div>
    );
  }

  // ==================== SUMMARY MODE ====================
  if (mode === 'summary') {
    const summaryText = buildWorkoutSummaryText(summaryStats.draftLog);
    const statusChoices: Array<{ value: BodyStatus; label: string }> = [
      { value: 'ok', label: 'Sin molestias (OK)' },
      { value: 'caution', label: 'Tensión leve' },
      { value: 'pain', label: 'Dolor > 2/10' },
    ];

    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMode('guided')}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" /> Volver al último paso
          </button>
          <span className="text-xs font-semibold text-emerald-400">Sesión completada</span>
        </div>

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-6 space-y-6">
          <div>
            <h1 className="font-display text-3xl font-bold text-white">
              Resumen · {workout.shortName}
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Al guardar, se actualiza tu historial CNP, tus pesos de la próxima semana y el gasto calórico para la App de Nutrición.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 border-y border-[#223047] py-4 text-center">
            <div>
              <div className="font-mono-num text-2xl font-bold text-emerald-400">
                {summaryStats.totalPullups}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">Dominadas</div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-bold text-white">
                {summaryStats.totalSets}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">Series Fuerza</div>
            </div>
            <div>
              <div className="font-mono-num text-2xl font-bold text-sky-400">
                ~{summaryStats.kcal}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">kcal · {summaryStats.durationMin} min</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">
                Hombro / Infraespinoso derecho
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {statusChoices.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      onUpdateSession(selectedDay, (curr) => ({
                        ...curr,
                        shoulderStatus: opt.value,
                      }))
                    }
                    className={`min-h-[40px] px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      session.shoulderStatus === opt.value
                        ? opt.value === 'ok'
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                          : opt.value === 'caution'
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                          : 'bg-rose-500/20 border-rose-400 text-rose-300'
                        : 'bg-[#090e17] border-[#223047] text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">Zona Lumbar</label>
              <div className="grid grid-cols-3 gap-1.5">
                {statusChoices.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      onUpdateSession(selectedDay, (curr) => ({
                        ...curr,
                        lumbarStatus: opt.value,
                      }))
                    }
                    className={`min-h-[40px] px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      session.lumbarStatus === opt.value
                        ? opt.value === 'ok'
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                          : opt.value === 'caution'
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                          : 'bg-rose-500/20 border-rose-400 text-rose-300'
                        : 'bg-[#090e17] border-[#223047] text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-300">Sensaciones de hoy</p>
            <div className="flex flex-wrap gap-2">
              {SENSATION_OPTIONS.map((tag) => {
                const active = session.sensations.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      onUpdateSession(selectedDay, (curr) => ({
                        ...curr,
                        sensations: active
                          ? curr.sensations.filter((s) => s !== tag)
                          : [...curr.sensations, tag],
                      }))
                    }
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400/70 text-emerald-300'
                        : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {active ? '✓ ' : ''}
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <pre className="rounded-xl bg-[#090e17] border border-[#223047] p-4 text-xs font-mono text-slate-300 whitespace-pre-wrap leading-relaxed">
            {summaryText}
          </pre>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={handleSaveCompletedSession}
              disabled={savingSummary}
              className="flex-1 min-h-[48px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {savingSummary ? 'Guardando...' : 'Guardar en historial y sincronizar'}
            </button>
            <button
              type="button"
              onClick={handleCopySummary}
              className="min-h-[48px] px-5 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 hover:text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Copy className="w-4 h-4" /> Copiar resumen
            </button>
          </div>
        </section>
      </div>
    );
  }

  // ==================== GUIDED STEP MODE ====================
  const stepPct = Math.round(((session.stepIdx + 1) / workout.steps.length) * 100);
  const sideLogs = session.sideLogs[step.id] || {};
  const circ = 2 * Math.PI * 58;
  const ringOffset = circ * (1 - (workTotal > 0 ? workRemaining / workTotal : 0));

  return (
    <div className={`max-w-3xl mx-auto space-y-5 transition-[padding] ${restActive ? 'pb-44 lg:pb-32' : 'pb-24 lg:pb-12'}`}>
      {countdownModalNode}
      {/* Compact Session Controls */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setMode('overview')}
          className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" /> {workout.shortName}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenEditor}
            aria-label="Editar ejercicios de esta sesión"
            className="min-h-[44px] px-3 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline">Editar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) stopCoachSpeech();
              else speakCoachES(`Coach de voz activo. ${step.title}.`, true);
            }}
            aria-label={voiceEnabled ? 'Desactivar voz guía' : 'Activar voz guía'}
            className={`min-h-[44px] px-3 rounded-xl border inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
              voiceEnabled
                ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                : 'bg-[#111927] border-[#223047] text-slate-400'
            }`}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span className="hidden sm:inline">{voiceEnabled ? 'Voz ON' : 'Voz OFF'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Silenciar pitidos' : 'Activar pitidos'}
            className="min-h-[44px] px-3 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-sky-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
            <span className="hidden sm:inline">{soundEnabled ? 'Pitidos' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMapOpen(true)}
            className="min-h-[44px] px-3 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <MapIcon className="w-4 h-4 text-sky-400" />
            <span>Mapa ({session.stepIdx + 1}/{workout.steps.length})</span>
          </button>
        </div>
      </div>

      {/* Phase Stepper Bar */}
      <nav
        aria-label="Fases de la sesión de fuerza"
        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
      >
        {strengthPhaseGroups.map((group) => {
          const activePhaseKey = classifyStrengthStepPhase(step);
          const isCurrent = activePhaseKey === group.key;
          const allDone = group.items.every((it) => session.completedSteps[it.step.id]);
          const shortTitle =
            group.key === 'calentamiento'
              ? 'Calentamiento'
              : group.key === 'estiramiento'
              ? 'Estiramiento'
              : group.key === 'enfriamiento'
              ? 'Enfriamiento'
              : 'Entrene';
          return (
            <button
              key={group.key}
              type="button"
              onClick={() => handleGoToStep(group.items[0].index)}
              className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer truncate ${
                isCurrent
                  ? group.tone === 'amber'
                    ? 'bg-amber-400/15 border-amber-400 text-amber-300'
                    : group.tone === 'emerald'
                    ? 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                    : 'bg-sky-400/15 border-sky-400 text-sky-300'
                  : allDone
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                  : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              {allDone ? '✓ ' : ''}
              {shortTitle}
            </button>
          );
        })}
      </nav>

      {/* Progress Strip */}
      <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            selectedDay === 'martes' ? 'bg-sky-400' : 'bg-emerald-400'
          }`}
          style={{ width: `${stepPct}%` }}
        />
      </div>

      {/* Main Step Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Visual + Cues Column */}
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
              {step.phase}
            </p>
            <h1 className="font-display text-3xl font-bold text-white mt-1 leading-tight">
              {step.title}
            </h1>
            <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">{step.subtitle}</p>
          </div>

          <div className="rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden">
            {(() => {
              const phaseKey = classifyStrengthStepPhase(step);
              const banner =
                phaseKey === 'calentamiento' || phaseKey === 'estiramiento'
                  ? warmupImg
                  : phaseKey === 'enfriamiento'
                  ? cooldownImg
                  : null;
              return banner ? (
                <div className="relative h-24 w-full border-b border-[#223047] overflow-hidden">
                  <img
                    src={banner}
                    alt={step.phase}
                    className="w-full h-full object-cover opacity-80"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#111927] via-transparent to-transparent" />
                </div>
              ) : null;
            })()}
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

        {/* Interactive Logging / Timer Column */}
        <div className="lg:col-span-7 space-y-4">
          {step.type === 'sets' && (() => {
            const rows = getSetRows(step);
            const prev = strengthProgress[step.id];
            const prevHint = prev
              ? step.useWeight
                ? `Última sesión: ${prev.lastWeightKg} kg × ${prev.lastReps} reps`
                : `Última sesión: ${prev.lastReps} reps`
              : step.useWeight
              ? 'Ajusta kg y marca ✓ al acabar cada serie'
              : 'Anota reps limpias y marca ✓ para lanzar descanso';

            return (
              <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-300">Registro de series</span>
                  <span className="text-sky-400 font-medium">{prevHint}</span>
                </div>

                <div className="space-y-2.5">
                  {rows.map((row, idx) => (
                    <div
                      key={idx}
                      className={`grid items-center gap-2.5 rounded-xl border p-2.5 transition-colors ${
                        step.useWeight
                          ? 'grid-cols-[44px_1fr_1fr_48px]'
                          : 'grid-cols-[52px_1fr_48px]'
                      } ${
                        row.done
                          ? 'bg-emerald-500/10 border-emerald-500/40'
                          : 'bg-[#090e17] border-[#223047]'
                      }`}
                    >
                      <span
                        className={`font-mono-num text-xs font-bold text-center ${
                          row.done ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        S{idx + 1}
                      </span>

                      {step.useWeight && (
                        <label className="flex items-center bg-[#111927] border border-[#223047] rounded-lg px-2.5 h-11">
                          <span className="sr-only">Peso Serie {idx + 1} en kg</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            min="0"
                            value={row.weight}
                            onChange={(e) =>
                              handleUpdateSetField(step, idx, 'weight', e.target.value)
                            }
                            className="w-full bg-transparent text-center font-mono-num text-sm font-bold text-white outline-none"
                          />
                          <span className="text-xs text-slate-400 ml-1">kg</span>
                        </label>
                      )}

                      <label className="flex items-center bg-[#111927] border border-[#223047] rounded-lg px-2.5 h-11">
                        <span className="sr-only">Repeticiones Serie {idx + 1}</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          value={row.reps}
                          onChange={(e) => handleUpdateSetField(step, idx, 'reps', e.target.value)}
                          className="w-full bg-transparent text-center font-mono-num text-sm font-bold text-white outline-none"
                        />
                        <span className="text-xs text-slate-400 ml-1">reps</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => handleToggleSetDone(step, idx)}
                        aria-label={`Marcar serie ${idx + 1} completada`}
                        className={`w-11 h-11 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                          row.done
                            ? 'bg-emerald-400 text-slate-950'
                            : 'bg-[#172234] border border-[#223047] text-slate-400 hover:text-white'
                        }`}
                      >
                        <Check className="w-5 h-5" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          {(step.type === 'timed' || step.type === 'timed_sides') && (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 text-center space-y-4">
              {step.type === 'timed_sides' && (
                <div className="grid grid-cols-2 gap-2 max-w-xs mx-auto">
                  {(['izq', 'der'] as const).map((side) => {
                    const isDone = Boolean(sideLogs[side]);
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
                            ? 'bg-sky-400/15 border-sky-400 text-sky-300'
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
                    stroke={selectedDay === 'martes' ? '#38bdf8' : '#10b981'}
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
                    {workRemaining}s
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
                      playBeep(soundEnabled, 520, 0.08);
                      stopCoachSpeech();
                    } else {
                      if (workRemaining <= 0) {
                        setWorkTotal(dur);
                        setWorkRemaining(dur);
                      }
                      const sideTxt =
                        step.type === 'timed_sides'
                          ? activeSide === 'izq'
                            ? 'Lado izquierdo'
                            : 'Lado derecho'
                          : step.timerLabel || 'Temporizador';
                      setPendingCountdown({
                        kind: 'timed',
                        title: step.title,
                        subtitle: `${sideTxt} · ${workRemaining > 0 ? workRemaining : dur} s`,
                        duration: dur,
                      });
                    }
                  }}
                  className="min-h-[44px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  {workRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {workRunning ? 'Pausar' : 'Iniciar'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWorkRunning(false);
                    const d = step.duration || 30;
                    setWorkTotal(d);
                    setWorkRemaining(d);
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" /> Reiniciar
                </button>
              </div>
            </section>
          )}

          {step.type === 'circuit' && (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: step.rounds || 3 }, (_, r) => {
                  const cMap = session.circuit[step.id] || {};
                  const rDone = (step.items || []).every((_, i) => cMap[`${r}_${i}`]);
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setActiveRound(r)}
                      className={`min-h-[42px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        activeRound === r
                          ? 'bg-sky-400/15 border-sky-400 text-sky-300'
                          : rDone
                          ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                          : 'bg-[#090e17] border-[#223047] text-slate-400'
                      }`}
                    >
                      {rDone ? '✓ ' : ''}Vuelta {r + 1}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2.5">
                {(step.items || []).map((item, idx) => {
                  const done = Boolean(session.circuit[step.id]?.[`${activeRound}_${idx}`]);
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => handleToggleCircuitItem(step, activeRound, idx)}
                      className={`w-full text-left flex items-center gap-3 p-3.5 rounded-xl border transition-colors cursor-pointer ${
                        done
                          ? 'bg-emerald-500/10 border-emerald-500/40'
                          : 'bg-[#090e17] border-[#223047] hover:border-slate-600'
                      }`}
                    >
                      <span className="w-9 h-9 rounded-lg bg-[#172234] text-sky-400 font-mono-num text-xs font-bold flex items-center justify-center shrink-0">
                        {item.code}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-white">{item.name}</div>
                        <div className="text-xs text-slate-400 mt-0.5">{item.desc}</div>
                      </div>
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          done
                            ? 'bg-emerald-400 text-slate-950'
                            : 'bg-[#172234] border border-[#223047] text-slate-400'
                        }`}
                      >
                        <Check className="w-4 h-4" />
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[#223047] flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-slate-300">
                    {step.timerCustomLabel || 'Plancha Abdominal'}
                  </p>
                  <p className="font-mono-num text-xl font-bold text-white">{workRemaining}s</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudio(soundEnabled);
                      if (workRemaining <= 0) {
                        const d = step.plankSec || 40;
                        setWorkTotal(d);
                        setWorkRemaining(d);
                      }
                      setWorkRunning((r) => !r);
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-sky-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {workRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {workRunning ? 'Pausar' : 'Iniciar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkRunning(false);
                      const d = step.plankSec || 40;
                      setWorkTotal(d);
                      setWorkRemaining(d);
                    }}
                    aria-label="Reiniciar cronómetro del circuito"
                    className="min-h-[42px] px-3 rounded-xl bg-[#172234] border border-[#223047] text-slate-300 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Spoken Audio Rep Counter for Sets & Warmup Drills */}
          {(step.type === 'sets' || step.type === 'drill') && (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Contador de repeticiones por voz</span>
                </div>
                <p className="text-xs text-slate-400">
                  {repPacerRunning
                    ? `Contando en audio: ${repPacerCount} / ${repPacerTarget} reps (${repCadenceSec}s por rep)`
                    : `Objetivo ${repPacerTarget} reps · Cadencia ${repCadenceSec}s por repetición`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-[#090e17] border border-[#223047] p-0.5 text-[11px]">
                  {([2, 3, 4] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setRepCadenceSec(sec)}
                      className={`px-2 py-1 rounded-md font-mono-num font-bold cursor-pointer ${
                        repCadenceSec === sec
                          ? 'bg-sky-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={50}
                  aria-label="Repeticiones a contar en audio"
                  value={repPacerTarget}
                  onChange={(e) =>
                    setRepPacerTarget(Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 1)))
                  }
                  className="w-14 min-h-[36px] rounded-lg bg-[#090e17] border border-[#223047] text-center font-mono-num text-xs font-bold text-white outline-none focus:border-emerald-400"
                />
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
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                    repPacerRunning
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                  }`}
                >
                  {repPacerRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {repPacerRunning ? `Parar (${repPacerCount}/${repPacerTarget})` : 'Contar reps'}
                </button>
              </div>
            </section>
          )}

          {/* Execution & Safety Guidance */}
          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-sky-400">Ejecución clave</p>
            <p className="text-sm text-slate-200 leading-relaxed">{step.cue}</p>
          </div>

          {step.safety && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-3">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-amber-300">
                  Protección Hombro Derecho / Lumbar
                </p>
                <p className="text-sm text-amber-100/90 leading-relaxed">{step.safety}</p>
              </div>
            </div>
          )}

          {/* Step Navigation Controls */}
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handlePrevStep}
              className="min-h-[48px] px-5 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              {session.stepIdx === 0 ? 'Inicio' : 'Atrás'}
            </button>
            <button
              type="button"
              onClick={handleNextStep}
              className="flex-1 min-h-[48px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {session.stepIdx === workout.steps.length - 1 ? (
                <>
                  Terminar sesión <Check className="w-4 h-4" />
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

      {/* Floating Rest Timer Bar */}
      {restActive && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-4 right-4 bottom-20 lg:bottom-6 max-w-xl mx-auto z-40 rounded-2xl bg-[#132240] border border-sky-400/70 px-4 py-3 shadow-2xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <span className="font-mono-num text-2xl font-bold text-sky-300 min-w-[68px]">
              {formatClock(restRemaining)}
            </span>
            <div>
              <p className="text-xs font-semibold text-sky-200">Descanso activo</p>
              <p className="text-xs text-slate-300">{restHint}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setRestRemaining((r) => {
                  const next = Math.max(5, r - 15);
                  restEndsAtRef.current = Date.now() + next * 1000;
                  return next;
                })
              }
              className="min-h-[38px] px-2.5 rounded-lg bg-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              -15s
            </button>
            <button
              type="button"
              onClick={() =>
                setRestRemaining((r) => {
                  const next = r + 15;
                  restTotalRef.current = Math.max(restTotalRef.current, next);
                  restEndsAtRef.current = Date.now() + next * 1000;
                  return next;
                })
              }
              className="min-h-[38px] px-2.5 rounded-lg bg-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              +15s
            </button>
            <button
              type="button"
              onClick={() => {
                restEndsAtRef.current = null;
                setRestRemaining(0);
              }}
              className="min-h-[38px] px-3 rounded-lg bg-sky-400 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Listo
            </button>
          </div>
        </div>
      )}

      {/* Session Map Bottom Sheet Modal */}
      {mapOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setMapOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mapa de la sesión"
            className="w-full max-w-lg max-h-[82vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-white">Mapa de la sesión</h2>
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
              {workout.steps.map((st, idx) => {
                const done = Boolean(session.completedSteps[st.id]);
                const current = session.stepIdx === idx;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleGoToStep(idx)}
                    className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                      current
                        ? 'bg-sky-400/15 border-sky-400'
                        : done
                        ? 'bg-emerald-500/10 border-emerald-500/30'
                        : 'bg-[#090e17] border-[#223047] hover:border-slate-600'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg font-mono-num text-xs font-bold flex items-center justify-center shrink-0 ${
                        current
                          ? 'bg-sky-400 text-slate-950'
                          : done
                          ? 'bg-emerald-400 text-slate-950'
                          : 'bg-[#172234] text-slate-400'
                      }`}
                    >
                      {done ? '✓' : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-400 truncate">{st.phase}</div>
                      <div className="text-sm font-semibold text-white truncate">{st.title}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {editingDay && (
        <StrengthPlanEditorModal
          plan={strengthPlans[editingDay]}
          onSave={async (nextPlan) => {
            await onSavePlan(editingDay, nextPlan);
            onToast(`Rutina de ${editingDay === 'martes' ? 'Martes' : 'Jueves'} actualizada`);
          }}
          onResetDefault={async () => {
            await onResetPlan(editingDay);
            onToast(`Rutina base de ${editingDay === 'martes' ? 'Martes' : 'Jueves'} restaurada`);
          }}
          onClose={() => setEditingDay(null)}
        />
      )}
    </div>
  );
};
