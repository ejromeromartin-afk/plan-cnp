import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import type { StudyExamType, StudyHistoryRecord } from '../types/study';
import type { AthleteProfile, BodyWeightEntry, WorkoutLog } from '../types/training';
import { shouldPublishCoachSnapshot } from '../utils/cloudSyncPolicy';
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import {
  classifyStudyExamType,
  computeAllStudyTestsSummary,
  INTERNAL_COMPAT_CUTOFF,
  splitCoachTestsByExamType,
} from '../utils/studyStats';
import { project1000mSeconds } from '../utils/trainingMath';

const SHARE_CODE_KEY = 'plan_cnp_coach_share_code_v1';
const WHATSAPP_AUTO_PROMPT_KEY = 'plan_cnp_whatsapp_auto_prompt_v1';
export const COACH_LOCAL_PREVIEW_PREFIX = 'plan_cnp_coach_local_preview_v1_';

export interface CoachSnapshotWorkout {
  date: string;
  title: string;
  modality: string;
  durationMin: number;
  distanceKm: number;
  avgPaceSecPerKm: number;
  pullupsTotal: number;
  effortRpe: number;
  shoulderStatus?: string;
  lumbarStatus?: string;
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
  examType: StudyExamType;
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

function selectBalancedCoachTests(history: StudyHistoryRecord[], maxTotal = 10): CoachSnapshotTest[] {
  const tagged = history.map((t) => ({
    date: t.date,
    label: t.label.slice(0, 120),
    score: Number(t.score.toFixed(2)),
    correct: t.correct,
    total: t.total,
    examType: classifyStudyExamType(t),
  }));

  const { simulacros100, topicTests } = splitCoachTestsByExamType(tagged);
  const simTake = Math.min(simulacros100.length, 5);
  const topicTake = Math.min(topicTests.length, 5);

  const chosen: CoachSnapshotTest[] = [
    ...simulacros100.slice(0, simTake),
    ...topicTests.slice(0, topicTake),
  ];

  // Fill remaining slots up to maxTotal (10) if one bucket has fewer than 5 items
  let remaining = maxTotal - chosen.length;
  if (remaining > 0 && simulacros100.length > simTake) {
    const extra = simulacros100.slice(simTake, simTake + remaining);
    chosen.push(...extra);
    remaining -= extra.length;
  }
  if (remaining > 0 && topicTests.length > topicTake) {
    const extra = topicTests.slice(topicTake, topicTake + remaining);
    chosen.push(...extra);
  }

  return chosen
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, maxTotal);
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

