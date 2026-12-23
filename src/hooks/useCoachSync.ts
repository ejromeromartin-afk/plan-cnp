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
import type { StudyExamType, StudyHistoryRecord, StudyQuestion } from '../types/study';
import type { AthleteProfile, BodyWeightEntry, WorkoutLog } from '../types/training';
import { sanitizeFirestoreDocId, shouldPublishCoachSnapshot } from '../utils/cloudSyncPolicy';
import {
  buildCoachExamReviewDoc,
  hasLocalExamReview,
  loadLocalExamReview,
  saveLocalExamReview,
  type CoachExamReviewDoc,
} from '../utils/examReviewSnapshot';
import { computeRunningProgressSummary } from '../utils/progressMetrics';
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import {
  classifyStudyExamType,
  computeAllStudyTestsSummary,
  INTERNAL_COMPAT_CUTOFF,
  splitCoachTestsByExamType,
} from '../utils/studyStats';

const SHARE_CODE_KEY = 'plan_cnp_coach_share_code_v1';
const WHATSAPP_AUTO_PROMPT_KEY = 'plan_cnp_whatsapp_auto_prompt_v1';
export const COACH_LOCAL_PREVIEW_PREFIX = 'plan_cnp_coach_local_preview_v1_';
const UPLOADED_REVIEWS_KEY_PREFIX = 'plan_cnp_coach_uploaded_reviews_v1_';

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

export interface CoachSnapshotTestBlockStat {
  c: number;
  w: number;
  b: number;
  t: number;
}

export interface CoachSnapshotTest {
  id?: string;
  date: string;
  label: string;
  score: number;
  scoreNoDudas?: number;
  correct: number;
  wrong?: number;
  blank?: number;
  dudaCount?: number;
  dudaRight?: number;
  dudaWrong?: number;
  timeSpent?: number;
  total: number;
  examType: StudyExamType;
  hasFullReview?: boolean;
  reportId?: string;
  blockStats?: Partial<Record<'A' | 'B' | 'C', CoachSnapshotTestBlockStat>>;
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
  nutritionDisabled?: boolean;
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

function loadUploadedReviewIds(uid: string, shareCode: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${UPLOADED_REVIEWS_KEY_PREFIX}${uid}_${shareCode}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveUploadedReviewIds(uid: string, shareCode: string, ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(
      `${UPLOADED_REVIEWS_KEY_PREFIX}${uid}_${shareCode}`,
      JSON.stringify(Array.from(ids).slice(-40))
    );
  } catch {
    // Ignore storage quota
  }
}

function sanitizeBlockStats(
  raw: StudyHistoryRecord['blockStats']
): Partial<Record<'A' | 'B' | 'C', CoachSnapshotTestBlockStat>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Partial<Record<'A' | 'B' | 'C', CoachSnapshotTestBlockStat>> = {};
  let hasAny = false;
  (['A', 'B', 'C'] as const).forEach((key) => {
    const item = raw[key];
    if (!item || typeof item !== 'object') return;
    const t = Math.max(0, Math.round(Number(item.t) || 0));
    if (t <= 0) return;
    hasAny = true;
    out[key] = {
      c: Math.max(0, Math.round(Number(item.c) || 0)),
      w: Math.max(0, Math.round(Number(item.w) || 0)),
      b: Math.max(0, Math.round(Number(item.b) || 0)),
      t,
    };
  });
  return hasAny ? out : undefined;
}

