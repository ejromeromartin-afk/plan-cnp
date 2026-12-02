import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { StudyHistoryRecord } from '../types/study';
import type { AthleteProfile, BodyWeightEntry, WorkoutLog } from '../types/training';
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import { project1000mSeconds } from '../utils/trainingMath';

const SHARE_CODE_KEY = 'plan_cnp_coach_share_code_v1';
const WHATSAPP_AUTO_PROMPT_KEY = 'plan_cnp_whatsapp_auto_prompt_v1';

export interface CoachSnapshotWorkout {
  date: string;
  title: string;
  modality: string;
  durationMin: number;
  distanceKm: number;
  avgPaceSecPerKm: number;
  pullupsTotal: number;
  effortRpe: number;
}

export interface CoachSnapshotWeight {
  date: string;
  weightKg: number;
}

export interface CoachSnapshotTest {
  date: string;
  label: string;
  score: number;
  correct: number;
  total: number;
}

export interface CoachSnapshotDoc {
  ownerId: string;
  shareCode: string;
  athleteName: string;
  target1000mSec: number;
  projected1000mSec: number;
  currentPullupsMax: number;
  targetPullups: number;
  currentWeightKg: number;
  targetWeightKg: number;
  todayKcal: number;
  targetKcal: number;
  todayProt: number;
  targetProt: number;
  scheduleDailyPct: number;
  scheduleWeeklyPct: number;
  scheduleMonthlyPct: number;
  studyAvgScore: number;
  studyCutoff: number;
  studyTestsCount: number;
  studyBankCount: number;
  recentWorkouts: CoachSnapshotWorkout[];
  recentWeights: CoachSnapshotWeight[];
  recentTests: CoachSnapshotTest[];
}

function generateShareCode(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `cnp_${hex}`;
}

function loadOrCreateShareCode(): string {
  try {
    const existing = window.localStorage.getItem(SHARE_CODE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,64}$/.test(existing)) {
      return existing;
    }
    const created = generateShareCode();
    window.localStorage.setItem(SHARE_CODE_KEY, created);
    return created;
  } catch {
    return generateShareCode();
  }
}

