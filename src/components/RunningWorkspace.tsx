import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Camera,
  Check,
  ChevronRight,
  Flame,
  Flag,
  Gauge,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sun,
  Timer,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import runTrackImg from '../assets/images/workout_running_track_1796242749170.jpg';
import type {
  BodyStatus,
  DayKey,
  ParsedAppleRun,
  RunDayId,
  RunWorkoutPlan,
  WeeklyTrainingDayPlan,
  WorkoutLog,
} from '../types/training';
import {
  compressScreenshotFile,
  playBeep,
  requestScreenWakeLock,
  unlockAudio,
  vibratePulse,
  type WakeLockController,
} from '../utils/audioAndWakeLock';
import { parseApiJsonSafely } from '../utils/workoutScreenshotParser';
import {
  ACTIVE_SERIES_TIMER_STORAGE_KEY,
  buildLockScreenTimerSnapshot,
  computeIntervalClockState,
  parseActiveSeriesSession,
  serializeActiveSeriesSession,
} from '../utils/seriesTimerClock';
import {
  TrainingLockScreenController,
  type LockScreenSessionStatus,
} from '../utils/lockScreenTimer';
import {
  acceptGpsPositionDelta,
  buildSeriesTargetPaceBand,
  evaluate100mSplit,
  evaluatePaceZone,
  formatSecPerKmShort,
  formatTargetPaceBandLabel,
  GPS_TARGET_PRESETS,
  parseTargetPaceBandSecPerKm,
  shiftTargetPaceBand,
  type Gps100mSplitEntry,
  type TargetPaceBand,
} from '../utils/gpsPace100m';
import { formatShortRest } from '../utils/planUtils';
import {
  buildRunGuidedSteps,
  groupRunStepsByPhase,
} from '../utils/runGuidedSteps';
import {
  calculatePaceSecPerKm,
  estimateWorkoutKcal,
  formatClock,
  formatPace,
  getDayKeyFromDate,
  getTodayISO,
  haversineDistanceKm,
  parseDurationToSeconds,
} from '../utils/trainingMath';
import {
  buildIntervalRepFeedback,
  buildPaceTrendAnnouncement,
  buildRestCountdownCue,
  buildRollingPaceCheckAnnouncement,
  speakCoachES,
  stopCoachSpeech,
  type PaceTrend,
} from '../utils/voiceCoach';
import {
  classifyGpsAccuracy,
  computeSpeedKmh,
  computeTargetProgressPct,
  evaluateSplitStatus,
  formatSplitSeconds,
  type GpsSplitEntry,
} from '../utils/countdown';
import { ExerciseSvg } from './ExerciseSvg';
import {
  PostWorkoutCheckInModal,
  type PostWorkoutCheckInResult,
} from './PostWorkoutCheckInModal';
import { RunGuidedPlayer } from './RunGuidedPlayer';
import { RunPlanEditorModal } from './RunPlanEditorModal';
import { WorkoutStartCountdownModal } from './WorkoutStartCountdownModal';

