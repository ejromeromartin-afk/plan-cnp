import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Flag,
  Loader2,
  MapPin,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Sun,
  Timer,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BodyStatus,
  ParsedAppleRun,
  RunDayId,
  RunWorkoutPlan,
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
import { formatShortRest } from '../utils/planUtils';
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
import { RunPlanEditorModal } from './RunPlanEditorModal';

interface RunningWorkspaceProps {
  selectedRunDay: RunDayId;
  onSelectRunDay: (day: RunDayId) => void;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  currentWeightKg: number;
  soundEnabled: boolean;
  onSaveRunPlan: (day: RunDayId, plan: RunWorkoutPlan) => Promise<void>;
  onResetRunPlan: (day: RunDayId) => Promise<void>;
  onSaveRun: (
    payload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onToast: (msg: string) => void;
}

type RunToolMode = 'intervals' | 'gps' | 'apple_ai' | 'manual';

export const RunningWorkspace: React.FC<RunningWorkspaceProps> = ({
  selectedRunDay,
  onSelectRunDay,
  runPlans,
  currentWeightKg,
  soundEnabled,
  onSaveRunPlan,
  onResetRunPlan,
  onSaveRun,
  onToast,
}) => {
  const plan = runPlans[selectedRunDay];
  const [editingRun, setEditingRun] = useState(false);
  const [toolMode, setToolMode] = useState<RunToolMode>(
    plan.isInterval ? 'intervals' : 'apple_ai'
  );

  // Switch default tool smartly when switching to an interval session
  useEffect(() => {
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

  useEffect(() => {
    if (intervalPhase === 'running') {
      const id = window.setInterval(() => {
        setIntervalElapsedSec((s) => s + 1);
      }, 1000);
      return () => window.clearInterval(id);
    }
    if (intervalPhase === 'rest') {
      const id = window.setInterval(() => {
        setIntervalRestLeft((prev) => {
          const next = prev - 1;
          if (next <= 3 && next > 0) playBeep(soundRef.current, 720, 0.09);
          const restCue = buildRestCountdownCue(next, `Salida Serie ${intervalRepIdx + 1}`);
          if (restCue) {
            speakCoachES(restCue, voiceRef.current, { interrupt: next <= 3 });
          }
          if (next <= 0) {
            playBeep(soundRef.current, 1046, 0.25, 0.24);
            vibratePulse([150, 80, 150]);
            setIntervalPhase('idle');
            setIntervalElapsedSec(0);
            onToast(`Recuperación lista · Salida Serie ${intervalRepIdx + 1}/${totalReps}`);
            return 0;
          }
          return next;
        });
      }, 1000);
      return () => window.clearInterval(id);
    }
    return undefined;
  }, [intervalPhase, intervalRepIdx, totalReps, onToast]);

  const handleStartIntervalRep = () => {
    unlockAudio(soundEnabled);
    playBeep(soundEnabled, 880, 0.12);
    setIntervalElapsedSec(0);
    setIntervalPhase('running');
    announceVoice(`Serie ${intervalRepIdx + 1} de ${totalReps}. ¡Salida!`, 'steady');
  };

  const handleCompleteIntervalRep = () => {
    unlockAudio(soundEnabled);
    const repTime = Math.max(1, intervalElapsedSec);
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
      setIntervalPhase('done');
      onToast(`${totalReps} × ${intervalDistM} m completadas`);
    } else {
      setIntervalRepIdx(nextSplits.length);
      setIntervalRestLeft(targetRest);
      setIntervalPhase('rest');
    }
  };

  const handleResetIntervals = () => {
    setIntervalPhase('idle');
    setIntervalRepIdx(0);
    setIntervalElapsedSec(0);
    setIntervalRestLeft(targetRest);
    setIntervalSplitsSec([]);
  };

  const handleSaveIntervalSession = async () => {
    if (intervalSplitsSec.length === 0) return;
    setSavingIntervals(true);
    try {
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
      await onSaveRun({
        date: getTodayISO(),
        dayKey: selectedRunDay,
        modality: 'run',
        title: `Series ${intervalSplitsSec.length} × ${intervalDistM} m · Turia`,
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
      });
      handleResetIntervals();
      onToast(`Series ${intervalSplitsSec.length}×${intervalDistM} m guardadas y sincronizadas`);
    } finally {
      setSavingIntervals(false);
    }
  };

  // -------------------- 2. GPS ARMBAND LIVE MODE --------------------
  const [gpsActive, setGpsActive] = useState(false);
  const [gpsElapsedSec, setGpsElapsedSec] = useState(0);
  const [gpsDistanceKm, setGpsDistanceKm] = useState(0);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsSplits, setGpsSplits] = useState<string[]>([]);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lon: number } | null>(null);
  const lastKmMarkRef = useRef<{ km: number; sec: number }>({ km: 0, sec: 0 });
  const prevKmSplitSecRef = useRef<number | null>(null);
  const gpsElapsedRef = useRef(0);
  const gpsDistRef = useRef(0);
  const rollingAnchorRef = useRef<{ km: number; sec: number }>({ km: 0, sec: 0 });
  const wakeLockRef = useRef<WakeLockController | null>(null);