  const snapshotObject: CoachSnapshotDoc = (() => {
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

    const allTestsSummary = computeAllStudyTestsSummary(params.studyHistory);

    return {
      ownerId: params.user?.uid || 'local_preview',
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
      studyAvgScore: Number(clamp(allTestsSummary.avgScore, 0, 10).toFixed(2)),
      studyCutoff: INTERNAL_COMPAT_CUTOFF,
      studyTestsCount: Math.round(clamp(allTestsSummary.testsCount, 0, 5000)),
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
        shoulderStatus: l.shoulderStatus || 'ok',
        lumbarStatus: l.lumbarStatus || 'ok',
      })),
      recentWeights: params.weights.slice(0, 14).map((w) => ({
        date: w.date,
        weightKg: Number(w.weightKg.toFixed(1)),
      })),
      recentTests: selectBalancedCoachTests(params.studyHistory, 10),
    };
  })();

  const payloadSignature = JSON.stringify(snapshotObject);
  const latestPayloadRef = useRef<{
    userId: string | null;
    payload: CoachSnapshotDoc;
    signature: string;
  }>({
    userId: params.user?.uid ?? null,
    payload: snapshotObject,
    signature: payloadSignature,
  });
  latestPayloadRef.current = {
    userId: params.user?.uid ?? null,
    payload: snapshotObject,
    signature: payloadSignature,
  };

  const lastPublishedSignatureRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);

  // Hydrate last published signature for this uid+shareCode from localStorage to avoid redundant writes across reloads
  useEffect(() => {
    if (!params.user?.uid) {
      lastPublishedSignatureRef.current = null;
      return;
    }
    try {
      const sigKey = `plan_cnp_coach_sig_v1_${params.user.uid}_${shareCode}`;
      lastPublishedSignatureRef.current = window.localStorage.getItem(sigKey);
    } catch {
      lastPublishedSignatureRef.current = null;
    }
  }, [params.user?.uid, shareCode]);

  // Keep a local preview copy synced for instant same-browser coach preview / offline resilience
  useEffect(() => {
    try {
      window.localStorage.setItem(
        `${COACH_LOCAL_PREVIEW_PREFIX}${shareCode}`,
        payloadSignature
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [payloadSignature, shareCode]);

  const executePublish = useCallback(
    async (options?: { force?: boolean; interactive?: boolean }): Promise<boolean> => {
      const { userId, payload, signature } = latestPayloadRef.current;
      if (!userId) return false;
      const force = Boolean(options?.force);
      const interactive = Boolean(options?.interactive);
      if (inFlightRef.current) return false;
      if (
        !shouldPublishCoachSnapshot({
          currentSignature: signature,
          lastPublishedSignature: lastPublishedSignatureRef.current,
          quotaPaused: isFirestoreQuotaPaused(),
          force,
        })
      ) {
        return true;
      }

      inFlightRef.current = true;
      if (interactive) setPublishing(true);
      const path = `coachSnapshots/${payload.shareCode}`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, 'coachSnapshots', payload.shareCode), {
            ...payload,
            updatedAt: serverTimestamp(),
          })
        );
        lastPublishedSignatureRef.current = signature;
        try {
          window.localStorage.setItem(
            `plan_cnp_coach_sig_v1_${userId}_${payload.shareCode}`,
            signature
          );
        } catch {
          // Ignore storage errors
        }
        setLastPublishedAt(
          new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
        );
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      } finally {
        inFlightRef.current = false;
        if (interactive) setPublishing(false);
      }
    },
    []
  );

  // Automatically update active coachSnapshots/{shareCode} when tests are completed or deleted
  // (signature deduplication inside executePublish skips no-op writes to preserve Firestore quota).
  const studyHistoryFingerprint = params.studyHistory
    .map((h) => `${h.id}:${h.score}:${h.total}`)
    .join('|');
  const prevHistoryFingerprintRef = useRef<string | null>(null);

  useEffect(() => {
    if (!params.authReady || !params.user?.uid) return;
    if (prevHistoryFingerprintRef.current === null) {
      prevHistoryFingerprintRef.current = studyHistoryFingerprint;
      // On first signed-in mount with existing tests, sync once if the stored signature differs
      // (upgrades legacy snapshots that had studyTestsCount: 0).
      if (params.studyHistory.length > 0) {
        const initTimer = window.setTimeout(() => {
          void executePublish({ force: false, interactive: false });
        }, 1200);
        return () => window.clearTimeout(initTimer);
      }
      return;
    }
    if (prevHistoryFingerprintRef.current !== studyHistoryFingerprint) {
      prevHistoryFingerprintRef.current = studyHistoryFingerprint;
      const timer = window.setTimeout(() => {
        void executePublish({ force: false, interactive: false });
      }, 500);
      return () => window.clearTimeout(timer);
    }
  }, [params.authReady, params.user?.uid, params.studyHistory.length, studyHistoryFingerprint, executePublish]);

  const syncIfChanged = useCallback(async (): Promise<boolean> => {
    return executePublish({ force: false, interactive: false });
  }, [executePublish]);

  const publishNow = useCallback(
    async (options?: { force?: boolean }): Promise<boolean> => {
      return executePublish({ force: options?.force ?? true, interactive: true });
    },
    [executePublish]
  );

  const regenerateShareCode = useCallback(async () => {
    const oldCode = shareCode;
    const nextCode = generateShareCode();
    setShareCode(nextCode);
    try {
      window.localStorage.setItem(SHARE_CODE_KEY, nextCode);
    } catch {
      // Ignore storage error
    }
    if (params.user && !isFirestoreQuotaPaused()) {
      try {
        await raceWithFirestoreQuotaPause(deleteDoc(doc(db, 'coachSnapshots', oldCode)));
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
    syncIfChanged,
    regenerateShareCode,
  };
}