interface RunningWorkspaceProps {
  selectedRunDay: DayKey;
  onSelectRunDay: (day: DayKey) => void;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  dynamicPlan?: RunWorkoutPlan;
  weeklyDayPlan?: WeeklyTrainingDayPlan;
  onRequestEditWeeklyDay?: () => void;
  currentWeightKg: number;
  soundEnabled: boolean;
  onSaveRunPlan: (day: RunDayId, plan: RunWorkoutPlan) => Promise<void>;
  onResetRunPlan: (day: RunDayId) => Promise<void>;
  onSaveRun: (
    payload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  externalStartNonce?: number;
  onConsumeExternalStart?: () => void;
  onToast: (msg: string) => void;
}

type RunToolMode = 'intervals' | 'gps' | 'apple_ai' | 'manual';

export const RunningWorkspace: React.FC<RunningWorkspaceProps> = ({
  selectedRunDay,
  onSelectRunDay: _onSelectRunDay,
  runPlans,
  dynamicPlan,
  weeklyDayPlan,
  onRequestEditWeeklyDay,
  currentWeightKg,
  soundEnabled,
  onSaveRunPlan,
  onResetRunPlan,
  onSaveRun,
  externalStartNonce = 0,
  onConsumeExternalStart,
  onToast,
}) => {
  const fallbackRunPlan =
    selectedRunDay === 'lunes' || selectedRunDay === 'miercoles' || selectedRunDay === 'viernes'
      ? runPlans[selectedRunDay]
      : runPlans.lunes;
  const plan = dynamicPlan ?? fallbackRunPlan;
  const guidedSteps = useMemo(() => buildRunGuidedSteps(plan), [plan]);
  const guidedPhaseGroups = useMemo(() => groupRunStepsByPhase(guidedSteps), [guidedSteps]);

  const [guidedMode, setGuidedMode] = useState(false);
  const [guidedInitialStep, setGuidedInitialStep] = useState(0);
  const [editingRun, setEditingRun] = useState(false);
  const [toolMode, setToolMode] = useState<RunToolMode>(
    plan.isInterval ? 'intervals' : 'apple_ai'
  );

  // Switch default tool smartly when switching day and exit guided mode if day changes
  useEffect(() => {
    setGuidedMode(false);
    if (plan.isInterval) {
      setToolMode('intervals');
    }
  }, [selectedRunDay, plan.isInterval]);

  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [lastVoiceCue, setLastVoiceCue] = useState<{ text: string; trend?: PaceTrend } | null>(null);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const voiceRef = useRef(voiceEnabled);
  voiceRef.current = voiceEnabled;

  const announceVoice = (text: string, trend?: PaceTrend, interrupt = true) => {
    setLastVoiceCue({ text, trend });
    speakCoachES(text, voiceRef.current, { interrupt });
  };

  useEffect(() => {
    return () => stopCoachSpeech();
  }, []);

  // -------------------- 1. INTERVALS INTERACTIVE STATE --------------------
  const intervalConfigPlan = plan.isInterval ? plan : runPlans.miercoles;
  const totalReps = intervalConfigPlan.intervalReps || 6;
  const intervalDistM = intervalConfigPlan.intervalDistanceM || 400;
  const targetMinSec = intervalConfigPlan.intervalTargetSecMin || 100;
  const targetMaxSec = intervalConfigPlan.intervalTargetSecMax || 105;
  const targetRest = intervalConfigPlan.intervalRestSec || 90;

  const [intervalPhase, setIntervalPhase] = useState<'idle' | 'running' | 'rest' | 'done'>('idle');
  const [intervalRepIdx, setIntervalRepIdx] = useState(0);
  const [intervalElapsedSec, setIntervalElapsedSec] = useState(0);
  const [intervalRestLeft, setIntervalRestLeft] = useState(targetRest);
  const [intervalSplitsSec, setIntervalSplitsSec] = useState<number[]>([]);
  const [savingIntervals, setSavingIntervals] = useState(false);

  // Automatic Screen Wake Lock + Lock-Screen live counter (Media Session + Notification)
  const [keepScreenAwakeOnSeries, setKeepScreenAwakeOnSeries] = useState(true);
  const [lockScreenCounterEnabled, setLockScreenCounterEnabled] = useState(true);
  const [seriesGpsEnabled, setSeriesGpsEnabled] = useState(false);
  const [seriesGpsMeters, setSeriesGpsMeters] = useState(0);
  const [seriesGpsLastSplit, setSeriesGpsLastSplit] = useState<Gps100mSplitEntry | null>(null);
  const [seriesGpsError, setSeriesGpsError] = useState<string | null>(null);
  const [seriesLockStatus, setSeriesLockStatus] = useState<LockScreenSessionStatus>(() => ({
    wakeLockActive: false,
    wakeLockSupported: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
    mediaSessionActive: false,
    notificationPermission:
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported',
  }));

  const seriesLockCtrlRef = useRef<TrainingLockScreenController | null>(null);
  const seriesWatchIdRef = useRef<number | null>(null);
  const seriesLastCoordRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const seriesDistMetersRef = useRef<number>(0);
  const seriesLast100mMarkRef = useRef<{ mark: number; distM: number; elapsedMs: number }>({
    mark: 0,
    distM: 0,
    elapsedMs: 0,
  });
  const intervalPhaseStartedAtRef = useRef<number | null>(null);
  const intervalRestEndsAtRef = useRef<number | null>(null);
  const lastRestCueSecRef = useRef<number | null>(null);
  const lastSyncedSecondRef = useRef<number>(-1);
  const intervalNextActionRef = useRef<() => void>(() => {});

  useEffect(() => {
    const ctrl = new TrainingLockScreenController((status) => {
      setSeriesLockStatus(status);
    });
    ctrl.setActionHandlers({
      onNextAction: () => {
        intervalNextActionRef.current();
      },
    });
    seriesLockCtrlRef.current = ctrl;
    setSeriesLockStatus(ctrl.getStatus());

    return () => {
      ctrl.dispose();
      seriesLockCtrlRef.current = null;
    };
  }, []);

  const persistActiveSeriesState = (
    phase: 'running' | 'rest',
    repIdx: number,
    splits: number[],
    phaseStartedAtMs: number,
    restEndsAtMs: number | null
  ) => {
    try {
      window.localStorage.setItem(
        ACTIVE_SERIES_TIMER_STORAGE_KEY,
        serializeActiveSeriesSession({
          version: 1,
          dayKey: selectedRunDay,
          phase,
          repIdx,
          totalReps,
          intervalDistM,
          targetMinSec,
          targetMaxSec,
          targetRestSec: targetRest,
          splitsSec: splits,
          phaseStartedAtMs,
          restEndsAtMs,
          savedAtMs: Date.now(),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  const clearPersistedActiveSeriesState = () => {
    try {
      window.localStorage.removeItem(ACTIVE_SERIES_TIMER_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  // Restore any active series timer if the mobile browser suspended/reloaded while locked
  useEffect(() => {
    if (intervalPhase !== 'idle' || intervalSplitsSec.length > 0) return;
    try {
      const raw = window.localStorage.getItem(ACTIVE_SERIES_TIMER_STORAGE_KEY);
      const restored = parseActiveSeriesSession(raw, selectedRunDay, Date.now());
      if (!restored) return;

      const clock = computeIntervalClockState({
        phase: restored.phase,
        phaseStartedAtMs: restored.phaseStartedAtMs,
        restEndsAtMs: restored.restEndsAtMs,
        nowMs: Date.now(),
        fallbackElapsedSec: 0,
        fallbackRestLeftSec: restored.targetRestSec,
      });

      setIntervalSplitsSec(restored.splitsSec);
      setIntervalRepIdx(restored.repIdx);

      if (restored.phase === 'rest' && clock.restFinished) {
        intervalPhaseStartedAtRef.current = null;
        intervalRestEndsAtRef.current = null;
        setIntervalRestLeft(0);
        setIntervalElapsedSec(0);
        setIntervalPhase('idle');
        clearPersistedActiveSeriesState();
      } else {
        intervalPhaseStartedAtRef.current = restored.phaseStartedAtMs;
        intervalRestEndsAtRef.current = restored.restEndsAtMs;
        setIntervalElapsedSec(clock.elapsedSec);
        setIntervalRestLeft(clock.restLeftSec);
        setIntervalPhase(restored.phase);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [selectedRunDay]);

  // Drift-free wall-clock ticker + lock-screen counter sync (Media Session + Notification)
  useEffect(() => {
    if (intervalPhase !== 'running' && intervalPhase !== 'rest') {
      lastSyncedSecondRef.current = -1;
      lastRestCueSecRef.current = null;
      return undefined;
    }

    const syncClock = (forceNotification = false) => {
      const nowMs = Date.now();
      const clock = computeIntervalClockState({
        phase: intervalPhase,
        phaseStartedAtMs: intervalPhaseStartedAtRef.current,
        restEndsAtMs: intervalRestEndsAtRef.current,
        nowMs,
        fallbackElapsedSec: intervalElapsedSec,
        fallbackRestLeftSec: intervalRestLeft,
      });

      if (intervalPhase === 'running') {
        if (clock.elapsedSec !== lastSyncedSecondRef.current || forceNotification) {
          lastSyncedSecondRef.current = clock.elapsedSec;
          setIntervalElapsedSec(clock.elapsedSec);
          if (lockScreenCounterEnabled) {
            const payload = buildLockScreenTimerSnapshot({
              mode: 'series_running',
              secondsValue: clock.elapsedSec,
              totalSeconds: targetMaxSec,
              repNumber: intervalRepIdx + 1,
              totalReps,
              distanceM: intervalDistM,
              targetMinSec,
              targetMaxSec,
            });
            seriesLockCtrlRef.current?.syncLivePayload(payload, {
              forceNotification,
              notificationsEnabled: lockScreenCounterEnabled,
            });
          }
        }
        return;
      }

      if (intervalPhase === 'rest') {
        if (clock.restFinished) {
          if (lastRestCueSecRef.current !== 0) {
            lastRestCueSecRef.current = 0;
            playBeep(soundRef.current, 1046, 0.25, 0.24);
            vibratePulse([150, 80, 150]);
            const cue = buildRestCountdownCue(0, `Salida Serie ${intervalRepIdx + 1}`);
            if (cue) {
              speakCoachES(cue, voiceRef.current, { interrupt: true });
            }
            onToast(`Recuperación lista · Salida Serie ${intervalRepIdx + 1}/${totalReps}`);
          }
          intervalRestEndsAtRef.current = null;
          intervalPhaseStartedAtRef.current = null;
          clearPersistedActiveSeriesState();
          setIntervalRestLeft(0);
          setIntervalElapsedSec(0);
          setIntervalPhase('idle');
          // Keep Wake Lock active briefly so screen stays ready for next rep start
          void seriesLockCtrlRef.current?.stopAll({
            releaseWakeLock: !keepScreenAwakeOnSeries,
          });
          return;
        }

        if (clock.restLeftSec !== lastSyncedSecondRef.current || forceNotification) {
          lastSyncedSecondRef.current = clock.restLeftSec;
          setIntervalRestLeft(clock.restLeftSec);

          if (clock.restLeftSec !== lastRestCueSecRef.current) {
            lastRestCueSecRef.current = clock.restLeftSec;
            if (clock.restLeftSec <= 3 && clock.restLeftSec > 0) {
              playBeep(soundRef.current, 720, 0.09);
            }
            const restCue = buildRestCountdownCue(
              clock.restLeftSec,
              `Salida Serie ${intervalRepIdx + 1}`
            );
            if (restCue) {
              speakCoachES(restCue, voiceRef.current, {
                interrupt: clock.restLeftSec <= 3,
              });
            }
          }

          if (lockScreenCounterEnabled) {
            const payload = buildLockScreenTimerSnapshot({
              mode: 'series_rest',
              secondsValue: clock.restLeftSec,
              totalSeconds: targetRest,
              repNumber: intervalRepIdx + 1,
              totalReps,
            });
            seriesLockCtrlRef.current?.syncLivePayload(payload, {
              forceNotification,
              notificationsEnabled: lockScreenCounterEnabled,
            });
          }
        }
      }
    };

    syncClock(true);
    const id = window.setInterval(() => syncClock(false), 250);
    const onWakeVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncClock(false);
      } else {
        // Screen just locked / app moved to background: push immediate fresh lock-screen update
        syncClock(true);
      }
    };
    const onFocusSync = () => syncClock(false);

    document.addEventListener('visibilitychange', onWakeVisibility);
    window.addEventListener('focus', onFocusSync);
    window.addEventListener('pageshow', onFocusSync);

    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onWakeVisibility);
      window.removeEventListener('focus', onFocusSync);
      window.removeEventListener('pageshow', onFocusSync);
    };
  }, [
    intervalPhase,
    intervalRepIdx,
    totalReps,
    intervalDistM,
    targetMinSec,
    targetMaxSec,
    targetRest,
    keepScreenAwakeOnSeries,
    lockScreenCounterEnabled,
    onToast,
  ]);

  // Optional live GPS 100m pace coach during active series rep
  useEffect(() => {
    const clearSeriesGps = () => {
      if (seriesWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(seriesWatchIdRef.current);
        seriesWatchIdRef.current = null;
      }
      seriesLastCoordRef.current = null;
    };

    if (!seriesGpsEnabled || intervalPhase !== 'running') {
      clearSeriesGps();
      if (intervalPhase !== 'running') {
        setSeriesGpsMeters(0);
        setSeriesGpsLastSplit(null);
      }
      return undefined;
    }

    if (!navigator.geolocation) {
      setSeriesGpsError('Tu navegador no soporta GPS en vivo para series.');
      return undefined;
    }

    setSeriesGpsError(null);
    seriesDistMetersRef.current = 0;
    seriesLastCoordRef.current = null;
    seriesLast100mMarkRef.current = { mark: 0, distM: 0, elapsedMs: 0 };
    setSeriesGpsMeters(0);
    setSeriesGpsLastSplit(null);

    const seriesTargetBand = buildSeriesTargetPaceBand(
      targetMinSec,
      targetMaxSec,
      intervalDistM
    );

    seriesWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const nowTs = pos.timestamp || Date.now();
        if (seriesLastCoordRef.current) {
          const deltaMeters =
            haversineDistanceKm(
              seriesLastCoordRef.current.lat,
              seriesLastCoordRef.current.lon,
              latitude,
              longitude
            ) * 1000;
          const deltaSec = Math.max(0.25, (nowTs - seriesLastCoordRef.current.ts) / 1000);
          if (acceptGpsPositionDelta({ accuracyM: accuracy, deltaMeters, deltaSec })) {
            const nextDistM = seriesDistMetersRef.current + deltaMeters;
            seriesDistMetersRef.current = nextDistM;
            setSeriesGpsMeters(Math.round(nextDistM));

            const nextMark = Math.floor(nextDistM / 100);
            if (nextMark > seriesLast100mMarkRef.current.mark) {
              const startedAt = intervalPhaseStartedAtRef.current ?? Date.now();
              const elapsedMs = Math.max(5000, Date.now() - startedAt);
              const splitDistM = nextDistM - seriesLast100mMarkRef.current.distM;
              const splitSec = Math.max(
                5,
                (elapsedMs - seriesLast100mMarkRef.current.elapsedMs) / 1000
              );
              const splitEntry = evaluate100mSplit({
                markNumber: nextMark,
                deltaMeters: splitDistM,
                deltaSec: splitSec,
                cumulativeSec: elapsedMs / 1000,
                target: seriesTargetBand,
                seriesLabel: `Serie ${intervalRepIdx + 1}`,
              });
              seriesLast100mMarkRef.current = {
                mark: nextMark,
                distM: nextDistM,
                elapsedMs,
              };
              setSeriesGpsLastSplit(splitEntry);
              playBeep(
                soundRef.current,
                splitEntry.status === 'below' ? 660 : splitEntry.status === 'above' ? 1046 : 880,
                0.14
              );
              announceVoice(splitEntry.spokenText, splitEntry.trend, true);
            }
          }
        }
        seriesLastCoordRef.current = { lat: latitude, lon: longitude, ts: nowTs };
      },
      (err) => {
        setSeriesGpsError(`GPS series no disponible (${err.message}).`);
      },
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
    );

    return () => {
      clearSeriesGps();
    };
  }, [seriesGpsEnabled, intervalPhase, intervalRepIdx, targetMinSec, targetMaxSec, intervalDistM]);

  const [pendingCountdown, setPendingCountdown] = useState<
    | { kind: 'guided'; title: string; subtitle: string; stepIdx?: number }
    | { kind: 'interval'; title: string; subtitle: string }
    | { kind: 'gps'; title: string; subtitle: string }
    | null
  >(null);

  const handleStartGuidedRun = (stepIdx = 0) => {
    unlockAudio(soundEnabled);
    setPendingCountdown({
      kind: 'guided',
      title: plan.title,
      subtitle: `${plan.dayLabel} · ${plan.location}`,
      stepIdx,
    });
  };

  useEffect(() => {
    if (externalStartNonce > 0) {
      handleStartGuidedRun(0);
      onConsumeExternalStart?.();
    }
  }, [externalStartNonce, plan.title, plan.dayLabel, plan.location, onConsumeExternalStart]);

  const launchIntervalRep = () => {
    unlockAudio(soundEnabled);
    const now = Date.now();
    intervalPhaseStartedAtRef.current = now;
    intervalRestEndsAtRef.current = null;
    lastSyncedSecondRef.current = -1;
    lastRestCueSecRef.current = null;
    setIntervalElapsedSec(0);
    setIntervalPhase('running');
    seriesLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: keepScreenAwakeOnSeries,
      lockScreen: lockScreenCounterEnabled,
    });
    persistActiveSeriesState('running', intervalRepIdx, intervalSplitsSec, now, null);
    announceVoice(`Serie ${intervalRepIdx + 1} de ${totalReps}. ¡Salida!`, 'steady');
  };

  const handleStartIntervalRep = () => {
    unlockAudio(soundEnabled);
    // Activate Wake Lock + silent background audio synchronously inside the user tap
    // so iOS Safari and Android Chrome keep the screen awake and unlock the lock-screen counter.
    seriesLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: keepScreenAwakeOnSeries,
      lockScreen: lockScreenCounterEnabled,
    });
    setPendingCountdown({
      kind: 'interval',
      title: `Serie ${intervalRepIdx + 1} de ${totalReps} · ${intervalDistM} m`,
      subtitle: `${plan.location} · Objetivo ${formatShortRest(targetMinSec)}–${formatShortRest(targetMaxSec)}`,
    });
  };

  const handleToggleSeriesWakeLock = async () => {
    const next = !keepScreenAwakeOnSeries;
    setKeepScreenAwakeOnSeries(next);
    if (next) {
      const ok = await seriesLockCtrlRef.current?.setKeepAwake(true);
      onToast(
        ok
          ? 'Pantalla fija activada para tus series'
          : 'Pantalla fija preparada (se activará al iniciar)'
      );
    } else {
      await seriesLockCtrlRef.current?.setKeepAwake(false);
      onToast('Pantalla fija desactivada');
    }
  };

  const handleToggleLockScreenCounter = async () => {
    if (
      seriesLockStatus.notificationPermission === 'default' &&
      lockScreenCounterEnabled
    ) {
      const perm = await seriesLockCtrlRef.current?.requestLockScreenNotifications();
      if (perm === 'granted') {
        onToast('Contador en pantalla de bloqueo + notificación en vivo activados');
      } else {
        onToast('Widget multimedia en pantalla de bloqueo activo');
      }
      return;
    }

    const next = !lockScreenCounterEnabled;
    setLockScreenCounterEnabled(next);
    if (next) {
      if (seriesLockStatus.notificationPermission === 'default') {
        await seriesLockCtrlRef.current?.requestLockScreenNotifications();
      }
      if (intervalPhase === 'running' || intervalPhase === 'rest') {
        seriesLockCtrlRef.current?.activateFromUserGesture({
          keepAwake: keepScreenAwakeOnSeries,
          lockScreen: true,
        });
      }
      onToast('Contador en pantalla de bloqueo activado');
    } else {
      await seriesLockCtrlRef.current?.stopAll({
        releaseWakeLock: false,
      });
      onToast('Contador en pantalla de bloqueo desactivado');
    }
  };

  const handleCompleteIntervalRep = () => {
    unlockAudio(soundEnabled);
    const now = Date.now();
    const wallElapsed =
      intervalPhaseStartedAtRef.current !== null
        ? Math.floor((now - intervalPhaseStartedAtRef.current) / 1000)
        : intervalElapsedSec;
    const repTime = Math.max(1, wallElapsed);
    const nextSplits = [...intervalSplitsSec, repTime];
    setIntervalSplitsSec(nextSplits);
    playBeep(soundEnabled, 980, 0.14);

    const feedback = buildIntervalRepFeedback({
      repNumber: nextSplits.length,
      totalReps,
      repSec: repTime,
      targetMinSec,
      targetMaxSec,
    });
    const trend: PaceTrend =
      repTime < targetMinSec ? 'faster' : repTime > targetMaxSec ? 'slower' : 'steady';
    announceVoice(feedback, trend);

    if (nextSplits.length >= totalReps) {
      intervalPhaseStartedAtRef.current = null;
      intervalRestEndsAtRef.current = null;
      clearPersistedActiveSeriesState();
      setIntervalPhase('done');
      void seriesLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
      onToast(`${totalReps} × ${intervalDistM} m completadas`);
    } else {
      const restEndsAt = now + targetRest * 1000;
      intervalPhaseStartedAtRef.current = now;
      intervalRestEndsAtRef.current = restEndsAt;
      lastSyncedSecondRef.current = -1;
      lastRestCueSecRef.current = null;
      setIntervalRepIdx(nextSplits.length);
      setIntervalRestLeft(targetRest);
      setIntervalPhase('rest');
      persistActiveSeriesState('rest', nextSplits.length, nextSplits, now, restEndsAt);
    }
  };

  const handleSkipIntervalRest = () => {
    intervalRestEndsAtRef.current = null;
    intervalPhaseStartedAtRef.current = null;
    clearPersistedActiveSeriesState();
    setIntervalPhase('idle');
    setIntervalElapsedSec(0);
    void seriesLockCtrlRef.current?.stopAll({
      releaseWakeLock: !keepScreenAwakeOnSeries,
    });
  };

  intervalNextActionRef.current = () => {
    if (intervalPhase === 'running') {
      handleCompleteIntervalRep();
    } else if (intervalPhase === 'rest') {
      handleSkipIntervalRest();
    }
  };

  const handleResetIntervals = () => {
    intervalPhaseStartedAtRef.current = null;
    intervalRestEndsAtRef.current = null;
    lastSyncedSecondRef.current = -1;
    lastRestCueSecRef.current = null;
    clearPersistedActiveSeriesState();
    setIntervalPhase('idle');
    setIntervalRepIdx(0);
    setIntervalElapsedSec(0);
    setIntervalRestLeft(targetRest);
    setIntervalSplitsSec([]);
    void seriesLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
  };

  const [pendingCheckIn, setPendingCheckIn] = useState<{
    draft: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>;
    subtitle: string;
    toastMsg: string;
    onAfterSave: () => void;
  } | null>(null);
  const [confirmingCheckIn, setConfirmingCheckIn] = useState(false);

  const handleConfirmRunCheckIn = async (res: PostWorkoutCheckInResult) => {
    if (!pendingCheckIn) return;
    setConfirmingCheckIn(true);
    try {
      const mergedNotes = [pendingCheckIn.draft.notes, res.notes].filter(Boolean).join(' · ');
      await onSaveRun({
        ...pendingCheckIn.draft,
        shoulderStatus: res.shoulderStatus,
        lumbarStatus: res.lumbarStatus,
        effortRpe: res.effortRpe,
        notes: mergedNotes,
      });
      pendingCheckIn.onAfterSave();
      onToast(pendingCheckIn.toastMsg);
      setPendingCheckIn(null);
    } finally {
      setConfirmingCheckIn(false);
    }
  };

  const handleSaveIntervalSession = () => {
    if (intervalSplitsSec.length === 0) return;
    const totalRepSec = intervalSplitsSec.reduce((a, b) => a + b, 0);
    const repDistKm = (intervalSplitsSec.length * intervalDistM) / 1000;
    const totalDistKm = Number((repDistKm + 2.6).toFixed(2)); // + calentamiento/vuelta calma
    const totalDurationMin = Math.max(
      20,
      Math.round((totalRepSec + 15 * 60 + intervalSplitsSec.length * targetRest) / 60)
    );
    const avgPaceSecPerKm = Math.round(totalRepSec / Math.max(0.1, repDistKm));
    const formattedSplits = intervalSplitsSec.map(
      (sec, i) => `S${i + 1}: ${Math.floor(sec / 60)}'${String(sec % 60).padStart(2, '0')}"`
    );
    setPendingCheckIn({
      draft: {
        date: getTodayISO(),
        dayKey: selectedRunDay,
        modality: 'run',
        title: `Series ${intervalSplitsSec.length} × ${intervalDistM} m · ${plan.location || 'Pistas Turia / Burjassot'}`,
        location: plan.location,
        durationMin: totalDurationMin,
        estimatedKcalBurn: estimateWorkoutKcal({
          modality: 'run',
          weightKg: currentWeightKg,
          durationMin: totalDurationMin,
          distanceKm: totalDistKm,
        }),
        distanceKm: totalDistKm,
        avgPaceSecPerKm,
        cadenceSpm: 0,
        avgHr: 0,
        splits: formattedSplits,
        pullupsTotal: 0,
        totalSets: intervalSplitsSec.length,
        effortRpe: 8,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: [`Series ${intervalDistM} m`],
        notes: `Parciales ${intervalDistM} m: ${formattedSplits.join(' · ')} (rec. ${formatShortRest(targetRest)}).`,
        source: 'guided',
      },
      subtitle: `${totalDistKm.toFixed(2)} km · ${intervalSplitsSec.length} series de ${intervalDistM} m`,
      toastMsg: `Series ${intervalSplitsSec.length}×${intervalDistM} m guardadas y reporte para Raúl listo`,
      onAfterSave: () => {
        handleResetIntervals();
        setSavingIntervals(false);
      },
    });
  };

  // -------------------- 2. GPS ARMBAND LIVE MODE (WITH 100M PACE COACH) --------------------
  const defaultGpsTargetBand = useMemo<TargetPaceBand>(() => {
    if (plan.isInterval) {
      return buildSeriesTargetPaceBand(targetMinSec, targetMaxSec, intervalDistM);
    }
    return parseTargetPaceBandSecPerKm(plan.targetPaceLabel);
  }, [plan.isInterval, plan.targetPaceLabel, targetMinSec, targetMaxSec, intervalDistM]);

  const [gpsActive, setGpsActive] = useState(false);
  const [gpsElapsedSec, setGpsElapsedSec] = useState(0);
  const [gpsDistanceKm, setGpsDistanceKm] = useState(0);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsSplits, setGpsSplits] = useState<string[]>([]);
  const [gpsSplitEntries, setGpsSplitEntries] = useState<GpsSplitEntry[]>([]);
  const [gps100mSplits, setGps100mSplits] = useState<Gps100mSplitEntry[]>([]);
  const [gpsTargetBand, setGpsTargetBand] = useState<TargetPaceBand>(defaultGpsTargetBand);
  const [announceEvery100m, setAnnounceEvery100m] = useState(true);
  const [gpsRollingPaceSec, setGpsRollingPaceSec] = useState<number>(0);
  const [armbandFullscreen, setArmbandFullscreen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  // Sync default target pace band when switching training day while idle
  useEffect(() => {
    if (!gpsActive && gpsElapsedSec === 0) {
      setGpsTargetBand(defaultGpsTargetBand);
    }
  }, [defaultGpsTargetBand, gpsActive, gpsElapsedSec]);

  const watchIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lon: number; ts: number } | null>(null);
  const lastKmMarkRef = useRef<{ km: number; sec: number }>({ km: 0, sec: 0 });
  const last100mMarkRef = useRef<{ mark: number; distM: number; elapsedMs: number }>({
    mark: 0,
    distM: 0,
    elapsedMs: 0,
  });
  const prevKmSplitSecRef = useRef<number | null>(null);
  const gpsStartedAtMsRef = useRef<number | null>(null);
  const gpsAccumulatedMsRef = useRef<number>(0);
  const gpsElapsedRef = useRef(0);
  const gpsDistRef = useRef(0);
  const gpsRollingPaceRef = useRef(0);
  const gpsTargetBandRef = useRef<TargetPaceBand>(gpsTargetBand);
  const announceEvery100mRef = useRef<boolean>(announceEvery100m);
  const rollingAnchorRef = useRef<{ km: number; sec: number }>({ km: 0, sec: 0 });
  const gpsLockCtrlRef = useRef<TrainingLockScreenController | null>(null);

  gpsElapsedRef.current = gpsElapsedSec;
  gpsDistRef.current = gpsDistanceKm;
  gpsRollingPaceRef.current = gpsRollingPaceSec;
  gpsTargetBandRef.current = gpsTargetBand;
  announceEvery100mRef.current = announceEvery100m;

  const getCurrentGpsElapsedMs = () => {
    if (gpsStartedAtMsRef.current !== null) {
      return gpsAccumulatedMsRef.current + Math.max(0, Date.now() - gpsStartedAtMsRef.current);
    }
    return gpsAccumulatedMsRef.current;
  };

  useEffect(() => {
    const ctrl = new TrainingLockScreenController((st) => {
      setWakeLockActive(st.wakeLockActive);
    });
    gpsLockCtrlRef.current = ctrl;
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      ctrl.dispose();
      gpsLockCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!gpsActive) return;

    let lastSec = -1;
    let lastRollingCheckSec = 0;

    const syncGpsClock = (forceNotif = false) => {
      const totalMs = getCurrentGpsElapsedMs();
      const nextSec = Math.floor(totalMs / 1000);
      if (nextSec !== lastSec || forceNotif) {
        lastSec = nextSec;
        setGpsElapsedSec(nextSec);

        // Update live rolling pace every 5s once moving
        if (nextSec > 0 && nextSec % 5 === 0 && gpsDistRef.current >= 0.03) {
          const deltaKm = gpsDistRef.current - rollingAnchorRef.current.km;
          const deltaSec = nextSec - rollingAnchorRef.current.sec;
          if (deltaKm >= 0.025 && deltaSec >= 5) {
            setGpsRollingPaceSec(calculatePaceSecPerKm(deltaKm, deltaSec));
          } else {
            setGpsRollingPaceSec(calculatePaceSecPerKm(gpsDistRef.current, nextSec));
          }
        }

        // Only run legacy 60s rolling voice check if 100m coach is OFF
        if (
          !announceEvery100mRef.current &&
          nextSec >= lastRollingCheckSec + 60 &&
          gpsDistRef.current >= 0.25
        ) {
          lastRollingCheckSec = nextSec;
          const deltaKm = gpsDistRef.current - rollingAnchorRef.current.km;
          const deltaSec = nextSec - rollingAnchorRef.current.sec;
          rollingAnchorRef.current = { km: gpsDistRef.current, sec: nextSec };
          if (deltaKm >= 0.08 && deltaSec >= 30) {
            const currentPaceSec = calculatePaceSecPerKm(deltaKm, deltaSec);
            const avgPaceSec = calculatePaceSecPerKm(gpsDistRef.current, nextSec);
            setGpsRollingPaceSec(currentPaceSec);
            const res = buildRollingPaceCheckAnnouncement({ currentPaceSec, avgPaceSec });
            announceVoice(res.text, res.trend, false);
          }
        }

        // Sync live GPS telemetry to lock-screen Media Session + notification
        const livePace =
          gpsRollingPaceRef.current > 0
            ? gpsRollingPaceRef.current
            : gpsDistRef.current >= 0.03 && nextSec >= 5
            ? calculatePaceSecPerKm(gpsDistRef.current, nextSec)
            : 0;
        const zone =
          livePace > 0 ? evaluatePaceZone(livePace, gpsTargetBandRef.current) : null;

        gpsLockCtrlRef.current?.syncLivePayload(
          buildLockScreenTimerSnapshot({
            mode: 'gps_run',
            secondsValue: nextSec,
            totalSeconds: Math.max(600, Math.round(plan.targetDistanceKm * 330)),
            distanceM: Math.round(gpsDistRef.current * 1000),
            paceLabel: livePace > 0 ? formatPace(livePace) : '—/km',
            zoneLabel: zone ? zone.badgeLabel : undefined,
          }),
          { forceNotification: forceNotif, notificationsEnabled: true }
        );
      }
    };

    syncGpsClock(true);
    const id = window.setInterval(() => syncGpsClock(false), 250);
    const onVis = () => syncGpsClock(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [gpsActive, plan.targetDistanceKm]);

  const handleToggleWakeLock = async () => {
    const next = !wakeLockActive;
    const ok = await gpsLockCtrlRef.current?.setKeepAwake(next);
    if (next) {
      onToast(
        ok
          ? 'Pantalla fija activada para brazalete'
          : 'Tu navegador no permite mantener la pantalla fija automáticamente'
      );
    } else {
      onToast('Pantalla fija desactivada');
    }
  };

  const launchGpsTracking = () => {
    unlockAudio(soundEnabled);
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('Este navegador no soporta GPS. Usa tu Apple Watch e importa la captura.');
      return;
    }
    gpsStartedAtMsRef.current = Date.now();
    setGpsActive(true);
    gpsLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: true,
      lockScreen: true,
    });