function selectBalancedCoachTests(
  history: StudyHistoryRecord[],
  maxTotal = 10,
  uploadedIds?: ReadonlySet<string>
): CoachSnapshotTest[] {
  const tagged: CoachSnapshotTest[] = history.map((t) => {
    const safeId = sanitizeFirestoreDocId(t.id, 'sh');
    const safeBlocks = sanitizeBlockStats(t.blockStats);
    return {
      id: safeId,
      date: String(t.date || ''),
      label: String(t.label || 'Test CNP').slice(0, 120),
      score: Number(t.score.toFixed(2)),
      scoreNoDudas: Number((t.scoreNoDudas ?? t.score).toFixed(2)),
      correct: t.correct,
      wrong: t.wrong ?? Math.max(0, t.total - t.correct - (t.blank ?? 0)),
      blank: t.blank ?? 0,
      dudaCount: t.dudaCount ?? 0,
      dudaRight: t.dudaRight ?? 0,
      dudaWrong: t.dudaWrong ?? 0,
      timeSpent: t.timeSpent ?? 0,
      total: t.total,
      examType: classifyStudyExamType(t),
      hasFullReview: hasLocalExamReview(safeId) || Boolean(uploadedIds?.has(safeId)) || Boolean(t.reportId),
      ...(t.reportId ? { reportId: String(t.reportId).slice(0, 64) } : {}),
      ...(safeBlocks ? { blockStats: safeBlocks } : {}),
    };
  });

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
  nutritionDisabled?: boolean;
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
  const [reviewVersion, setReviewVersion] = useState(0);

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
    // Use reviewVersion so hasFullReview recomputes immediately when a review is saved locally
    void reviewVersion;
    const runningSummary = computeRunningProgressSummary(params.logs);
    const projected = runningSummary.projected1000mSec ?? params.profile.target1000mSec;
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
      nutritionDisabled: Boolean(params.nutritionDisabled),
      scheduleDailyPct: Math.round(clamp(params.scheduleMetrics.daily.pct, 0, 100)),
      scheduleWeeklyPct: Math.round(clamp(params.scheduleMetrics.weekly.pct, 0, 100)),
      scheduleMonthlyPct: Math.round(clamp(params.scheduleMetrics.monthly.pct, 0, 100)),
      studyAvgScore: Number(clamp(allTestsSummary.avgScore, 0, 10).toFixed(2)),
      studyCutoff: INTERNAL_COMPAT_CUTOFF,
      studyTestsCount: Math.round(clamp(allTestsSummary.testsCount, 0, 5000)),
      studyBankCount: Math.round(clamp(params.studyBankCount, 0, 50000)),
      recentWorkouts: params.logs.slice(0, 12).map((l) => ({
        date: String(l.date || ''),
        title: String(l.title || 'Sesión').slice(0, 100),
        modality: l.modality || 'run',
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
      recentTests: selectBalancedCoachTests(
        params.studyHistory,
        10,
        params.user?.uid ? loadUploadedReviewIds(params.user.uid, shareCode) : undefined
      ),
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
  const inFlightPublishPromiseRef = useRef<Promise<boolean> | null>(null);
  const parentConfirmedCloudKeyRef = useRef<string | null>(null);

  useEffect(() => {
    parentConfirmedCloudKeyRef.current = null;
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
      // Wait for any in-flight publish instead of returning false and racing past the Master Gate
      if (inFlightPublishPromiseRef.current) {
        try {
          await inFlightPublishPromiseRef.current;
        } catch {
          // Handled inside active promise
        }
      }

      const { userId, payload, signature } = latestPayloadRef.current;
      if (!userId) return false;
      const force = Boolean(options?.force);
      const interactive = Boolean(options?.interactive);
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

      const cloudKey = `${userId}_${payload.shareCode}`;
      const run = (async (): Promise<boolean> => {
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
          parentConfirmedCloudKeyRef.current = cloudKey;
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
          if (interactive) setPublishing(false);
        }
      })();

      inFlightPublishPromiseRef.current = run;
      try {
        return await run;
      } finally {
        if (inFlightPublishPromiseRef.current === run) {
          inFlightPublishPromiseRef.current = null;
        }
      }
    },
    []
  );

  const uploadExamReviewDoc = useCallback(
    async (reviewDoc: CoachExamReviewDoc, options?: { forceOverwrite?: boolean }): Promise<boolean> => {
      const uid = latestPayloadRef.current.userId;
      const activeShareCode = latestPayloadRef.current.payload.shareCode;
      if (!uid || isFirestoreQuotaPaused()) return false;

      const uploadedIds = loadUploadedReviewIds(uid, activeShareCode);
      if (!options?.forceOverwrite && uploadedIds.has(reviewDoc.examId)) return true;

      // Guarantee parent coachSnapshots/{shareCode} exists in Firestore before subcollection write
      const cloudKey = `${uid}_${activeShareCode}`;
      const needsConfirmedParent = parentConfirmedCloudKeyRef.current !== cloudKey;
      const parentReady = await executePublish({
        force: needsConfirmedParent,
        interactive: false,
      });
      if (!parentReady) {
        const retryParent = await executePublish({ force: true, interactive: false });
        if (!retryParent) return false;
      }

      const path = `coachSnapshots/${activeShareCode}/examReviews/${reviewDoc.examId}`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, 'coachSnapshots', activeShareCode, 'examReviews', reviewDoc.examId), {
            ...reviewDoc,
            ownerId: uid,
            shareCode: activeShareCode,
            updatedAt: serverTimestamp(),
          })
        );
        uploadedIds.add(reviewDoc.examId);
        saveUploadedReviewIds(uid, activeShareCode, uploadedIds);
        setReviewVersion((v) => v + 1);
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    },
    [executePublish]
  );

  const saveAndSyncExamReview = useCallback(
    async (input: {
      record: StudyHistoryRecord;
      questions: StudyQuestion[];
      answers: Array<number | null>;
      dudas: boolean[];
    }): Promise<void> => {
      const activeShareCode = latestPayloadRef.current.payload.shareCode;
      const uid = latestPayloadRef.current.userId || 'local_preview';
      const reviewDoc = buildCoachExamReviewDoc({
        record: input.record,
        questions: input.questions,
        answers: input.answers,
        dudas: input.dudas,
        ownerId: uid,
        shareCode: activeShareCode,
      });
      saveLocalExamReview(reviewDoc);
      setReviewVersion((v) => v + 1);

      if (latestPayloadRef.current.userId) {
        const uploaded = await uploadExamReviewDoc(reviewDoc);
        if (uploaded) {
          // Ensure parent coachSnapshots/{shareCode} immediately reflects hasFullReview: true
          window.setTimeout(() => {
            void executePublish({ force: false, interactive: false });
          }, 150);
        }
      }
    },
    [executePublish, uploadExamReviewDoc]
  );

  const publishCustomExamReview = useCallback(
    async (reviewDoc: CoachExamReviewDoc): Promise<void> => {
      const activeShareCode = latestPayloadRef.current.payload.shareCode;
      const uid = latestPayloadRef.current.userId || 'local_preview';
      const normalized: CoachExamReviewDoc = {
        ...reviewDoc,
        ownerId: uid,
        shareCode: activeShareCode,
      };
      saveLocalExamReview(normalized);
      setReviewVersion((v) => v + 1);

      if (latestPayloadRef.current.userId) {
        const uploaded = await uploadExamReviewDoc(normalized, { forceOverwrite: true });
        if (uploaded) {
          window.setTimeout(() => {
            void executePublish({ force: false, interactive: false });
          }, 150);
        }
      }
    },
    [executePublish, uploadExamReviewDoc]
  );

  // Sync any locally stored exam reviews belonging to recentTests that haven't been uploaded yet
  const syncPendingExamReviews = useCallback(async (): Promise<void> => {
    const uid = latestPayloadRef.current.userId;
    const activeShareCode = latestPayloadRef.current.payload.shareCode;
    if (!uid || isFirestoreQuotaPaused()) return;

    const uploadedIds = loadUploadedReviewIds(uid, activeShareCode);
    const pendingIds = latestPayloadRef.current.payload.recentTests
      .map((t) => t.id)
      .filter(
        (id): id is string =>
          typeof id === 'string' && id.length > 0 && !uploadedIds.has(id) && hasLocalExamReview(id)
      );

    for (const examId of pendingIds) {
      if (isFirestoreQuotaPaused()) break;
      const localDoc = loadLocalExamReview(examId);
      if (localDoc) {
        await uploadExamReviewDoc(localDoc);
      }
    }
  }, [uploadExamReviewDoc]);

  // Automatically update active coachSnapshots/{shareCode} when tests are completed or deleted
  const studyHistoryFingerprint = params.studyHistory
    .map((h) => `${h.id}:${h.score}:${h.total}`)
    .join('|');
  const prevHistoryFingerprintRef = useRef<string | null>(null);

  useEffect(() => {
    if (!params.authReady || !params.user?.uid) return;
    if (prevHistoryFingerprintRef.current === null) {
      prevHistoryFingerprintRef.current = studyHistoryFingerprint;
      if (params.studyHistory.length > 0) {
        const initTimer = window.setTimeout(() => {
          void executePublish({ force: false, interactive: false }).then(() =>
            syncPendingExamReviews()
          );
        }, 1200);
        return () => window.clearTimeout(initTimer);
      }
      return;
    }
    if (prevHistoryFingerprintRef.current !== studyHistoryFingerprint) {
      prevHistoryFingerprintRef.current = studyHistoryFingerprint;
      const timer = window.setTimeout(() => {
        void executePublish({ force: false, interactive: false }).then(() =>
          syncPendingExamReviews()
        );
      }, 500);
      return () => window.clearTimeout(timer);
    }
  }, [
    params.authReady,
    params.user?.uid,
    params.studyHistory.length,
    studyHistoryFingerprint,
    executePublish,
    syncPendingExamReviews,
  ]);

  const syncIfChanged = useCallback(async (): Promise<boolean> => {
    const ok = await executePublish({ force: false, interactive: false });
    if (ok) void syncPendingExamReviews();
    return ok;
  }, [executePublish, syncPendingExamReviews]);

  const publishNow = useCallback(
    async (options?: { force?: boolean }): Promise<boolean> => {
      const ok = await executePublish({ force: options?.force ?? true, interactive: true });
      if (ok) await syncPendingExamReviews();
      return ok;
    },
    [executePublish, syncPendingExamReviews]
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
    saveAndSyncExamReview,
    publishCustomExamReview,
    regenerateShareCode,
  };
}