  gpsElapsedRef.current = gpsElapsedSec;
  gpsDistRef.current = gpsDistanceKm;

  useEffect(() => {
    if (!gpsActive) return;
    const id = window.setInterval(() => {
      setGpsElapsedSec((s) => {
        const nextSec = s + 1;
        // Every 60s mid-run, check rolling pace vs average pace if runner has covered >= 250m
        if (nextSec > 0 && nextSec % 60 === 0 && gpsDistRef.current >= 0.25) {
          const deltaKm = gpsDistRef.current - rollingAnchorRef.current.km;
          const deltaSec = nextSec - rollingAnchorRef.current.sec;
          rollingAnchorRef.current = { km: gpsDistRef.current, sec: nextSec };
          if (deltaKm >= 0.08 && deltaSec >= 30) {
            const currentPaceSec = calculatePaceSecPerKm(deltaKm, deltaSec);
            const avgPaceSec = calculatePaceSecPerKm(gpsDistRef.current, nextSec);
            const res = buildRollingPaceCheckAnnouncement({ currentPaceSec, avgPaceSec });
            announceVoice(res.text, res.trend, false);
          }
        }
        return nextSec;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [gpsActive]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (wakeLockRef.current) {
        void wakeLockRef.current.release();
      }
    };
  }, []);

  const handleToggleWakeLock = async () => {
    if (wakeLockActive && wakeLockRef.current) {
      await wakeLockRef.current.release();
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }
    const ctrl = await requestScreenWakeLock();
    if (ctrl) {
      wakeLockRef.current = ctrl;
      setWakeLockActive(true);
      onToast('Pantalla activa para brazalete');
    } else {
      onToast('Tu navegador no permite bloqueo de pantalla automático');
    }
  };

  const handleStartGps = () => {
    unlockAudio(soundEnabled);
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('Este navegador no soporta GPS. Usa tu Apple Watch e importa la captura.');
      return;
    }
    setGpsActive(true);
    announceVoice(
      gpsElapsedSec > 0
        ? 'Carrera reanudada. Coach de ritmo activo.'
        : `Inicio de carrera, ${plan.title}. Te avisaré de tu ritmo por kilómetro y cambios de ritmo.`,
      'steady'
    );
    void requestScreenWakeLock().then((ctrl) => {
      if (ctrl) {
        wakeLockRef.current = ctrl;
        setWakeLockActive(true);
      }
    });

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        setGpsAccuracyM(Math.round(accuracy));
        if (accuracy > 45) return; // Filter noisy jumps
        if (lastCoordsRef.current) {
          const deltaKm = haversineDistanceKm(
            lastCoordsRef.current.lat,
            lastCoordsRef.current.lon,
            latitude,
            longitude
          );
          if (deltaKm >= 0.004 && deltaKm <= 0.25) {
            setGpsDistanceKm((prev) => {
              const next = prev + deltaKm;
              const nextWholeKm = Math.floor(next);
              if (nextWholeKm > lastKmMarkRef.current.km) {
                const nowSec = gpsElapsedRef.current;
                const splitSec = Math.max(60, nowSec - lastKmMarkRef.current.sec);
                const avgPaceSec = calculatePaceSecPerKm(next, nowSec);
                const prevSplit = prevKmSplitSecRef.current;

                lastKmMarkRef.current = { km: nextWholeKm, sec: nowSec };
                prevKmSplitSecRef.current = splitSec;
                rollingAnchorRef.current = { km: next, sec: nowSec };

                const splitTxt = `${Math.floor(splitSec / 60)}'${String(splitSec % 60).padStart(2, '0')}"`;
                setGpsSplits((s) => [...s, splitTxt]);
                playBeep(soundRef.current, 1000, 0.16);

                const msg = buildPaceTrendAnnouncement({
                  kmNumber: nextWholeKm,
                  splitSec,
                  avgPaceSec,
                  prevSplitSec: prevSplit,
                });
                announceVoice(msg.text, msg.trend);
              }
              return next;
            });
          }
        }
        lastCoordsRef.current = { lat: latitude, lon: longitude };
      },
      (err) => {
        setGpsError(`GPS no disponible (${err.message}). Puedes seguir con cronómetro o usar tu Apple Watch.`);
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
  };

  const handlePauseGps = () => {
    setGpsActive(false);
    announceVoice('Carrera en pausa.', 'steady');
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    lastCoordsRef.current = null;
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
    const splitTxt = `${Math.floor(lapSec / 60)}'${String(lapSec % 60).padStart(2, '0')}"`;
    setGpsSplits((prev) => [...prev, splitTxt]);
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
        'Coach de voz activo. Te avisaré de tu ritmo por kilómetro, tu ritmo medio y si subes o bajas el ritmo.',
        'steady'
      );
      return;
    }
    const avgPaceSec = calculatePaceSecPerKm(gpsDistanceKm, gpsElapsedSec);
    const deltaKm = gpsDistanceKm - rollingAnchorRef.current.km;
    const deltaSec = gpsElapsedSec - rollingAnchorRef.current.sec;
    const currentPaceSec =
      deltaKm >= 0.05 && deltaSec >= 10
        ? calculatePaceSecPerKm(deltaKm, deltaSec)
        : avgPaceSec;
    const res = buildRollingPaceCheckAnnouncement({ currentPaceSec, avgPaceSec });
    announceVoice(res.text, res.trend);
  };