function loadAutoPrompt(): boolean {
  try {
    const raw = window.localStorage.getItem(WHATSAPP_AUTO_PROMPT_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export interface UseCoachSyncParams {
  user: User | null;
  authReady: boolean;
  profile: AthleteProfile;
  logs: WorkoutLog[];
  weights: BodyWeightEntry[];
  todayKcal: number;
  todayProt: number;
  studyAvgScore: number;
  studyCutoff: number;
  studyHistory: StudyHistoryRecord[];
  studyBankCount: number;
  scheduleMetrics: ScheduleAdherenceMetrics;
}

export function useCoachSync(params: UseCoachSyncParams) {
  const [shareCode, setShareCode] = useState<string>(() => loadOrCreateShareCode());
  const [autoWhatsAppPrompt, setAutoWhatsAppPromptState] = useState<boolean>(() =>
    loadAutoPrompt()
  );
  const [lastPublishedAt, setLastPublishedAt] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const coachUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?preparador=${encodeURIComponent(shareCode)}`
      : `/?preparador=${encodeURIComponent(shareCode)}`;

  const setAutoWhatsAppPrompt = useCallback((enabled: boolean) => {
    setAutoWhatsAppPromptState(enabled);
    try {
      window.localStorage.setItem(WHATSAPP_AUTO_PROMPT_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore quota issues
    }
  }, []);

  const buildPayload = useCallback((): CoachSnapshotDoc | null => {
    if (!params.user) return null;
    let projected = params.profile.target1000mSec;
    const runLogs = params.logs.filter(
      (l) => l.modality === 'run' && l.distanceKm >= 0.8 && l.avgPaceSecPerKm > 0
    );
    let bestProj: number | null = null;
    for (const r of runLogs) {
      const p = project1000mSeconds(r.distanceKm, r.avgPaceSecPerKm * r.distanceKm);
      if (p !== null && (bestProj === null || p < bestProj)) bestProj = p;
    }
    if (bestProj !== null) projected = bestProj;
    const clamp = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));

    return {
      ownerId: params.user.uid,
      shareCode,
      athleteName: (params.profile.displayName || 'Atleta CNP').slice(0, 80),
      target1000mSec: Math.round(clamp(params.profile.target1000mSec, 120, 600)),
      projected1000mSec: Math.round(clamp(projected, 120, 600)),
      currentPullupsMax: Math.round(clamp(params.profile.currentPullupsMax, 0, 100)),
      targetPullups: Math.round(clamp(params.profile.targetPullups, 1, 100)),
      currentWeightKg: Number(clamp(params.profile.currentWeightKg, 35, 200).toFixed(1)),
      targetWeightKg: Number(clamp(params.profile.targetWeightKg, 35, 200).toFixed(1)),
      todayKcal: Math.round(clamp(params.todayKcal, 0, 10000)),
      targetKcal: Math.round(clamp(params.profile.targetKcal, 1000, 6000)),
      todayProt: Math.round(clamp(params.todayProt, 0, 600)),
      targetProt: Math.round(clamp(params.profile.targetProteinG, 40, 400)),
      scheduleDailyPct: Math.round(clamp(params.scheduleMetrics.daily.pct, 0, 100)),
      scheduleWeeklyPct: Math.round(clamp(params.scheduleMetrics.weekly.pct, 0, 100)),
      scheduleMonthlyPct: Math.round(clamp(params.scheduleMetrics.monthly.pct, 0, 100)),
      studyAvgScore: Number(clamp(params.studyAvgScore, 0, 10).toFixed(2)),
      studyCutoff: Number(clamp(params.studyCutoff, 1, 10).toFixed(2)),
      studyTestsCount: Math.round(clamp(params.studyHistory.length, 0, 5000)),
      studyBankCount: Math.round(clamp(params.studyBankCount, 0, 50000)),
      recentWorkouts: params.logs.slice(0, 12).map((l) => ({
        date: l.date,
        title: l.title.slice(0, 100),
        modality: l.modality,
        durationMin: l.durationMin,
        distanceKm: Number((l.distanceKm || 0).toFixed(2)),
        avgPaceSecPerKm: Math.round(l.avgPaceSecPerKm || 0),
        pullupsTotal: Math.round(l.pullupsTotal || 0),
        effortRpe: Math.round(l.effortRpe || 7),
      })),
      recentWeights: params.weights.slice(0, 14).map((w) => ({
        date: w.date,
        weightKg: Number(w.weightKg.toFixed(1)),
      })),
      recentTests: params.studyHistory.slice(0, 10).map((t) => ({
        date: t.date,
        label: t.label.slice(0, 120),
        score: Number(t.score.toFixed(2)),
        correct: t.correct,
        total: t.total,
      })),
    };
  }, [params, shareCode]);

  const publishNow = useCallback(async () => {
    const payload = buildPayload();
    if (!payload) return;
    setPublishing(true);
    try {
      await setDoc(doc(db, 'coachSnapshots', payload.shareCode), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      setLastPublishedAt(new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
    } catch {
      // Non-fatal: offline cache queues writes or retries when online
    } finally {
      setPublishing(false);
    }
  }, [buildPayload]);

  // Debounced auto-sync to /coachSnapshots/{shareCode} whenever athlete data updates
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!params.authReady || !params.user) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void publishNow();
    }, 1500);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [
    params.authReady,
    params.user,
    shareCode,
    params.profile,
    params.logs.length,
    params.weights.length,
    params.todayKcal,
    params.todayProt,
    params.studyHistory.length,
    params.studyBankCount,
    params.scheduleMetrics.daily.done,
    params.scheduleMetrics.daily.missed,
    params.scheduleMetrics.weekly.pct,
    params.scheduleMetrics.monthly.pct,
    publishNow,
  ]);

  const regenerateShareCode = useCallback(async () => {
    const oldCode = shareCode;
    const nextCode = generateShareCode();
    setShareCode(nextCode);
    try {
      window.localStorage.setItem(SHARE_CODE_KEY, nextCode);
    } catch {
      // Ignore storage error
    }
    if (params.user) {
      try {
        await deleteDoc(doc(db, 'coachSnapshots', oldCode));
      } catch {
        // Ignore if old doc did not exist yet
      }
    }
  }, [params.user, shareCode]);

  return {
    shareCode,
    coachUrl,
    autoWhatsAppPrompt,
    setAutoWhatsAppPrompt,
    lastPublishedAt,
    publishing,
    publishNow,
    regenerateShareCode,
  };
}