    const targetLabel = formatTargetPaceBandLabel(gpsTargetBandRef.current);
    announceVoice(
      gpsElapsedSec > 0
        ? 'Carrera reanudada. Coach de ritmo cada 100 metros activo.'
        : announceEvery100mRef.current
        ? `Inicio de carrera. Objetivo ${targetLabel.replace('/km', ' por kilómetro')}. Te cantaré el ritmo cada cien metros.`
        : `Inicio de carrera, ${plan.title}. Te avisaré de tu ritmo por kilómetro.`,
      'steady'
    );

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy, speed } = pos.coords;
        const nowTs = pos.timestamp || Date.now();
        setGpsAccuracyM(Math.round(accuracy));
        if (accuracy > 35) return; // Filter noisy jumps

        if (lastCoordsRef.current) {
          const deltaKm = haversineDistanceKm(
            lastCoordsRef.current.lat,
            lastCoordsRef.current.lon,
            latitude,
            longitude
          );
          const deltaMeters = deltaKm * 1000;
          const deltaSec = Math.max(0.25, (nowTs - lastCoordsRef.current.ts) / 1000);

          if (acceptGpsPositionDelta({ accuracyM: accuracy, deltaMeters, deltaSec })) {
            const nowElapsedMs = getCurrentGpsElapsedMs();
            const nowSec = Math.max(1, Math.floor(nowElapsedMs / 1000));

            if (typeof speed === 'number' && Number.isFinite(speed) && speed >= 1.2 && speed <= 9.8) {
              setGpsRollingPaceSec(Math.round(1000 / speed));
            } else if (deltaMeters >= 8 && deltaSec >= 2) {
              setGpsRollingPaceSec(Math.round((deltaSec / deltaMeters) * 1000));
            }

            const nextKm = gpsDistRef.current + deltaKm;
            const nextMeters = nextKm * 1000;
            gpsDistRef.current = nextKm;
            setGpsDistanceKm(nextKm);

            // 1) Every 100 m pace coach (tells pace + above/on_target/below!)
            const nextMark100 = Math.floor(nextMeters / 100);
            let announcedAtThisMark = false;
            if (nextMark100 > last100mMarkRef.current.mark) {
              const splitDistM = nextMeters - last100mMarkRef.current.distM;
              const splitDeltaSec = Math.max(
                5,
                (nowElapsedMs - last100mMarkRef.current.elapsedMs) / 1000
              );
              const splitEntry = evaluate100mSplit({
                markNumber: nextMark100,
                deltaMeters: splitDistM,
                deltaSec: splitDeltaSec,
                cumulativeSec: nowElapsedMs / 1000,
                target: gpsTargetBandRef.current,
              });

              last100mMarkRef.current = {
                mark: nextMark100,
                distM: nextMeters,
                elapsedMs: nowElapsedMs,
              };
              setGpsRollingPaceSec(splitEntry.paceSecPerKm);
              setGps100mSplits((prev) => [splitEntry, ...prev].slice(0, 30));

              if (announceEvery100mRef.current) {
                playBeep(
                  soundRef.current,
                  splitEntry.status === 'below'
                    ? 660
                    : splitEntry.status === 'above'
                    ? 1046
                    : 880,
                  0.14
                );
                vibratePulse(splitEntry.status === 'below' ? [90, 50, 90] : [70]);
                announceVoice(splitEntry.spokenText, splitEntry.trend, true);
                announcedAtThisMark = true;
              }
            }

            // 2) Full kilometer milestone split recording
            const nextWholeKm = Math.floor(nextKm);
            if (nextWholeKm > lastKmMarkRef.current.km) {
              const splitSec = Math.max(60, nowSec - lastKmMarkRef.current.sec);
              const avgPaceSec = calculatePaceSecPerKm(nextKm, nowSec);
              const prevSplit = prevKmSplitSecRef.current;

              lastKmMarkRef.current = { km: nextWholeKm, sec: nowSec };
              prevKmSplitSecRef.current = splitSec;
              rollingAnchorRef.current = { km: nextKm, sec: nowSec };

              const splitTxt = formatSplitSeconds(splitSec);
              setGpsSplits((s) => [...s, splitTxt]);
              setGpsSplitEntries((entries) => [
                ...entries,
                {
                  kmNumber: nextWholeKm,
                  splitSec,
                  label: splitTxt,
                  cumulativeKm: Number(nextKm.toFixed(2)),
                  status: evaluateSplitStatus(splitSec, prevSplit ?? avgPaceSec),
                },
              ]);

              if (!announcedAtThisMark) {
                playBeep(soundRef.current, 1000, 0.16);
                const msg = buildPaceTrendAnnouncement({
                  kmNumber: nextWholeKm,
                  splitSec,
                  avgPaceSec,
                  prevSplitSec: prevSplit,
                });
                announceVoice(msg.text, msg.trend);
              }
            }
          }
        }
        lastCoordsRef.current = { lat: latitude, lon: longitude, ts: nowTs };
      },
      (err) => {
        setGpsError(`GPS no disponible (${err.message}). Puedes seguir con cronómetro o usar tu Apple Watch.`);
      },
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
    );
  };

  const handleStartGps = () => {
    unlockAudio(soundEnabled);
    // Unlock Wake Lock + lock-screen audio synchronously inside the user tap
    gpsLockCtrlRef.current?.activateFromUserGesture({
      keepAwake: true,
      lockScreen: true,
    });
    if (gpsElapsedSec === 0) {
      setPendingCountdown({
        kind: 'gps',
        title: plan.title,
        subtitle: `${plan.location} · Objetivo ${formatTargetPaceBandLabel(gpsTargetBand)}`,
      });
      return;
    }
    launchGpsTracking();
  };

  const handleCountdownComplete = () => {
    const req = pendingCountdown;
    setPendingCountdown(null);
    if (!req) return;
    if (req.kind === 'guided') {
      setGuidedInitialStep(req.stepIdx ?? 0);
      setGuidedMode(true);
    } else if (req.kind === 'interval') {
      launchIntervalRep();
    } else if (req.kind === 'gps') {
      launchGpsTracking();
    }
  };

  const handlePauseGps = () => {
    if (gpsStartedAtMsRef.current !== null) {
      gpsAccumulatedMsRef.current += Math.max(0, Date.now() - gpsStartedAtMsRef.current);
      gpsStartedAtMsRef.current = null;
    }
    setGpsActive(false);
    announceVoice('Carrera en pausa.', 'steady');
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    lastCoordsRef.current = null;
    void gpsLockCtrlRef.current?.stopAll({ releaseWakeLock: false });
  };

  const handleResetGps = () => {
    handlePauseGps();
    gpsAccumulatedMsRef.current = 0;
    gpsStartedAtMsRef.current = null;
    gpsDistRef.current = 0;
    setGpsElapsedSec(0);
    setGpsDistanceKm(0);
    setGpsSplits([]);
    setGpsSplitEntries([]);
    setGps100mSplits([]);
    setGpsRollingPaceSec(0);
    setGpsError(null);
    lastKmMarkRef.current = { km: 0, sec: 0 };
    last100mMarkRef.current = { mark: 0, distM: 0, elapsedMs: 0 };
    prevKmSplitSecRef.current = null;
    rollingAnchorRef.current = { km: 0, sec: 0 };
    void gpsLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
    onToast('Sesión GPS reiniciada');
  };

  const handleManualGpsLap = () => {
    const lapSec = Math.max(1, gpsElapsedSec - lastKmMarkRef.current.sec);
    const kmNum = gpsSplits.length + 1;
    const prevSplit = prevKmSplitSecRef.current;
    const avgPaceSec =
      gpsDistanceKm > 0.08
        ? calculatePaceSecPerKm(gpsDistanceKm, gpsElapsedSec)
        : Math.round(gpsElapsedSec / kmNum);

    lastKmMarkRef.current = { km: kmNum, sec: gpsElapsedSec };
    prevKmSplitSecRef.current = lapSec;
    const splitTxt = formatSplitSeconds(lapSec);
    setGpsSplits((prev) => [...prev, splitTxt]);
    setGpsSplitEntries((prev) => [
      ...prev,
      {
        kmNumber: kmNum,
        splitSec: lapSec,
        label: splitTxt,
        cumulativeKm: Number(gpsDistanceKm.toFixed(2)),
        status: evaluateSplitStatus(lapSec, prevSplit ?? avgPaceSec),
      },
    ]);
    playBeep(soundEnabled, 880, 0.09);

    const msg = buildPaceTrendAnnouncement({
      kmNumber: kmNum,
      splitSec: lapSec,
      avgPaceSec,
      prevSplitSec: prevSplit,
    });
    announceVoice(msg.text, msg.trend);
  };

  const handleSpeakCurrentPaceNow = () => {
    if (gpsDistanceKm < 0.05 || gpsElapsedSec < 5) {
      announceVoice(
        `Coach de voz activo. Objetivo ${formatTargetPaceBandLabel(gpsTargetBand).replace('/km', ' por kilómetro')}. Te avisaré cada cien metros si vas por encima o por debajo.`,
        'steady'
      );
      return;
    }
    const avgPaceSec = calculatePaceSecPerKm(gpsDistanceKm, gpsElapsedSec);
    const currentPaceSec = gpsRollingPaceSec > 0 ? gpsRollingPaceSec : avgPaceSec;
    const zone = evaluatePaceZone(currentPaceSec, gpsTargetBand);
    const verdict =
      zone.status === 'above'
        ? `Vas por encima del objetivo, ${Math.abs(zone.deltaSecPerKm)} segundos más rápido.`
        : zone.status === 'below'
        ? `Vas por debajo del objetivo, ${Math.abs(zone.deltaSecPerKm)} segundos más lento.`
        : 'Vas clavado en objetivo.';
    announceVoice(
      `Ritmo actual ${formatPace(currentPaceSec).replace('/km', ' por kilómetro')}. ${verdict}`,
      zone.trend
    );
  };

  const handleFinishGpsRun = async () => {
    handlePauseGps();
    await gpsLockCtrlRef.current?.stopAll({ releaseWakeLock: true });
    const dist = Number(gpsDistanceKm.toFixed(2));
    const durMin = Math.max(1, Math.round(gpsElapsedSec / 60));
    const pace = dist > 0.05 ? calculatePaceSecPerKm(dist, gpsElapsedSec) : 0;

    setArmbandFullscreen(false);
    setPendingCheckIn({
      draft: {
        date: getTodayISO(),
        dayKey: selectedRunDay,
        modality: 'run',
        title: `${plan.title} · GPS`,
        location: plan.location,
        durationMin: durMin,
        estimatedKcalBurn: estimateWorkoutKcal({
          modality: 'run',
          weightKg: currentWeightKg,
          durationMin: durMin,
          distanceKm: dist,
        }),
        distanceKm: dist,
        avgPaceSecPerKm: pace,
        cadenceSpm: 0,
        avgHr: 0,
        splits: gpsSplits,
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: 7,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: ['Brazalete GPS'],
        notes:
          gps100mSplits.length > 0
            ? `Medido en vivo por GPS (objetivo ${formatTargetPaceBandLabel(gpsTargetBand)} · ${gps100mSplits.length} parciales de 100 m).`
            : 'Medido en vivo desde el móvil por GPS.',
        source: 'gps',
      },
      subtitle: `${dist.toFixed(2)} km · ${durMin} min · GPS en vivo`,
      toastMsg: 'Carrera GPS guardada y reporte para Raúl listo',
      onAfterSave: () => {
        gpsAccumulatedMsRef.current = 0;
        gpsStartedAtMsRef.current = null;
        gpsDistRef.current = 0;
        setGpsElapsedSec(0);
        setGpsDistanceKm(0);
        setGpsSplits([]);
        setGpsSplitEntries([]);
        setGps100mSplits([]);
        setGpsRollingPaceSec(0);
        lastKmMarkRef.current = { km: 0, sec: 0 };
        last100mMarkRef.current = { mark: 0, distM: 0, elapsedMs: 0 };
        prevKmSplitSecRef.current = null;
        rollingAnchorRef.current = { km: 0, sec: 0 };
      },
    });
  };

  // -------------------- 3. APPLE WATCH SCREENSHOT AI PARSER --------------------
  const [shotPreview, setShotPreview] = useState<string | null>(null);
  const [shotBase64, setShotBase64] = useState<string | null>(null);
  const [shotMime, setShotMime] = useState('image/jpeg');
  const [shotNote, setShotNote] = useState('');
  const [parsingShot, setParsingShot] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedRun, setParsedRun] = useState<ParsedAppleRun | null>(null);
  const [savingParsed, setSavingParsed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const analyzeShotPayload = async (
    base64: string,
    mime: string,
    fileName?: string
  ) => {
    setParsingShot(true);
    setParseError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 35_000);
    try {
      const resp = await fetch('/api/parse-apple-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: mime,
          fileName: fileName || 'captura.jpg',
          note: shotNote,
          todayIso: getTodayISO(),
        }),
      });
      const rawText = await resp.text();
      const parsedResp = parseApiJsonSafely<{
        ok?: boolean;
        data?: ParsedAppleRun;
        error?: string;
      }>(rawText, resp.status, 'No se pudo analizar la captura.');

      if (!parsedResp.ok || !parsedResp.data?.ok || !parsedResp.data.data) {
        throw new Error(
          parsedResp.error ||
            parsedResp.data?.error ||
            'No se pudo analizar la captura del entrenamiento.'
        );
      }

      const data = parsedResp.data.data;
      setParsedRun({
        ...data,
        date: data.date && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : getTodayISO(),
      });
      onToast('Captura leída correctamente');
    } catch (err) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
      const msg = isAbort
        ? 'La conexión tardó demasiado en responder. Pulsa Reintentar.'
        : err instanceof Error && err.message && !/expected pattern/i.test(err.message)
          ? err.message
          : 'Error analizando la captura. Pulsa Reintentar o prueba con otra imagen.';
      setParseError(msg);
    } finally {
      window.clearTimeout(timer);
      setParsingShot(false);
    }
  };

  const handleSelectScreenshot = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setParseError(null);
    setParsedRun(null);
    try {
      const compressed = await compressScreenshotFile(file);
      setShotPreview(compressed.dataUrl);
      setShotBase64(compressed.base64);
      setShotMime(compressed.mimeType);
      await analyzeShotPayload(compressed.base64, compressed.mimeType, file.name);
    } catch (err) {
      const msg =
        err instanceof Error && err.message && !/expected pattern/i.test(err.message)
          ? err.message
          : 'No se pudo cargar la captura.';
      setParseError(msg);
    }
  };

  const handleAnalyzeScreenshot = async () => {
    if (!shotBase64 || parsingShot) return;
    await analyzeShotPayload(shotBase64, shotMime);
  };

  const handleSaveParsedRun = () => {
    if (!parsedRun) return;
    const durMin = Math.max(1, Math.round((parsedRun.durationSec || 0) / 60));
    const pace =
      parsedRun.avgPaceSecPerKm > 0
        ? parsedRun.avgPaceSecPerKm
        : calculatePaceSecPerKm(parsedRun.distanceKm, parsedRun.durationSec);
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(parsedRun.date) ? parsedRun.date : getTodayISO();

    setPendingCheckIn({
      draft: {
        date: dateStr,
        dayKey: getDayKeyFromDate(dateStr),
        modality: 'run',
        title: parsedRun.title || `${plan.title} · Apple Watch`,
        location: plan.location,
        durationMin: durMin,
        estimatedKcalBurn: estimateWorkoutKcal({
          modality: 'run',
          weightKg: currentWeightKg,
          durationMin: durMin,
          distanceKm: parsedRun.distanceKm,
          explicitKcal: parsedRun.activeKcal,
        }),
        distanceKm: parsedRun.distanceKm,
        avgPaceSecPerKm: pace,
        cadenceSpm: parsedRun.cadenceSpm || 0,
        avgHr: parsedRun.avgHr || 0,
        splits: parsedRun.splits || [],
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: 7,
        shoulderStatus: 'ok',
        lumbarStatus: 'ok',
        sensations: ['Apple Watch'],
        notes: [parsedRun.summaryNote, shotNote].filter(Boolean).join(' · '),
        source: 'apple_watch_import',
      },
      subtitle: `${parsedRun.distanceKm.toFixed(2)} km · ${formatPace(pace)} · Apple Watch`,
      toastMsg: 'Carrera de Apple Watch guardada y reporte para Raúl listo',
      onAfterSave: () => {
        setShotPreview(null);
        setShotBase64(null);
        setShotNote('');
        setParsedRun(null);
        setSavingParsed(false);
      },
    });
  };

  // -------------------- 4. MANUAL RUN FORM --------------------
  const [mDate, setMDate] = useState(getTodayISO());
  const [mDistance, setMDistance] = useState('');
  const [mDuration, setMDuration] = useState('');
  const [mCadence, setMCadence] = useState('');
  const [mHr, setMHr] = useState('');
  const [mSplits, setMSplits] = useState('');
  const [mRpe, setMRpe] = useState('7');
  const [mLumbar, setMLumbar] = useState<BodyStatus>('ok');
  const [mNotes, setMNotes] = useState('');
  const [mError, setMError] = useState<string | null>(null);
  const [savingManual, setSavingManual] = useState(false);

  const liveManualPace = (() => {
    const dist = parseFloat(mDistance);
    const secs = parseDurationToSeconds(mDuration);
    if (!dist || !secs) return null;
    return calculatePaceSecPerKm(dist, secs);
  })();

  const handleSubmitManualRun = (ev: React.FormEvent) => {
    ev.preventDefault();
    setMError(null);

    const dist = parseFloat(mDistance);
    const secs = parseDurationToSeconds(mDuration);
    if (!Number.isFinite(dist) || dist <= 0 || dist > 100) {
      setMError('Introduce una distancia válida en kilómetros (ej. 5.03 o 7.02).');
      return;
    }
    if (secs === null) {
      setMError('Introduce un tiempo válido en formato MM:SS (ej. 27:41 o 42:05).');
      return;
    }

    const durMin = Math.max(1, Math.round(secs / 60));
    const pace = calculatePaceSecPerKm(dist, secs);
    const splitsArr = mSplits
      .split(/[,–-]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setPendingCheckIn({
      draft: {
        date: mDate,
        dayKey: getDayKeyFromDate(mDate),
        modality: 'run',
        title: plan.title,
        location: plan.location,
        durationMin: durMin,
        estimatedKcalBurn: estimateWorkoutKcal({
          modality: 'run',
          weightKg: currentWeightKg,
          durationMin: durMin,
          distanceKm: dist,
        }),
        distanceKm: dist,
        avgPaceSecPerKm: pace,
        cadenceSpm: Math.max(0, parseInt(mCadence, 10) || 0),
        avgHr: Math.max(0, parseInt(mHr, 10) || 0),
        splits: splitsArr,
        pullupsTotal: 0,
        totalSets: 0,
        effortRpe: Math.max(1, Math.min(10, parseInt(mRpe, 10) || 7)),
        shoulderStatus: 'ok',
        lumbarStatus: mLumbar,
        sensations: ['Registro Apple Watch'],
        notes: mNotes.trim(),
        source: 'manual',
      },
      subtitle: `${dist.toFixed(2)} km · ${formatPace(pace)} · ${durMin} min`,
      toastMsg: `Carrera de ${dist.toFixed(2)} km guardada (${formatPace(pace)})`,
      onAfterSave: () => {
        setMDistance('');
        setMDuration('');
        setMCadence('');
        setMHr('');
        setMSplits('');
        setMNotes('');
        setSavingManual(false);
      },
    });
  };

  const gpsLivePace = gpsDistanceKm > 0.05 ? calculatePaceSecPerKm(gpsDistanceKm, gpsElapsedSec) : 0;
  const gpsInstantPace = gpsRollingPaceSec > 0 ? gpsRollingPaceSec : gpsLivePace;
  const gpsLiveZone = useMemo(
    () => (gpsInstantPace > 0 ? evaluatePaceZone(gpsInstantPace, gpsTargetBand) : null),
    [gpsInstantPace, gpsTargetBand]
  );
  const latest100mSplit = gps100mSplits[0] ?? null;
  const gpsSpeedKmh = computeSpeedKmh(gpsDistanceKm, gpsElapsedSec);
  const gpsTargetPct = computeTargetProgressPct(gpsDistanceKm, plan.targetDistanceKm);
  const gpsRemainingKm = Math.max(0, Number((plan.targetDistanceKm - gpsDistanceKm).toFixed(2)));
  const gpsEstimatedKcal =
    gpsElapsedSec === 0 && gpsDistanceKm === 0
      ? 0
      : estimateWorkoutKcal({
          modality: 'run',
          weightKg: currentWeightKg,
          durationMin: Math.max(0, gpsElapsedSec / 60),
          distanceKm: gpsDistanceKm,
        });
  const gpsSignal = classifyGpsAccuracy(gpsAccuracyM, gpsActive);

  if (guidedMode) {
    return (
      <>
        <RunGuidedPlayer
          plan={plan}
          initialStepIdx={guidedInitialStep}
          soundEnabled={soundEnabled}
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => {
            const next = !voiceEnabled;
            setVoiceEnabled(next);
            if (!next) stopCoachSpeech();
            else announceVoice('Coach de voz activado.', 'steady');
          }}
          onExit={() => setGuidedMode(false)}
          onOpenLiveRunTool={(targetTool) => {
            setGuidedMode(false);
            setToolMode(targetTool);
          }}
          onToast={onToast}
        />
        <WorkoutStartCountdownModal
          open={Boolean(pendingCountdown)}
          workoutTitle={pendingCountdown?.title || ''}
          subtitle={pendingCountdown?.subtitle}
          soundEnabled={soundEnabled}
          voiceEnabled={voiceEnabled}
          accent="emerald"
          onComplete={handleCountdownComplete}
          onCancel={() => setPendingCountdown(null)}
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* Two-Column Main Split on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Selected Session Plan + 4-Phase Guided Blueprint */}
        <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] overflow-hidden">
          <div className="relative h-36 w-full overflow-hidden border-b border-[#223047]">
            <img
              src={runTrackImg}
              alt={`${plan.title} en ${plan.location}`}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#111927] via-[#111927]/55 to-transparent" />
            <div className="absolute top-3 right-3">
              <button
                type="button"
                data-testid="edit-weekly-day-btn"
                onClick={() => {
                  if (onRequestEditWeeklyDay) {
                    onRequestEditWeeklyDay();
                  } else {
                    setEditingRun(true);
                  }
                }}
                aria-label={`Editar sesión de ${plan.dayLabel}`}
                className="min-h-[36px] px-3 rounded-xl bg-[#090e17]/85 backdrop-blur border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                Editar
              </button>
            </div>
            <div className="absolute bottom-3 left-4 right-4">
              <p className="text-xs font-bold text-emerald-300">
                {plan.dayLabel}
                {weeklyDayPlan?.horario ? ` · ${weeklyDayPlan.horario}` : ''} · {plan.targetPaceLabel}
              </p>
              <h2 className="font-display text-2xl font-bold text-white leading-tight mt-0.5">
                {plan.title}
              </h2>
            </div>
          </div>

          <div className="p-5 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-medium text-sky-300 inline-flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>{plan.location}</span>
              </p>
              {weeklyDayPlan?.descripcion ? (
                <div
                  data-testid={`weekly-run-detail-${selectedRunDay}`}
                  className="rounded-xl bg-[#090e17]/80 border border-[#223047] p-3.5 space-y-1.5 text-xs sm:text-sm text-slate-200 leading-relaxed"
                >
                  {weeklyDayPlan.descripcion
                    .split(/\n+/)
                    .map((l) => l.trim())
                    .filter(Boolean)
                    .map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                </div>
              ) : (
                <p className="text-sm text-slate-300 leading-relaxed">{plan.subtitle}</p>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleStartGuidedRun(0)}
              className="w-full min-h-[50px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Iniciar entrenamiento guiado ({guidedSteps.length} pasos)
            </button>

            {/* 4-Phase Visual Preview: Calentamiento, Estiramiento, Entrene, Enfriamiento */}
            <div className="space-y-3 border-t border-[#223047] pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Calentamiento · Estiramiento · Entrene · Enfriamiento
                </h3>
              </div>

              <div className="space-y-3">
                {guidedPhaseGroups.map((group) => (
                  <div key={group.key} className="space-y-1.5">
                    <p
                      className={`text-[11px] font-bold uppercase tracking-wider ${
                        group.tone === 'amber'
                          ? 'text-amber-300'
                          : group.tone === 'emerald'
                          ? 'text-emerald-300'
                          : 'text-sky-300'
                      }`}
                    >
                      {group.label}
                    </p>
                    <div className="space-y-1.5">
                      {group.items.map(({ step: st, index }) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => handleStartGuidedRun(index)}
                          className="w-full text-left rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 p-2.5 flex items-center gap-3 transition-colors cursor-pointer group"
                        >
                          <div className="w-16 h-12 rounded-lg bg-[#111927] border border-[#223047] p-0.5 flex items-center justify-center shrink-0 overflow-hidden">
                            <ExerciseSvg name={st.svg} compact />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-white truncate group-hover:text-emerald-300 transition-colors">
                              {st.title}
                            </div>
                            <div className="text-[11px] font-mono-num text-emerald-300 mt-0.5">
                              {st.metrics[0]?.[0]} · {st.metrics[0]?.[1]}
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-emerald-300 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-[#223047] pt-4">
              <h3 className="text-xs font-semibold text-slate-400">Claves de ejecución</h3>
              <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                {plan.cues.map((c, i) => (
                  <li key={i}>• {c}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Right Column: Interactive Tools */}
        <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          {/* 4-Tool Segmented Bar */}
          <div
            role="tablist"
            aria-label="Modo de registro de carrera"
            className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#090e17] border border-[#223047]"
          >
            {(
              [
                { id: 'apple_ai', label: 'Captura Apple' },
                { id: 'intervals', label: `Series ${totalReps}×${intervalDistM}` },
                { id: 'gps', label: 'GPS Brazalete' },
                { id: 'manual', label: 'Manual' },
              ] as Array<{ id: RunToolMode; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={toolMode === tab.id}
                onClick={() => setToolMode(tab.id)}
                className={`min-h-[42px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  toolMode === tab.id
                    ? 'bg-[#1a273d] text-white border border-slate-600/60'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Spanish Voice Coach Controls Bar (Visible for Series & GPS) */}
          {(toolMode === 'gps' || toolMode === 'intervals') && (
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    const next = !voiceEnabled;
                    setVoiceEnabled(next);
                    if (!next) stopCoachSpeech();
                    else
                      announceVoice(
                        'Coach de voz activado. Te avisaré del ritmo por kilómetro y cambios de ritmo.',
                        'steady'
                      );
                  }}
                  className={`min-h-[36px] px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                    voiceEnabled
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                      : 'bg-[#111927] border-[#223047] text-slate-400'
                  }`}
                >
                  {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {voiceEnabled ? 'Voz Coach ON' : 'Voz Coach OFF'}
                </button>
                <p className="text-xs text-slate-300 truncate">
                  {lastVoiceCue
                    ? lastVoiceCue.text
                    : 'Avisos de audio: ritmo del km, ritmo medio y alerta si subes o bajas el ritmo'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSpeakCurrentPaceNow}
                className="min-h-[34px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-sky-300 hover:text-white shrink-0 cursor-pointer"
              >
                {gpsActive ? 'Leer ritmo ahora' : 'Probar voz'}
              </button>
            </div>
          )}

          {/* TOOL 1: APPLE WATCH SCREENSHOT AI (FREE GEMINI) */}
          {toolMode === 'apple_ai' && (
            <div className="space-y-4">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  Importar captura de Apple Watch / Apple Entreno
                </h3>
                <p className="text-sm text-slate-400 mt-0.5">
                  Corre con tu Apple Watch con total precisión y sube aquí la captura del resumen. Extraemos distancia, ritmo, cadencia, pulso y parciales por km gratis.
                </p>
              </div>

              {!shotPreview ? (
                <label className="relative w-full min-h-[124px] rounded-2xl border border-dashed border-[#304363] bg-[#090e17] hover:border-emerald-400/60 transition-colors p-6 flex flex-col items-center justify-center gap-2 text-center cursor-pointer">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleSelectScreenshot}
                    className="sr-only"
                    aria-label="Seleccionar captura de entrenamiento"
                  />
                  <Upload className="w-6 h-6 text-emerald-400" />
                  <span className="text-sm font-semibold text-white">
                    Subir captura de pantalla (Apple, Strava, Garmin...)
                  </span>
                  <span className="text-xs text-slate-400">
                    Cualquier captura directa de tu galería del móvil
                  </span>
                </label>
              ) : (
                <div className="space-y-3">
                  <div className="relative rounded-xl overflow-hidden border border-[#223047] bg-[#090e17]">
                    <img
                      src={shotPreview}
                      alt="Vista previa captura Apple Entreno"
                      className="w-full max-h-64 object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setShotPreview(null);
                        setShotBase64(null);
                        setParsedRun(null);
                        setParseError(null);
                      }}
                      className="absolute top-3 right-3 min-h-[36px] px-3 rounded-lg bg-[#090e17]/90 border border-[#223047] text-xs font-semibold text-white cursor-pointer"
                    >
                      Cambiar foto
                    </button>
                  </div>

                  <div>
                    <label htmlFor="apple-shot-note" className="text-xs font-medium text-slate-300 block mb-1.5">
                      Nota opcional (sensaciones, rozaduras, viento...)
                    </label>
                    <input
                      id="apple-shot-note"
                      type="text"
                      value={shotNote}
                      onChange={(e) => setShotNote(e.target.value)}
                      placeholder="Ej. Muy buenas piernas en los últimos 2 km"
                      className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-emerald-400"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleAnalyzeScreenshot}
                    disabled={parsingShot}
                    className="w-full min-h-[48px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                  >
                    {parsingShot ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Leyendo captura con IA...
                      </>
                    ) : (
                      <>
                        <Camera className="w-4 h-4" /> Extraer datos de Apple Entreno
                      </>
                    )}
                  </button>
                </div>
              )}

              {parseError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3.5 text-xs text-rose-200">
                  {parseError}
                </div>
              )}

              {parsedRun && (
                <div className="rounded-xl bg-[#090e17] border border-emerald-500/40 p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-sm text-emerald-300">
                      Datos detectados · Revisa antes de guardar
                    </h4>
                    <span className="font-mono-num text-xs text-slate-400">{parsedRun.date}</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-2.5">
                      <div className="font-mono-num text-lg font-bold text-emerald-400">
                        {parsedRun.distanceKm.toFixed(2)} km
                      </div>
                      <div className="text-[11px] text-slate-400">Distancia</div>
                    </div>
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-2.5">
                      <div className="font-mono-num text-lg font-bold text-white">
                        {formatClock(parsedRun.durationSec)}
                      </div>
                      <div className="text-[11px] text-slate-400">Tiempo</div>
                    </div>
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-2.5">
                      <div className="font-mono-num text-lg font-bold text-sky-400">
                        {formatPace(parsedRun.avgPaceSecPerKm)}
                      </div>
                      <div className="text-[11px] text-slate-400">Ritmo</div>
                    </div>
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-2.5">
                      <div className="font-mono-num text-lg font-bold text-white">
                        {parsedRun.cadenceSpm > 0 ? `${parsedRun.cadenceSpm}` : '—'}
                      </div>
                      <div className="text-[11px] text-slate-400">Cadencia ppm</div>
                    </div>
                  </div>

                  {parsedRun.splits.length > 0 && (
                    <p className="text-xs text-slate-300 font-mono-num">
                      Parciales: {parsedRun.splits.join(' · ')}
                    </p>
                  )}
                  {parsedRun.summaryNote && (
                    <p className="text-xs text-slate-400">{parsedRun.summaryNote}</p>
                  )}

                  <button
                    type="button"
                    onClick={handleSaveParsedRun}
                    disabled={savingParsed}
                    className="w-full min-h-[46px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm cursor-pointer"
                  >
                    {savingParsed ? 'Guardando...' : 'Guardar carrera y sincronizar con Nutrición'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TOOL 2: INTERVALS INTERACTIVE STOPWATCH */}
          {toolMode === 'intervals' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-xl font-bold text-white">
                    Cronómetro de Series · {totalReps} × {intervalDistM} m
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Objetivo {formatShortRest(targetMinSec)}–{formatShortRest(targetMaxSec)} por serie · Recuperación automática {formatShortRest(targetRest)} con avisos sonoros.
                  </p>
                </div>
                <span className="font-mono-num text-sm font-bold text-emerald-400 shrink-0">
                  {intervalSplitsSec.length}/{totalReps}
                </span>
              </div>

              {/* Screen Wake Lock, Lock-Screen Counter & Optional Series GPS Controls */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="series-wakelock-toggle"
                  data-active={keepScreenAwakeOnSeries ? 'true' : 'false'}
                  data-locked-awake={seriesLockStatus.wakeLockActive ? 'true' : 'false'}
                  onClick={() => void handleToggleSeriesWakeLock()}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-1.5 cursor-pointer transition-colors ${
                    keepScreenAwakeOnSeries
                      ? seriesLockStatus.wakeLockActive
                        ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                        : 'bg-emerald-500/10 border-emerald-400/50 text-emerald-300'
                      : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {keepScreenAwakeOnSeries
                      ? seriesLockStatus.wakeLockActive
                        ? 'Pantalla fija ON'
                        : 'Pantalla fija: Auto'
                      : 'Pantalla fija: OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="series-lockscreen-toggle"
                  data-active={lockScreenCounterEnabled ? 'true' : 'false'}
                  onClick={() => void handleToggleLockScreenCounter()}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-1.5 cursor-pointer transition-colors ${
                    lockScreenCounterEnabled
                      ? 'bg-sky-500/15 border-sky-400/60 text-sky-300'
                      : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                  }`}
                >
                  {seriesLockStatus.notificationPermission === 'default' &&
                  lockScreenCounterEnabled ? (
                    <Bell className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">
                    {!lockScreenCounterEnabled
                      ? 'En bloqueo: OFF'
                      : seriesLockStatus.notificationPermission === 'granted'
                      ? 'En bloqueo: ON'
                      : seriesLockStatus.notificationPermission === 'default'
                      ? 'Aviso en bloqueo'
                      : 'En bloqueo: ON'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="series-gps-toggle"
                  data-active={seriesGpsEnabled ? 'true' : 'false'}
                  onClick={() => {
                    const next = !seriesGpsEnabled;
                    setSeriesGpsEnabled(next);
                    setSeriesGpsError(null);
                    onToast(
                      next
                        ? 'GPS ritmo cada 100 m activado para tus series'
                        : 'GPS en series desactivado'
                    );
                  }}
                  className={`col-span-2 sm:col-span-1 min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-1.5 cursor-pointer transition-colors ${
                    seriesGpsEnabled
                      ? 'bg-emerald-500/15 border-emerald-400 text-emerald-300'
                      : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                  }`}
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {seriesGpsEnabled ? 'GPS ritmo 100 m: ON' : 'GPS ritmo 100 m: OFF'}
                  </span>
                </button>
              </div>

              {/* Big Readout */}
              <div
                data-testid="series-timer-readout"
                data-phase={intervalPhase}
                className="rounded-2xl bg-[#090e17] border border-[#223047] p-6 text-center space-y-2"
              >
                <p className="text-xs font-semibold text-slate-400">
                  {intervalPhase === 'rest'
                    ? `Recuperación tras Serie ${intervalSplitsSec.length} · Siguiente: Serie ${intervalRepIdx + 1}`
                    : intervalPhase === 'done'
                    ? `Bloque ${totalReps} × ${intervalDistM} m finalizado`
                    : `Serie ${Math.min(intervalRepIdx + 1, totalReps)} de ${totalReps} · ${intervalDistM} m`}
                </p>
                <div
                  data-testid="series-timer-clock"
                  className={`font-mono-num text-5xl sm:text-6xl font-bold tracking-tight ${
                    intervalPhase === 'rest'
                      ? 'text-sky-400'
                      : intervalPhase === 'running'
                      ? 'text-emerald-400'
                      : 'text-white'
                  }`}
                >
                  {intervalPhase === 'rest'
                    ? formatClock(intervalRestLeft)
                    : formatClock(intervalElapsedSec)}
                </div>
                <p className="text-xs text-slate-400">
                  {intervalPhase === 'running'
                    ? `Banda objetivo: ${formatClock(targetMinSec)} – ${formatClock(targetMaxSec)} (${formatPace(Math.round(intervalElapsedSec / Math.max(0.05, intervalDistM / 1000)))})`
                    : intervalPhase === 'rest'
                    ? 'Camina o trota muy suave y suelta piernas'
                    : `Pulsa Iniciar en la salida del tramo de ${intervalDistM} m`}
                </p>
                {seriesGpsEnabled && intervalPhase === 'running' && (
                  <div
                    data-testid="series-gps-live-strip"
                    className="pt-2 flex flex-wrap items-center justify-center gap-2 text-xs"
                  >
                    <span className="px-2.5 py-1 rounded-lg bg-[#111927] border border-[#223047] font-mono-num text-slate-200">
                      GPS: <strong className="text-emerald-400">{seriesGpsMeters} m</strong> / {intervalDistM} m
                    </span>
                    {seriesGpsLastSplit && (
                      <span
                        className={`px-2.5 py-1 rounded-lg border font-semibold ${
                          seriesGpsLastSplit.status === 'on_target'
                            ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                            : seriesGpsLastSplit.status === 'above'
                            ? 'bg-sky-500/15 border-sky-400/50 text-sky-300'
                            : 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                        }`}
                      >
                        {seriesGpsLastSplit.metersMark} m · {formatSecPerKmShort(seriesGpsLastSplit.paceSecPerKm)}/km · {seriesGpsLastSplit.badgeLabel}
                      </span>
                    )}
                  </div>
                )}
                {seriesGpsError && (
                  <p className="text-xs text-amber-300 pt-1">{seriesGpsError}</p>
                )}
                {(intervalPhase === 'running' || intervalPhase === 'rest') && (
                  <p className="text-[11px] text-slate-400 pt-1">
                    {keepScreenAwakeOnSeries ? 'Pantalla protegida contra apagado' : 'Sin bloqueo de pantalla'}
                    {lockScreenCounterEnabled ? ' · Contador activo en pantalla bloqueada' : ''}
                  </p>
                )}
              </div>

              {/* Interval Action Buttons */}
              <div className="flex flex-wrap gap-2.5">
                {intervalPhase === 'idle' && (
                  <button
                    type="button"
                    onClick={handleStartIntervalRep}
                    className="w-full sm:w-auto sm:flex-1 min-h-[48px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4 shrink-0" /> Iniciar Serie {intervalRepIdx + 1}
                  </button>
                )}

                {intervalPhase === 'running' && (
                  <button
                    type="button"
                    onClick={handleCompleteIntervalRep}
                    className="w-full sm:w-auto sm:flex-1 min-h-[48px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Flag className="w-4 h-4 shrink-0" /> Registrar Serie {intervalRepIdx + 1} ({intervalDistM} m)
                  </button>
                )}

                {intervalPhase === 'rest' && (
                  <button
                    type="button"
                    onClick={handleSkipIntervalRest}
                    className="w-full sm:w-auto sm:flex-1 min-h-[48px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Timer className="w-4 h-4 shrink-0" /> Saltar descanso y preparar Serie {intervalRepIdx + 1}
                  </button>
                )}

                {intervalSplitsSec.length > 0 && (
                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={handleSaveIntervalSession}
                      disabled={savingIntervals}
                      className="flex-1 sm:flex-none min-h-[48px] px-5 rounded-xl bg-emerald-500/20 border border-emerald-400 text-emerald-300 hover:bg-emerald-500/30 font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4 shrink-0" /> Guardar ({intervalSplitsSec.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleResetIntervals}
                      aria-label="Reiniciar series"
                      className="min-h-[48px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Recorded Splits Table */}
              {intervalSplitsSec.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {intervalSplitsSec.map((sec, idx) => {
                    const inTarget = sec >= targetMinSec && sec <= targetMaxSec;
                    const fast = sec < targetMinSec;
                    return (
                      <div
                        key={idx}
                        className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex items-center justify-between"
                      >
                        <div>
                          <div className="text-[11px] text-slate-400">Serie {idx + 1}</div>
                          <div className="font-mono-num text-base font-bold text-white">
                            {formatClock(sec)}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold ${
                            inTarget
                              ? 'text-emerald-400'
                              : fast
                              ? 'text-sky-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {inTarget ? 'En zona' : fast ? 'Rápida' : 'Lenta'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TOOL 3: UPGRADED LIVE GPS ARMBAND COCKPIT */}
          {toolMode === 'gps' && (
            <div className="space-y-4">
              {/* Top Bar: Signal Quality + WakeLock + Fullscreen Armband */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                      gpsSignal.quality === 'excellent' || gpsSignal.quality === 'good'
                        ? 'bg-emerald-500/10 border-emerald-400/40 text-emerald-300'
                        : gpsSignal.quality === 'fair'
                        ? 'bg-sky-500/10 border-sky-400/40 text-sky-300'
                        : gpsSignal.quality === 'weak'
                        ? 'bg-amber-500/10 border-amber-400/40 text-amber-300'
                        : 'bg-[#090e17] border-[#223047] text-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden="true">
                      {[1, 2, 3, 4].map((bar) => (
                        <span
                          key={bar}
                          className={`w-1 rounded-sm transition-colors ${
                            bar <= gpsSignal.bars ? 'bg-current' : 'bg-slate-700'
                          }`}
                          style={{ height: `${bar * 25}%` }}
                        />
                      ))}
                    </span>
                    <span>{gpsSignal.label}</span>
                    <span className="font-mono-num text-[11px] opacity-80">{gpsSignal.detail}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleWakeLock}
                    className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                      wakeLockActive
                        ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    {wakeLockActive ? 'Pantalla fija' : 'Pantalla activa'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setArmbandFullscreen(true)}
                    className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-emerald-400" />
                    Modo Brazalete
                  </button>
                </div>
              </div>

              {/* Target Pace Band & 100m Voice Coach Config */}
              <div
                data-testid="gps-target-pace-bar"
                className="rounded-2xl bg-[#0b1220] border border-[#223047] p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                      Ritmo objetivo (aviso por encima / debajo)
                    </div>
                    <div
                      data-testid="gps-target-pace-value"
                      className="font-mono-num text-lg font-bold text-white mt-0.5"
                    >
                      {formatTargetPaceBandLabel(gpsTargetBand)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Hacer ritmo objetivo 5 segundos más rápido"
                      onClick={() => setGpsTargetBand((b) => shiftTargetPaceBand(b, -5))}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#142034] border border-[#243550] hover:border-sky-400/60 text-xs font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Minus className="w-3 h-3" /> 5s
                    </button>
                    <button
                      type="button"
                      aria-label="Hacer ritmo objetivo 5 segundos más lento"
                      onClick={() => setGpsTargetBand((b) => shiftTargetPaceBand(b, 5))}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#142034] border border-[#243550] hover:border-sky-400/60 text-xs font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> 5s
                    </button>
                    <button
                      type="button"
                      data-testid="gps-100m-voice-toggle"
                      data-active={announceEvery100m ? 'true' : 'false'}
                      onClick={() => {
                        const next = !announceEvery100m;
                        setAnnounceEvery100m(next);
                        onToast(
                          next
                            ? 'Coach de voz cada 100 m activado'
                            : 'Avisos cada 100 m silenciados (solo por km)'
                        );
                      }}
                      className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        announceEvery100m
                          ? 'bg-emerald-500/15 border-emerald-400/70 text-emerald-300'
                          : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                      }`}
                    >
                      {announceEvery100m ? (
                        <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>Cantar cada 100 m</span>
                    </button>
                  </div>
                </div>

                {/* Quick CNP Pace Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {GPS_TARGET_PRESETS.map((preset) => {
                    const selected =
                      Math.abs(gpsTargetBand.minSecPerKm - preset.band.minSecPerKm) <= 2 &&
                      Math.abs(gpsTargetBand.maxSecPerKm - preset.band.maxSecPerKm) <= 2;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setGpsTargetBand(preset.band)}
                        className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                          selected
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Hero Telemetry Cockpit */}
              <div className="rounded-2xl bg-[#080d16] border border-[#223047] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          gpsActive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                        }`}
                      />
                      <span>
                        {gpsActive
                          ? 'Registrando GPS en vivo · Avisos cada 100 m'
                          : gpsElapsedSec > 0
                          ? 'Carrera en pausa'
                          : `Objetivo · ${formatTargetPaceBandLabel(gpsTargetBand)}`}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span
                        data-testid="gps-distance-readout"
                        className="font-mono-num text-5xl sm:text-6xl font-bold tracking-tight text-emerald-400 leading-none"
                      >
                        {gpsDistanceKm.toFixed(2)}
                      </span>
                      <span className="text-lg font-semibold text-slate-400">
                        / {plan.targetDistanceKm} km
                      </span>
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                      Tiempo total
                    </div>
                    <div className="font-mono-num text-3xl sm:text-4xl font-bold text-white leading-tight">
                      {formatClock(gpsElapsedSec)}
                    </div>
                  </div>
                </div>

                {/* Live Over / On Target / Below Zone Banner */}
                {(gpsLiveZone || latest100mSplit) && (
                  <div
                    data-testid="gps-zone-banner"
                    data-zone={(latest100mSplit ?? gpsLiveZone)?.status}
                    className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                      (latest100mSplit?.status ?? gpsLiveZone?.status) === 'on_target'
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                        : (latest100mSplit?.status ?? gpsLiveZone?.status) === 'above'
                        ? 'bg-sky-500/15 border-sky-400/50 text-sky-200'
                        : 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold">
                      <span>
                        {(latest100mSplit ?? gpsLiveZone)?.badgeLabel}
                      </span>
                    </div>
                    {latest100mSplit && (
                      <span className="font-mono-num text-xs opacity-90">
                        Últimos 100 m ({latest100mSplit.metersMark} m): {formatSecPerKmShort(latest100mSplit.paceSecPerKm)}/km · {latest100mSplit.splitSec.toFixed(1)}s
                      </span>
                    )}
                  </div>
                )}

                {/* Progress bar toward target distance */}
                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-[#152033] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-500"
                      style={{ width: `${gpsTargetPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono-num">
                    <span>{gpsTargetPct}% completado</span>
                    <span>
                      {gpsRemainingKm > 0
                        ? `Faltan ${gpsRemainingKm.toFixed(2)} km`
                        : 'Objetivo de distancia alcanzado'}
                    </span>
                  </div>
                </div>

                {/* 4-Metric Secondary Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  <div className="rounded-xl bg-[#111927] border border-[#223047] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Activity className="w-3.5 h-3.5 text-sky-400" />
                      <span>Ritmo actual</span>
                    </div>
                    <div className="font-mono-num text-xl font-bold text-sky-300 mt-1">
                      {gpsInstantPace > 0 ? formatPace(gpsInstantPace).replace('/km', '') : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500">min/km</div>
                  </div>

                  <div className="rounded-xl bg-[#111927] border border-[#223047] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Timer className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Ritmo medio</span>
                    </div>
                    <div className="font-mono-num text-xl font-bold text-white mt-1">
                      {gpsLivePace > 0 ? formatPace(gpsLivePace).replace('/km', '') : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500">min/km</div>
                  </div>

                  <div className="rounded-xl bg-[#111927] border border-[#223047] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Gauge className="w-3.5 h-3.5 text-amber-400" />
                      <span>Velocidad</span>
                    </div>
                    <div className="font-mono-num text-xl font-bold text-white mt-1">
                      {gpsSpeedKmh > 0 ? gpsSpeedKmh.toFixed(1) : '0.0'}
                    </div>
                    <div className="text-[10px] text-slate-500">km/h</div>
                  </div>

                  <div className="rounded-xl bg-[#111927] border border-[#223047] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Flame className="w-3.5 h-3.5 text-rose-400" />
                      <span>Gasto est.</span>
                    </div>
                    <div className="font-mono-num text-xl font-bold text-white mt-1">
                      {gpsEstimatedKcal}
                    </div>
                    <div className="text-[10px] text-slate-500">kcal</div>
                  </div>
                </div>
              </div>

              {gpsError && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-3 text-xs text-amber-200">
                  {gpsError}
                </div>
              )}

              {/* Action Controls */}
              <div className="flex flex-wrap gap-2.5">
                {!gpsActive ? (
                  <button
                    type="button"
                    onClick={handleStartGps}
                    className="flex-1 min-h-[50px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Play className="w-4 h-4" />
                    {gpsElapsedSec > 0 ? 'Reanudar GPS' : 'Iniciar carrera GPS'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handlePauseGps}
                      className="flex-1 min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Pause className="w-4 h-4" /> Pausar
                    </button>
                    <button
                      type="button"
                      onClick={handleManualGpsLap}
                      className="min-h-[50px] px-4 rounded-xl bg-[#172234] border border-[#223047] hover:border-sky-400/60 text-white font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Flag className="w-4 h-4 text-sky-400" /> + Parcial
                    </button>
                  </>
                )}

                {gpsElapsedSec > 0 && !gpsActive && (
                  <>
                    <button
                      type="button"
                      onClick={handleFinishGpsRun}
                      className="min-h-[50px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" /> Finalizar y guardar
                    </button>
                    <button
                      type="button"
                      onClick={handleResetGps}
                      aria-label="Reiniciar carrera GPS"
                      className="min-h-[50px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {/* Live 100m Split Feed */}
              {gps100mSplits.length > 0 && (
                <div data-testid="gps-100m-splits" className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">
                      Parciales cada 100 m ({gps100mSplits.length})
                    </span>
                    <span className="text-slate-400 font-mono-num">
                      Objetivo {formatTargetPaceBandLabel(gpsTargetBand)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-0.5">
                    {gps100mSplits.map((entry) => (
                      <div
                        key={entry.markNumber}
                        className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {entry.metersMark} m · {entry.splitSec.toFixed(1)}s
                          </div>
                          <div className="font-mono-num text-sm font-bold text-white">
                            {formatSecPerKmShort(entry.paceSecPerKm)}/km
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${
                            entry.status === 'on_target'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : entry.status === 'above'
                              ? 'bg-sky-500/15 text-sky-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {entry.badgeLabel}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Structured Split Cards */}
              {gpsSplitEntries.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">
                      Parciales por kilómetro ({gpsSplitEntries.length})
                    </span>
                    <span className="text-slate-400 font-mono-num">
                      Último: {gpsSplitEntries[gpsSplitEntries.length - 1].label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {gpsSplitEntries.map((entry) => (
                      <div
                        key={entry.kmNumber}
                        className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-[11px] text-slate-400">
                            Km {entry.kmNumber}
                          </div>
                          <div className="font-mono-num text-base font-bold text-white">
                            {entry.label}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                            entry.status === 'faster'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : entry.status === 'slower'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {entry.status === 'faster'
                            ? 'Rápido'
                            : entry.status === 'slower'
                            ? 'Más lento'
                            : 'Estable'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Consejo brazalete iPhone: activa <strong className="text-slate-300">Pantalla activa</strong> o abre <strong className="text-slate-300">Modo Brazalete</strong> con dígitos grandes para leer el ritmo de un vistazo sin bloquear el GPS de iOS.
              </p>
            </div>
          )}

          {/* TOOL 4: MANUAL ENTRY (FROM APPLE WATCH) */}
          {toolMode === 'manual' && (
            <form onSubmit={handleSubmitManualRun} className="space-y-4" noValidate>
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  Registro manual · Datos de Apple Watch
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Introduce los datos de tu reloj tras correr. El ritmo medio y el gasto calórico para Nutrición se calculan al instante.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="run-date" className="text-xs font-medium text-slate-300 block mb-1">
                    Fecha
                  </label>
                  <input
                    id="run-date"
                    type="date"
                    value={mDate}
                    onChange={(e) => setMDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label htmlFor="run-distance" className="text-xs font-medium text-slate-300 block mb-1">
                    Distancia (km) *
                  </label>
                  <input
                    id="run-distance"
                    type="number"
                    step="0.01"
                    min="0.1"
                    placeholder="Ej. 7.02"
                    value={mDistance}
                    onChange={(e) => setMDistance(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label htmlFor="run-duration" className="text-xs font-medium text-slate-300 block mb-1">
                    Tiempo (MM:SS) *
                  </label>
                  <input
                    id="run-duration"
                    type="text"
                    placeholder="Ej. 42:05"
                    value={mDuration}
                    onChange={(e) => setMDuration(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              {liveManualPace !== null && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-emerald-200 font-medium">Ritmo medio calculado</span>
                  <span className="font-mono-num text-sm font-bold text-emerald-300">
                    {formatPace(liveManualPace)}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="run-cadence" className="text-xs font-medium text-slate-300 block mb-1">
                    Cadencia (ppm)
                  </label>
                  <input
                    id="run-cadence"
                    type="number"
                    placeholder="Ej. 169"
                    value={mCadence}
                    onChange={(e) => setMCadence(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label htmlFor="run-hr" className="text-xs font-medium text-slate-300 block mb-1">
                    FC Media (lpm)
                  </label>
                  <input
                    id="run-hr"
                    type="number"
                    placeholder="Ej. 158"
                    value={mHr}
                    onChange={(e) => setMHr(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label htmlFor="run-rpe" className="text-xs font-medium text-slate-300 block mb-1">
                    Esfuerzo (1–10)
                  </label>
                  <select
                    id="run-rpe"
                    value={mRpe}
                    onChange={(e) => setMRpe(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                      <option key={v} value={v}>
                        {v} / 10
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="run-splits" className="text-xs font-medium text-slate-300 block mb-1">
                    Parciales por km (separados por coma)
                  </label>
                  <input
                    id="run-splits"
                    type="text"
                    placeholder={`Ej. 5'56", 5'39", 5'21", 5'20", 5'14"`}
                    value={mSplits}
                    onChange={(e) => setMSplits(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white font-mono-num outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label htmlFor="run-lumbar" className="text-xs font-medium text-slate-300 block mb-1">
                    Sensación Lumbar
                  </label>
                  <select
                    id="run-lumbar"
                    value={mLumbar}
                    onChange={(e) => setMLumbar(e.target.value as BodyStatus)}
                    className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
                  >
                    <option value="ok">Sin molestias (OK)</option>
                    <option value="caution">Tensión leve</option>
                    <option value="pain">Molestia / Dolor</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="run-notes" className="text-xs font-medium text-slate-300 block mb-1">
                  Notas de la carrera
                </label>
                <input
                  id="run-notes"
                  type="text"
                  placeholder="Ej. Progresión limpia, revisar calcetines por rozadura..."
                  value={mNotes}
                  onChange={(e) => setMNotes(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-sm text-white outline-none focus:border-emerald-400"
                />
              </div>

              {mError && (
                <p role="alert" className="text-xs text-rose-300 font-medium">
                  {mError}
                </p>
              )}

              <button
                type="submit"
                disabled={savingManual}
                className="w-full min-h-[48px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
              >
                {savingManual ? 'Guardando...' : 'Registrar carrera en historial'}
              </button>
            </form>
          )}
        </section>
      </div>

      {editingRun && (selectedRunDay === 'lunes' || selectedRunDay === 'miercoles' || selectedRunDay === 'viernes') && (
        <RunPlanEditorModal
          plan={plan}
          onSave={async (nextPlan) => {
            await onSaveRunPlan(selectedRunDay, nextPlan);
            onToast(`Sesión de ${plan.dayLabel} actualizada`);
          }}
          onResetDefault={async () => {
            await onResetRunPlan(selectedRunDay);
            onToast(`Plan base de ${plan.dayLabel} restaurado`);
          }}
          onClose={() => setEditingRun(false)}
        />
      )}

      {/* Fullscreen High-Contrast Outdoor Armband HUD */}
      {armbandFullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Modo Brazalete GPS en pantalla completa"
          className="fixed inset-0 z-[60] bg-[#03060c] text-white flex flex-col justify-between p-5 sm:p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-emerald-400">
                Modo Brazalete · {plan.dayLabel}
              </div>
              <div className="text-sm text-slate-400 mt-0.5">
                {gpsSignal.label} · {gpsSignal.detail}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setArmbandFullscreen(false)}
              className="min-h-[44px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Minimize2 className="w-4 h-4" /> Salir
            </button>
          </div>

          <div className="max-w-xl w-full mx-auto space-y-6 text-center">
            <div>
              <div className="text-xs uppercase tracking-widest text-slate-400">Distancia</div>
              <div className="font-mono-num text-7xl sm:text-8xl font-black text-emerald-400 tracking-tight leading-none mt-1">
                {gpsDistanceKm.toFixed(2)}
                <span className="text-2xl sm:text-3xl font-bold text-slate-400 ml-2">km</span>
              </div>
              <div className="mt-3 h-2.5 w-full rounded-full bg-[#152033] overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                  style={{ width: `${gpsTargetPct}%` }}
                />
              </div>
              <div className="text-xs font-mono-num text-slate-400 mt-1.5">
                Objetivo {plan.targetDistanceKm} km · {gpsTargetPct}%
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-2xl bg-[#0b1220] border border-[#223047] p-4">
                <div className="text-xs uppercase tracking-wider text-slate-400">Tiempo</div>
                <div className="font-mono-num text-4xl sm:text-5xl font-bold text-white mt-1">
                  {formatClock(gpsElapsedSec)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#0b1220] border border-[#223047] p-4">
                <div className="text-xs uppercase tracking-wider text-slate-400">Ritmo /km</div>
                <div className="font-mono-num text-4xl sm:text-5xl font-bold text-sky-400 mt-1">
                  {gpsInstantPace > 0 ? formatPace(gpsInstantPace).replace('/km', '') : '—'}
                </div>
              </div>
            </div>

            {(latest100mSplit || gpsLiveZone) && (
              <div
                className={`rounded-2xl border px-4 py-3 text-sm font-bold ${
                  (latest100mSplit?.status ?? gpsLiveZone?.status) === 'on_target'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : (latest100mSplit?.status ?? gpsLiveZone?.status) === 'above'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-amber-500/20 border-amber-400 text-amber-200'
                }`}
              >
                {(latest100mSplit ?? gpsLiveZone)?.badgeLabel}
                {latest100mSplit && (
                  <span className="font-mono-num font-normal opacity-90 ml-2">
                    ({latest100mSplit.metersMark} m · {formatSecPerKmShort(latest100mSplit.paceSecPerKm)}/km)
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="max-w-xl w-full mx-auto grid grid-cols-2 gap-3">
            {!gpsActive ? (
              <button
                type="button"
                onClick={handleStartGps}
                className="col-span-2 min-h-[60px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-black text-base inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-5 h-5" />
                {gpsElapsedSec > 0 ? 'Reanudar GPS' : 'Iniciar carrera GPS'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handlePauseGps}
                  className="min-h-[60px] rounded-2xl bg-amber-400 text-slate-950 font-black text-base inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Pause className="w-5 h-5" /> Pausar
                </button>
                <button
                  type="button"
                  onClick={handleManualGpsLap}
                  className="min-h-[60px] rounded-2xl bg-[#162236] border border-[#2a3b57] text-white font-bold text-base inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Flag className="w-5 h-5 text-sky-400" /> + Parcial
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleSpeakCurrentPaceNow}
              className="min-h-[50px] rounded-2xl bg-[#111927] border border-[#223047] text-sky-300 font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" /> Leer ritmo
            </button>
            {gpsElapsedSec > 0 && !gpsActive ? (
              <button
                type="button"
                onClick={handleFinishGpsRun}
                className="min-h-[50px] rounded-2xl bg-sky-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Check className="w-4 h-4" /> Guardar
              </button>
            ) : (
              <button
                type="button"
                onClick={handleToggleWakeLock}
                className={`min-h-[50px] rounded-2xl border text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
                  wakeLockActive
                    ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                    : 'bg-[#111927] border-[#223047] text-slate-300'
                }`}
              >
                <Sun className="w-4 h-4" /> {wakeLockActive ? 'Pantalla fija' : 'Mantener ON'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Universal PREPARADO · 3 · 2 · 1 · ¡YA! Workout Start Countdown */}
      <WorkoutStartCountdownModal
        open={Boolean(pendingCountdown)}
        workoutTitle={pendingCountdown?.title || ''}
        subtitle={pendingCountdown?.subtitle}
        soundEnabled={soundEnabled}
        voiceEnabled={voiceEnabled}
        accent="emerald"
        onComplete={handleCountdownComplete}
        onCancel={() => setPendingCountdown(null)}
      />

      {/* Mandatory Post-Workout Shoulder & Lumbar Check-in before sending report to Raúl */}
      <PostWorkoutCheckInModal
        open={Boolean(pendingCheckIn)}
        workoutTitle={pendingCheckIn?.draft.title || plan.title}
        subtitle={pendingCheckIn?.subtitle}
        initialShoulder={pendingCheckIn?.draft.shoulderStatus || 'ok'}
        initialLumbar={pendingCheckIn?.draft.lumbarStatus || 'ok'}
        initialRpe={pendingCheckIn?.draft.effortRpe || 7}
        saving={confirmingCheckIn}
        onConfirm={(res) => void handleConfirmRunCheckIn(res)}
        onCancel={() => setPendingCheckIn(null)}
      />
    </div>
  );
};