  const handleFinishGpsRun = async () => {
    handlePauseGps();
    if (wakeLockRef.current) {
      await wakeLockRef.current.release();
      wakeLockRef.current = null;
      setWakeLockActive(false);
    }
    const dist = Number(gpsDistanceKm.toFixed(2));
    const durMin = Math.max(1, Math.round(gpsElapsedSec / 60));
    const pace = dist > 0.05 ? calculatePaceSecPerKm(dist, gpsElapsedSec) : 0;

    await onSaveRun({
      date: getTodayISO(),
      dayKey: selectedRunDay,
      modality: 'run',
      title: `${plan.title} · GPS Turia`,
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
      notes: 'Medido en vivo desde el iPhone en brazalete.',
      source: 'gps',
    });

    setGpsElapsedSec(0);
    setGpsDistanceKm(0);
    setGpsSplits([]);
    lastKmMarkRef.current = { km: 0, sec: 0 };
    prevKmSplitSecRef.current = null;
    rollingAnchorRef.current = { km: 0, sec: 0 };
    onToast('Carrera GPS guardada y sincronizada');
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

  const handleSelectScreenshot = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setParsedRun(null);
    try {
      const compressed = await compressScreenshotFile(file);
      setShotPreview(compressed.dataUrl);
      setShotBase64(compressed.base64);
      setShotMime(compressed.mimeType);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'No se pudo cargar la captura.');
    }
  };

  const handleAnalyzeScreenshot = async () => {
    if (!shotBase64 || parsingShot) return;
    setParsingShot(true);
    setParseError(null);
    try {
      const resp = await fetch('/api/parse-apple-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: shotBase64,
          mimeType: shotMime,
          note: shotNote,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; data?: ParsedAppleRun; error?: string };
      if (!resp.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudo analizar la captura de Apple Entreno.');
      }
      setParsedRun({
        ...json.data,
        date: json.data.date && /^\d{4}-\d{2}-\d{2}$/.test(json.data.date) ? json.data.date : getTodayISO(),
      });
      onToast('Captura de Apple Entreno leída');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Error analizando la captura.');
    } finally {
      setParsingShot(false);
    }
  };

  const handleSaveParsedRun = async () => {
    if (!parsedRun) return;
    setSavingParsed(true);
    try {
      const durMin = Math.max(1, Math.round((parsedRun.durationSec || 0) / 60));
      const pace =
        parsedRun.avgPaceSecPerKm > 0
          ? parsedRun.avgPaceSecPerKm
          : calculatePaceSecPerKm(parsedRun.distanceKm, parsedRun.durationSec);
      const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(parsedRun.date) ? parsedRun.date : getTodayISO();

      await onSaveRun({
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
      });

      setShotPreview(null);
      setShotBase64(null);
      setShotNote('');
      setParsedRun(null);
      onToast('Carrera de Apple Watch guardada y sincronizada');
    } finally {
      setSavingParsed(false);
    }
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

  const handleSubmitManualRun = async (ev: React.FormEvent) => {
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

    setSavingManual(true);
    try {
      const durMin = Math.max(1, Math.round(secs / 60));
      const pace = calculatePaceSecPerKm(dist, secs);
      const splitsArr = mSplits
        .split(/[,–-]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      await onSaveRun({
        date: mDate,
        dayKey: getDayKeyFromDate(mDate),
        modality: 'run',
        title: `${plan.title} · Turia`,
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
      });

      setMDistance('');
      setMDuration('');
      setMCadence('');
      setMHr('');
      setMSplits('');
      setMNotes('');
      onToast(`Carrera de ${dist.toFixed(2)} km guardada (${formatPace(pace)})`);
    } finally {
      setSavingManual(false);
    }
  };

  const gpsLivePace = gpsDistanceKm > 0.05 ? calculatePaceSecPerKm(gpsDistanceKm, gpsElapsedSec) : 0;

  return (
    <div className="space-y-6">
      {/* Header + 3-Day Running Plan Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-400">
            Antiguo Cauce del Río Turia · Objetivo 1.000 m &lt; 3:20
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white mt-1">
            Carrera & Series Turia
          </h1>
        </div>

        <div className="inline-grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#111927] border border-[#223047]">
          {(['lunes', 'miercoles', 'viernes'] as RunDayId[]).map((dayId) => {
            const active = selectedRunDay === dayId;
            const p = runPlans[dayId];
            const shortLabel =
              dayId === 'lunes'
                ? `Lun · ${p.targetDistanceKm} km`
                : dayId === 'miercoles'
                ? p.isInterval
                  ? `Mié · ${p.intervalReps || 6}×${p.intervalDistanceM || 400}m`
                  : `Mié · ${p.targetDistanceKm} km`
                : `Vie · ${p.targetDistanceKm} km`;
            return (
              <button
                key={dayId}
                type="button"
                onClick={() => onSelectRunDay(dayId)}
                className={`min-h-[42px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Two-Column Main Split on Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Selected Session Plan */}
        <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-emerald-400">
                {plan.dayLabel} · {plan.targetPaceLabel}
              </p>
              <h2 className="font-display text-2xl font-bold text-white mt-1">{plan.title}</h2>
              <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">{plan.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => setEditingRun(true)}
              aria-label={`Editar sesión de ${plan.dayLabel}`}
              className="min-h-[38px] px-3 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-emerald-400" />
              Editar
            </button>
          </div>

          <div className="space-y-2.5 border-t border-[#223047] pt-4">
            <h3 className="text-xs font-semibold text-slate-400">Estructura de la sesión</h3>
            <ol className="space-y-2">
              {plan.structure.map((line, i) => (
                <li key={i} className="flex items-start gap-2.5 text-sm text-slate-200 leading-relaxed">
                  <span className="font-mono-num text-xs font-bold text-emerald-400 mt-0.5">
                    0{i + 1}.
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="space-y-2 border-t border-[#223047] pt-4">
            <h3 className="text-xs font-semibold text-slate-400">Claves de ejecución</h3>
            <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
              {plan.cues.map((c, i) => (
                <li key={i}>• {c}</li>
              ))}
            </ul>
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

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleSelectScreenshot}
                className="hidden"
                aria-label="Seleccionar captura de Apple Entreno"
              />

              {!shotPreview ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[124px] rounded-2xl border border-dashed border-[#304363] bg-[#090e17] hover:border-emerald-400/60 transition-colors p-6 flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                >
                  <Upload className="w-6 h-6 text-emerald-400" />
                  <span className="text-sm font-semibold text-white">
                    Subir captura de pantalla de Apple Entreno
                  </span>
                  <span className="text-xs text-slate-400">
                    JPG, PNG o captura directa de tu galería de iPhone
                  </span>
                </button>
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
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    Cronómetro de Series · {totalReps} × {intervalDistM} m
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Objetivo {formatShortRest(targetMinSec)}–{formatShortRest(targetMaxSec)} por serie · Recuperación automática {formatShortRest(targetRest)} con avisos sonoros.
                  </p>
                </div>
                <span className="font-mono-num text-sm font-bold text-emerald-400">
                  {intervalSplitsSec.length}/{totalReps}
                </span>
              </div>

              {/* Big Readout */}
              <div className="rounded-2xl bg-[#090e17] border border-[#223047] p-6 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-400">
                  {intervalPhase === 'rest'
                    ? `Recuperación tras Serie ${intervalSplitsSec.length} · Siguiente: Serie ${intervalRepIdx + 1}`
                    : intervalPhase === 'done'
                    ? `Bloque ${totalReps} × ${intervalDistM} m finalizado`
                    : `Serie ${Math.min(intervalRepIdx + 1, totalReps)} de ${totalReps} · ${intervalDistM} m`}
                </p>
                <div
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
              </div>

              {/* Interval Action Buttons */}
              <div className="flex flex-wrap gap-2.5">
                {intervalPhase === 'idle' && (
                  <button
                    type="button"
                    onClick={handleStartIntervalRep}
                    className="flex-1 min-h-[48px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4" /> Iniciar Serie {intervalRepIdx + 1}
                  </button>
                )}

                {intervalPhase === 'running' && (
                  <button
                    type="button"
                    onClick={handleCompleteIntervalRep}
                    className="flex-1 min-h-[48px] rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Flag className="w-4 h-4" /> Registrar Serie {intervalRepIdx + 1} ({intervalDistM} m)
                  </button>
                )}

                {intervalPhase === 'rest' && (
                  <button
                    type="button"
                    onClick={() => {
                      setIntervalPhase('idle');
                      setIntervalElapsedSec(0);
                    }}
                    className="flex-1 min-h-[48px] rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Timer className="w-4 h-4" /> Saltar descanso y preparar Serie {intervalRepIdx + 1}
                  </button>
                )}

                {intervalSplitsSec.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleSaveIntervalSession}
                      disabled={savingIntervals}
                      className="min-h-[48px] px-5 rounded-xl bg-emerald-500/20 border border-emerald-400 text-emerald-300 hover:bg-emerald-500/30 font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" /> Guardar ({intervalSplitsSec.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleResetIntervals}
                      aria-label="Reiniciar series"
                      className="min-h-[48px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </>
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

          {/* TOOL 3: LIVE GPS ARMBAND MODE */}
          {toolMode === 'gps' && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    Modo Brazalete · GPS en Vivo
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Diseñado para llevar el iPhone en el brazalete con pantalla activa. En iOS, bloquear la pantalla pausa el GPS del navegador.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleWakeLock}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    wakeLockActive
                      ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                      : 'bg-[#090e17] border-[#223047] text-slate-300'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  {wakeLockActive ? 'Pantalla fija' : 'Mantener encendida'}
                </button>
              </div>

              <div className="rounded-2xl bg-[#090e17] border border-[#223047] p-5 grid grid-cols-3 gap-3 text-center">
                <div>
                  <div className="font-mono-num text-2xl sm:text-3xl font-bold text-white">
                    {formatClock(gpsElapsedSec)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">Tiempo</div>
                </div>
                <div>
                  <div className="font-mono-num text-2xl sm:text-3xl font-bold text-emerald-400">
                    {gpsDistanceKm.toFixed(2)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">km</div>
                </div>
                <div>
                  <div className="font-mono-num text-2xl sm:text-3xl font-bold text-sky-400">
                    {gpsLivePace > 0 ? formatPace(gpsLivePace).replace('/km', '') : '—'}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">Ritmo /km</div>
                </div>
              </div>

              {gpsAccuracyM !== null && (
                <p className="text-xs text-slate-400 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  Precisión GPS actual: ±{gpsAccuracyM} m
                </p>
              )}

              {gpsError && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-3 text-xs text-amber-200">
                  {gpsError}
                </div>
              )}

              <div className="flex flex-wrap gap-2.5">
                {!gpsActive ? (
                  <button
                    type="button"
                    onClick={handleStartGps}
                    className="flex-1 min-h-[48px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    {gpsElapsedSec > 0 ? 'Reanudar GPS' : 'Iniciar carrera GPS'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handlePauseGps}
                      className="flex-1 min-h-[48px] rounded-xl bg-amber-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Pause className="w-4 h-4" /> Pausar
                    </button>
                    <button
                      type="button"
                      onClick={handleManualGpsLap}
                      className="min-h-[48px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-white font-semibold text-sm cursor-pointer"
                    >
                      + Parcial
                    </button>
                  </>
                )}

                {gpsElapsedSec > 0 && !gpsActive && (
                  <button
                    type="button"
                    onClick={handleFinishGpsRun}
                    className="min-h-[48px] px-5 rounded-xl bg-sky-400 text-slate-950 font-bold text-sm cursor-pointer"
                  >
                    Finalizar y guardar
                  </button>
                )}
              </div>

              {gpsSplits.length > 0 && (
                <p className="text-xs font-mono-num text-slate-300">
                  Parciales registrados: {gpsSplits.join(' · ')}
                </p>
              )}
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

      {editingRun && (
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
    </div>
  );
};
