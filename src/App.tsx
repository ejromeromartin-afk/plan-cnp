import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BellRing,
  BookOpen,
  CalendarDays,
  CalendarRange,
  Cloud,
  Coffee,
  Dumbbell,
  Footprints,
  LogOut,
  Maximize2,
  Minimize2,
  RefreshCw,
  Scale,
  Utensils,
  Waves,
  X,
} from 'lucide-react';
import {
  clearFirestoreQuotaPause,
  clearFirestoreSyncError,
  FIRESTORE_UPGRADE_URL,
  isFirestoreQuotaPaused,
  subscribeFirestoreSyncErrors,
  testFirestoreConnection,
  type FirestoreSyncAlert,
} from './lib/firebase';
import type { PsicoHistoryRecord } from './data/psicosData';
import { CoachPortalView } from './components/CoachPortalView';
import { CoachSimulacroReportView } from './components/CoachSimulacroReportView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FocusWorkoutModal } from './components/FocusWorkoutModal';
import { MondayScheduleReminderModal } from './components/MondayScheduleReminderModal';
import { NotificationCenterModal } from './components/NotificationCenterModal';
import { NutritionWorkspace } from './components/NutritionWorkspace';
import { OfflineBanner, PWAInstallButton, PWAUpdateBanner } from './components/PWAInstallButton';
import { ProgressWorkspace } from './components/ProgressWorkspace';
import { RunningWorkspace } from './components/RunningWorkspace';
import { ScheduleWorkspace } from './components/ScheduleWorkspace';
import { SimulacroCorrectionModal } from './components/SimulacroCorrectionModal';
import { StrengthWorkspace } from './components/StrengthWorkspace';
import { StudyWorkspace } from './components/StudyWorkspace';
import { TodayTrainingBanner } from './components/TodayTrainingBanner';
import { UniversalWorkoutScreenshotCard } from './components/UniversalWorkoutScreenshotCard';
import { TrainingHistoryCard } from './components/TrainingHistoryCard';
import { WeekOverview } from './components/WeekOverview';
import { WeeklyTrainingDayEditorModal } from './components/WeeklyTrainingDayEditorModal';
import { WeeklyTrainingNonGuidedCard } from './components/WeeklyTrainingNonGuidedCard';
import { WhatsAppShareToast } from './components/WhatsAppShareToast';
import { useAutoBankReaudit } from './hooks/useAutoBankReaudit';
import { useAutoDriveSync } from './hooks/useAutoDriveSync';
import { useCoachSync } from './hooks/useCoachSync';
import { useExamDraftsInbox } from './hooks/useExamDraftsInbox';
import { useNutritionStore } from './hooks/useNutritionStore';
import { useOfficialPdfSimulacros } from './hooks/useOfficialPdfSimulacros';
import { useReminders } from './hooks/useReminders';
import { useScheduleStore } from './hooks/useScheduleStore';
import { useStudyStore } from './hooks/useStudyStore';
import { useTrainingStore } from './hooks/useTrainingStore';
import type { ExternalExamDraft } from './utils/examDraftInbox';
import type { StudyHistoryRecord, StudyQuestion } from './types/study';
import type {
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
  WeeklyTrainingPlan,
} from './types/training';
import {
  applyTopicTouches,
  mergeTopicTouchMaps,
  reconcileTopicTouchMapWithReadTopics,
  registerHistoricalTopicStudy,
  removeTopicTouch,
  sanitizeTopicTouchMap,
  type TopicTouchMap,
  type TopicTouchSource,
} from './utils/forgettingCurve';
import { DAY_LABELS_ES } from './utils/scheduleUtils';
import {
  computeDayNutritionTotals,
  getTodayNutritionDayId,
} from './utils/nutritionMath';
import { addDaysIso, computeScheduleMetrics } from './utils/scheduleMetrics';
import { computeAllStudyTestsSummary, INTERNAL_COMPAT_CUTOFF } from './utils/studyStats';
import {
  computeRunningProgressSummary,
  loadNutritionDisabled,
  saveNutritionDisabled,
} from './utils/progressMetrics';
import {
  estimateWorkoutKcal,
  getDayKeyFromDate,
  getTodayISO,
} from './utils/trainingMath';
import { resolveTodayTraining } from './utils/todayTraining';
import {
  DAY_KEYS_ORDER,
  DAY_SHORT_LABELS,
  weeklyDayToRunWorkoutPlan,
  weeklyDayToStrengthWorkoutPlan,
} from './utils/weeklyTrainingPlan';
import {
  extractDailyTopicsFromSchedule,
  parseMasterWeeklyPdfText,
  type MasterPdfScope,
  type MasterWeeklyPdfDistribution,
} from './utils/weeklyPlanPdfParser';
import {
  formatDailySummaryWhatsAppMessage,
  formatMonthlySummaryWhatsAppMessage,
  formatPsicoWhatsAppMessage,
  formatStudyWhatsAppMessage,
  formatTopicReadWhatsAppMessage,
  formatWeeklySummaryWhatsAppMessage,
  formatWeightWhatsAppMessage,
  formatWorkoutWhatsAppMessage,
  type WhatsAppSharePayload,
} from './utils/whatsappShare';

type MainTab = 'hoy' | 'horarios' | 'entreno' | 'nutricion' | 'estudio' | 'progreso';

const DAILY_TOPICS_KEY = 'plan_cnp_daily_topics_v1';
const TOPIC_TOUCHES_STORAGE_KEY = 'plan_cnp_topic_touches_v2';
const LAST_SYNC_STORAGE_KEY = 'plan_cnp_last_sync_iso_v1';

function loadLastSyncedIso(): string | null {
  try {
    return window.localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  } catch {
    return null;
  }
}

function formatSyncTimeHHMM(iso: string | null): string {
  if (!iso) return 'Local';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Local';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function loadSavedTopicTouches(): TopicTouchMap {
  try {
    const raw = window.localStorage.getItem(TOPIC_TOUCHES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: TopicTouchMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      const tema = Number(k);
      if (!Number.isInteger(tema) || tema < 1 || tema > 45 || !v || typeof v !== 'object') {
        continue;
      }
      const rec = v as Partial<TopicTouchMap[number]>;
      if (typeof rec.lastTs === 'number' && rec.lastTs > 0) {
        out[tema] = {
          lastTs: rec.lastTs,
          touches: Math.max(1, Math.round(rec.touches || 1)),
          avgAcc:
            typeof rec.avgAcc === 'number' && Number.isFinite(rec.avgAcc)
              ? Math.max(0, Math.min(1, rec.avgAcc))
              : 0.72,
          lastSource:
            rec.lastSource === 'test' ||
            rec.lastSource === 'pdf' ||
            rec.lastSource === 'horario'
              ? rec.lastSource
              : 'manual',
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function loadSavedDailyTopics(): Partial<Record<DayKey, number>> {
  try {
    const raw = window.localStorage.getItem(DAILY_TOPICS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<DayKey, number>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= 45) {
        out[k as DayKey] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getCoachShareCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('preparador');
  return code && code.trim().length > 0 ? code.trim() : null;
}

function getSimulacroReportIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const reportId = params.get('report');
  return reportId && reportId.trim().length >= 16 ? reportId.trim() : null;
}

function PlanCnpApp() {
  const store = useTrainingStore();
  const nutritionStore = useNutritionStore(store.user, store.authReady);
  const studyStore = useStudyStore(store.user, store.authReady);
  const examDrafts = useExamDraftsInbox(store.user, store.authReady);
  const scheduleStore = useScheduleStore(
    store.user,
    store.authReady,
    store.strengthPlans,
    store.runPlans
  );

  const [activeTab, setActiveTab] = useState<MainTab>('hoy');
  const [nutritionDisabled, setNutritionDisabledState] = useState<boolean>(() =>
    loadNutritionDisabled()
  );
  const handleToggleNutritionDisabled = useCallback((disabled: boolean) => {
    setNutritionDisabledState(disabled);
    saveNutritionDisabled(disabled);
  }, []);
  const [selectedDayKey, setSelectedDayKey] = useState<DayKey>(() =>
    getDayKeyFromDate(getTodayISO())
  );
  const [customTopics, setCustomTopics] = useState<Partial<Record<DayKey, number>>>(() =>
    loadSavedDailyTopics()
  );
  const [topicTouchMap, setTopicTouchMap] = useState<TopicTouchMap>(() =>
    mergeTopicTouchMaps(
      loadSavedTopicTouches(),
      sanitizeTopicTouchMap(studyStore.studyState.topicTouches),
      studyStore.studyState.readTopics
    )
  );
  const topicTouchMapRef = useRef<TopicTouchMap>(topicTouchMap);
  topicTouchMapRef.current = topicTouchMap;
  const lastSavedTouchesJsonRef = useRef<string>('');
  const initialTodayDayKey = getDayKeyFromDate(getTodayISO());
  const [selectedTrainingDay, setSelectedTrainingDay] = useState<DayKey>(initialTodayDayKey);
  const [editingTrainingDay, setEditingTrainingDay] = useState<DayKey | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [guidedStartNonce, setGuidedStartNonce] = useState(0);
  const [focusWorkoutOpen, setFocusWorkoutOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [requestedDraftToReview, setRequestedDraftToReview] = useState<ExternalExamDraft | null>(null);
  const [weighInTriggerNonce, setWeighInTriggerNonce] = useState(0);
  const [driveSyncNonce, setDriveSyncNonce] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => loadLastSyncedIso());
  const [manualSyncing, setManualSyncing] = useState(false);
  const [firestoreAlert, setFirestoreAlert] = useState<FirestoreSyncAlert | null>(null);
  const [manualSyncError, setManualSyncError] = useState<string | null>(null);
  const [noSessionBanner, setNoSessionBanner] = useState<string | null>(null);
  const [whatsappPayload, setWhatsappPayload] = useState<WhatsAppSharePayload | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const startupPullUidRef = useRef<string | null>(null);

  useEffect(() => subscribeFirestoreSyncErrors(setFirestoreAlert), []);

  useEffect(() => {
    if (store.user) {
      setNoSessionBanner(null);
    } else {
      startupPullUidRef.current = null;
    }
  }, [store.user]);

  const recordLastSyncNow = useCallback(() => {
    const iso = new Date().toISOString();
    setLastSyncedAt(iso);
    try {
      window.localStorage.setItem(LAST_SYNC_STORAGE_KEY, iso);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2600);
  }, []);

  useEffect(() => {
    const notice = studyStore.driveBankAutoUpdateNotice;
    if (!notice) return;
    showToast(
      `Banco actualizado: ${notice.totalLoaded.toLocaleString('es-ES')} preguntas disponibles`
    );
  }, [studyStore.driveBankAutoUpdateNotice, showToast]);

  const priorityTopicOrder = useMemo(() => {
    const out: number[] = [];
    const todayAssigned = customTopics[initialTodayDayKey];
    if (typeof todayAssigned === 'number' && todayAssigned >= 1 && todayAssigned <= 45) {
      out.push(todayAssigned);
    }
    for (const num of Object.values(customTopics)) {
      if (typeof num === 'number' && num >= 1 && num <= 45 && !out.includes(num)) {
        out.push(num);
      }
    }
    return out;
  }, [customTopics, initialTodayDayKey]);

  const autoReaudit = useAutoBankReaudit({
    allQuestions: studyStore.allQuestions,
    applyBankReauditBatch: studyStore.applyBankReauditBatch,
    applyTopicVerificationUpdates: studyStore.applyTopicVerificationUpdates,
    priorityTemas: priorityTopicOrder,
    onCompletedToast: showToast,
  });

  const autoDriveSync = useAutoDriveSync({
    driveAccessToken: store.driveAccessToken,
    driveTemarioIndex: studyStore.studyState.driveTemarioIndex,
    saveDriveTemarioIndex: studyStore.saveDriveTemarioIndex,
    checkDriveBankInBackground: studyStore.checkDriveBankInBackground,
    priorityTemas: priorityTopicOrder,
    syncNonce: driveSyncNonce,
  });

  const handleSelectDailyTopic = useCallback(
    (dayKey: DayKey, topicNum: number) => {
      setCustomTopics((prev) => {
        const next = { ...prev, [dayKey]: topicNum };
        try {
          window.localStorage.setItem(DAILY_TOPICS_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
      showToast(`Tema ${topicNum} asignado a ${DAY_LABELS_ES[dayKey]}`);
    },
    [showToast]
  );

  const handleApplyWeeklyTopicsBatch = useCallback(
    (topics: Partial<Record<DayKey, number>>) => {
      setCustomTopics((prev) => {
        const next = { ...prev, ...topics };
        try {
          window.localStorage.setItem(DAILY_TOPICS_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    []
  );

  // Keep Forgetting Curve touches aligned with Firestore studyState.topicTouches + auto-rescue readTopics
  useEffect(() => {
    const remoteMap = sanitizeTopicTouchMap(studyStore.studyState.topicTouches);
    const merged = mergeTopicTouchMaps(
      topicTouchMapRef.current,
      remoteMap,
      studyStore.studyState.readTopics
    );
    const { next, changed: rescued } = reconcileTopicTouchMapWithReadTopics(
      merged,
      studyStore.studyState.readTopics
    );
    const prevJson = JSON.stringify(topicTouchMapRef.current);
    const nextJson = JSON.stringify(next);
    const remoteJson = JSON.stringify(remoteMap);

    if (nextJson !== prevJson) {
      topicTouchMapRef.current = next;
      setTopicTouchMap(next);
      try {
        window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, nextJson);
      } catch {
        // Ignore storage quota errors
      }
    }

    // Persist rescued read topics or local touches to Firestore once (prevents write loops)
    if (
      !isFirestoreQuotaPaused() &&
      (rescued || (Object.keys(next).length > 0 && nextJson !== remoteJson)) &&
      lastSavedTouchesJsonRef.current !== nextJson
    ) {
      lastSavedTouchesJsonRef.current = nextJson;
      studyStore.saveTopicTouches(next);
    }
  }, [studyStore.studyState.readTopics, studyStore.studyState.topicTouches, studyStore.saveTopicTouches]);

  const handleRecordTopicTouches = useCallback(
    (topicNums: number[], source: TopicTouchSource, accuracy?: number) => {
      if (topicNums.length === 0) return;
      const next = applyTopicTouches(
        topicTouchMapRef.current,
        topicNums,
        source,
        Date.now(),
        accuracy
      );
      const nextJson = JSON.stringify(next);
      topicTouchMapRef.current = next;
      lastSavedTouchesJsonRef.current = nextJson;
      setTopicTouchMap(next);
      try {
        window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, nextJson);
      } catch {
        // Ignore storage quota errors
      }
      const readPatch =
        source === 'tema_leido' || source === 'pdf'
          ? Object.fromEntries(topicNums.map((n) => [String(n), true]))
          : undefined;
      studyStore.saveTopicTouches(next, readPatch);
    },
    [studyStore]
  );

  const handleToggleTopicRead = useCallback(
    (temaNum: number, source: TopicTouchSource = 'tema_leido'): boolean => {
      if (!Number.isInteger(temaNum) || temaNum < 1 || temaNum > 45) return false;
      const key = String(temaNum);
      const explicit = studyStore.studyState.readTopics?.[key];
      const currentlyRead = typeof explicit === 'boolean' ? explicit : false;
      const nextRead = !currentlyRead;

      if (nextRead) {
        // Auto-register in Forgetting Curve (same-day guard avoids double-counting touches)
        const nextMap = applyTopicTouches(
          topicTouchMapRef.current,
          [temaNum],
          source,
          Date.now(),
          0.85
        );
        const nextJson = JSON.stringify(nextMap);
        topicTouchMapRef.current = nextMap;
        lastSavedTouchesJsonRef.current = nextJson;
        setTopicTouchMap(nextMap);
        try {
          window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, nextJson);
        } catch {
          // Ignore storage quota errors
        }
        studyStore.saveTopicTouches(nextMap, { [key]: true });
      } else {
        // Non-destructive unmark: clear read flag ONLY without erasing Forgetting Curve history
        studyStore.setTopicRead(temaNum, false);
      }

      return nextRead;
    },
    [studyStore]
  );

  const handleRegisterHistoricalTopics = useCallback(
    (params: { topicNums: number[]; studiedDateIso: string; reviewsCount: number }) => {
      if (params.topicNums.length === 0) return;
      const next = registerHistoricalTopicStudy({
        prev: topicTouchMapRef.current,
        topicNums: params.topicNums,
        studiedDateIso: params.studiedDateIso,
        reviewsCount: params.reviewsCount,
        accuracy: 0.85,
        source: 'tema_leido',
      });
      const nextJson = JSON.stringify(next);
      topicTouchMapRef.current = next;
      lastSavedTouchesJsonRef.current = nextJson;
      setTopicTouchMap(next);
      try {
        window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, nextJson);
      } catch {
        // Ignore storage quota errors
      }
      const readPatch = Object.fromEntries(params.topicNums.map((n) => [String(n), true]));
      studyStore.saveTopicTouches(next, readPatch);
    },
    [studyStore]
  );

  const handleRemoveTopicFromCurve = useCallback(
    (temaNum: number) => {
      if (!Number.isInteger(temaNum) || temaNum < 1 || temaNum > 45) return;
      const next = removeTopicTouch(topicTouchMapRef.current, temaNum);
      const nextJson = JSON.stringify(next);
      topicTouchMapRef.current = next;
      lastSavedTouchesJsonRef.current = nextJson;
      setTopicTouchMap(next);
      try {
        window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, nextJson);
      } catch {
        // Ignore storage quota errors
      }
      studyStore.saveTopicTouches(next, { [String(temaNum)]: false });
      showToast(`Tema ${temaNum} quitado de la curva del olvido`);
    },
    [showToast, studyStore]
  );

  const handleResetTopicTouches = useCallback(() => {
    topicTouchMapRef.current = {};
    lastSavedTouchesJsonRef.current = '{}';
    setTopicTouchMap({});
    try {
      window.localStorage.setItem(TOPIC_TOUCHES_STORAGE_KEY, '{}');
    } catch {
      // Ignore storage quota errors
    }
    studyStore.resetReadTopicsAndTouches();
    showToast('Curva del Olvido reiniciada a 0 / 45 temas');
  }, [showToast, studyStore]);

  // Automatic sync: whenever weeklySchedule has explicit Tema X / T# in study blocks, sync to daily customTopics
  useEffect(() => {
    const { dailyTopics } = extractDailyTopicsFromSchedule(scheduleStore.schedule.days);
    const entries = Object.entries(dailyTopics) as Array<[DayKey, number]>;
    if (entries.length === 0) return;

    setCustomTopics((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [dk, topicNum] of entries) {
        if (next[dk] !== topicNum) {
          next[dk] = topicNum;
          changed = true;
        }
      }
      if (!changed) return prev;
      try {
        window.localStorage.setItem(DAILY_TOPICS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [scheduleStore.schedule.days]);

  // 2-PDF Master Distributor:
  // PDF #1 (Nutrición): scope = 'nutrition_only' -> updates weekly diet & macros across Nutrición, Hoy, Progreso & Preparador
  // PDF #2 (Horarios semanal/mensual): scope = 'schedule_study_training' -> updates Horarios, Hoy, Estudio (temas) & Entrenamiento
  const distributeScopedMasterPdf = useCallback(
    async (
      text: string,
      sourceLabel: string,
      scope: MasterPdfScope
    ): Promise<MasterWeeklyPdfDistribution> => {
      const dist = parseMasterWeeklyPdfText({
        text,
        currentDays: scheduleStore.schedule.days,
        fallbackDayKey: selectedDayKey,
        currentMenu: nutritionStore.weeklyMenu,
        currentRunPlans: store.runPlans,
        currentStrengthPlans: store.strengthPlans,
        scope,
        referenceDateIso: getTodayISO(),
      });

      if (dist.mergedScheduleDays) {
        scheduleStore.applyAiWeeklySchedule(
          dist.mergedScheduleDays,
          `Sincronizado automáticamente desde PDF (${sourceLabel}): ${dist.highlights.join(' · ')}`
        );
      }

      if (Object.keys(dist.mergedDailyTopics).length > 0) {
        handleApplyWeeklyTopicsBatch(dist.mergedDailyTopics);
      }

      if (dist.hasNutritionUpdate) {
        nutritionStore.applyCustomWeeklyMenu(dist.nutrition.menu);
        if (dist.nutrition.detectedKcalGoal || dist.nutrition.detectedProtGoal) {
          const patch: { targetKcal?: number; targetProteinG?: number } = {};
          if (dist.nutrition.detectedKcalGoal) patch.targetKcal = dist.nutrition.detectedKcalGoal;
          if (dist.nutrition.detectedProtGoal) {
            patch.targetProteinG = dist.nutrition.detectedProtGoal;
          }
          void store.updateProfileGoals(patch);
        }
      }

      if (dist.hasTrainingUpdate) {
        for (const [dayId, plan] of Object.entries(dist.training.runPlans) as Array<
          [RunDayId, RunWorkoutPlan]
        >) {
          await store.saveRunPlan(dayId, plan);
        }
        for (const [dayId, plan] of Object.entries(dist.training.strengthPlans) as Array<
          [StrengthDayId, StrengthWorkoutPlan]
        >) {
          await store.saveStrengthPlan(dayId, plan);
        }
      }

      return dist;
    },
    [
      scheduleStore,
      selectedDayKey,
      nutritionStore,
      store,
      studyStore,
      handleApplyWeeklyTopicsBatch,
    ]
  );

  const handleApplyParsedWeeklySchedule = useCallback(
    async (payload: {
      days: Record<DayKey, import('./types/schedule').ScheduleBlock[]>;
      totalBlocks: number;
      activeDays: DayKey[];
      dailyTopics: Partial<Record<DayKey, number>>;
      planEntrenoSemanal?: WeeklyTrainingPlan;
      hasTrainingPlanDetail?: boolean;
      activeTrainingDaysCount?: number;
      totalExercisesCount?: number;
      sourceLabel: string;
      usedVisualOcr: boolean;
    }): Promise<{ highlights: string[] }> => {
      const highlights: string[] = [];
      const modeTag = payload.usedVisualOcr
        ? 'OCR visual IA por 7 columnas'
        : 'Lectura visual IA por 7 columnas';

      // Completely replace all 7 days of Horarios/Hoy (wiping any old/corrupted cards)
      scheduleStore.applyAiWeeklySchedule(
        payload.days,
        `Horario reemplazado desde PDF (${payload.sourceLabel}) · ${modeTag} (${payload.totalBlocks} bloques)`
      );
      highlights.push(
        `Horarios y Hoy: ${payload.totalBlocks} bloques ordenados por hora en ${payload.activeDays.length} día${
          payload.activeDays.length === 1 ? '' : 's'
        } (${modeTag})`
      );

      // Completely replace Entreno weekly plan from pages 1–4+ without touching workoutLogs history
      if (payload.hasTrainingPlanDetail && payload.planEntrenoSemanal) {
        await store.replaceWeeklyTrainingPlan(payload.planEntrenoSemanal, payload.sourceLabel);
        const exNote =
          payload.totalExercisesCount && payload.totalExercisesCount > 0
            ? ` · ${payload.totalExercisesCount} ejercicios de fuerza`
            : '';
        highlights.push(
          `Entrenamiento sincronizado (L–D): ${payload.activeTrainingDaysCount ?? 6} días activos${exNote} · Histórico intacto`
        );
      }

      const topicEntries = Object.entries(payload.dailyTopics);
      if (topicEntries.length > 0) {
        handleApplyWeeklyTopicsBatch(payload.dailyTopics);
        highlights.push(
          `Temario diario sincronizado en ${topicEntries.length} día${
            topicEntries.length === 1 ? '' : 's'
          }`
        );
      }

      return { highlights };
    },
    [scheduleStore, store, handleApplyWeeklyTopicsBatch]
  );

  const handleDistributeNutritionPdfText = useCallback(
    (text: string, sourceLabel: string) =>
      distributeScopedMasterPdf(text, sourceLabel, 'nutrition_only'),
    [distributeScopedMasterPdf]
  );

  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as FullscreenDocument;
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    syncFullscreen();
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    const el = document.documentElement as FullscreenElement;
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else {
        showToast('En iPhone/iPad usa "Añadir a pantalla de inicio" para pantalla completa');
      }
    } catch {
      showToast('No se pudo activar pantalla completa en este navegador');
    }
  }, [showToast]);

  const navItems: Array<{
    id: MainTab;
    label: string;
    mobileLabel: string;
    icon: typeof CalendarDays;
  }> = [
    { id: 'hoy', label: 'Hoy', mobileLabel: 'Hoy', icon: CalendarDays },
    { id: 'horarios', label: 'Horarios', mobileLabel: 'Horarios', icon: CalendarRange },
    { id: 'entreno', label: 'Entrenamiento', mobileLabel: 'Entreno', icon: Dumbbell },
    { id: 'nutricion', label: 'Nutrición', mobileLabel: 'Nutrición', icon: Utensils },
    { id: 'estudio', label: 'Estudio', mobileLabel: 'Estudio', icon: BookOpen },
    { id: 'progreso', label: 'Progreso', mobileLabel: 'Progreso', icon: Activity },
  ];

  // Live cross-module metrics
  const todayIso = getTodayISO();
  const todayDayKey = getDayKeyFromDate(todayIso);

  const todayTraining = useMemo(
    () =>
      resolveTodayTraining({
        dayKey: todayDayKey,
        todayIso,
        strengthPlans: store.strengthPlans,
        runPlans: store.runPlans,
        weeklyTrainingPlan: store.weeklyTrainingPlan,
        weeklySchedule: scheduleStore.schedule,
        logs: store.logs,
      }),
    [
      todayDayKey,
      todayIso,
      store.strengthPlans,
      store.runPlans,
      store.weeklyTrainingPlan,
      scheduleStore.schedule,
      store.logs,
    ]
  );

  const selectedWeeklyDay = store.weeklyTrainingPlan[selectedTrainingDay];

  const selectedDynamicRunPlan = useMemo(
    () => weeklyDayToRunWorkoutPlan(selectedTrainingDay, selectedWeeklyDay),
    [selectedTrainingDay, selectedWeeklyDay]
  );

  const selectedDynamicStrengthPlan = useMemo(
    () => weeklyDayToStrengthWorkoutPlan(selectedTrainingDay, selectedWeeklyDay),
    [selectedTrainingDay, selectedWeeklyDay]
  );

  const todayWeeklyDay = store.weeklyTrainingPlan[todayDayKey];

  const todayDynamicRunPlan = useMemo(
    () => weeklyDayToRunWorkoutPlan(todayDayKey, todayWeeklyDay),
    [todayDayKey, todayWeeklyDay]
  );

  const todayDynamicStrengthPlan = useMemo(
    () => weeklyDayToStrengthWorkoutPlan(todayDayKey, todayWeeklyDay),
    [todayDayKey, todayWeeklyDay]
  );

  const handleJumpToTodayTraining = useCallback(() => {
    setSelectedTrainingDay(todayDayKey);
  }, [todayDayKey]);

  const handleNavTabSelect = useCallback(
    (tabId: MainTab) => {
      if (tabId === 'entreno' && activeTab !== 'entreno') {
        handleJumpToTodayTraining();
      }
      setActiveTab(tabId);
    },
    [activeTab, handleJumpToTodayTraining]
  );

  const todayBurnedKcal = useMemo(
    () =>
      store.logs
        .filter((l) => l.date === todayIso)
        .reduce((acc, l) => acc + (l.estimatedKcalBurn || 0), 0),
    [store.logs, todayIso]
  );

  const todayNutritionTotals = useMemo(
    () =>
      computeDayNutritionTotals(getTodayNutritionDayId(), nutritionStore.state, {
        targetKcal: store.profile.targetKcal,
        targetProt: store.profile.targetProteinG,
        burnedKcal: todayBurnedKcal,
        weeklyMenu: nutritionStore.weeklyMenu,
        dateIso: todayIso,
        allowLegacyFallback: true,
      }),
    [
      nutritionStore.state,
      nutritionStore.weeklyMenu,
      store.profile.targetKcal,
      store.profile.targetProteinG,
      todayBurnedKcal,
      todayIso,
    ]
  );

  const studySummary = useMemo(() => {
    const allStats = computeAllStudyTestsSummary(studyStore.history);
    const wrongCount = studyStore.allQuestions.filter(
      (q) => Boolean(studyStore.studyState.wrongMap[q.id])
    ).length;
    return {
      totalQuestions: studyStore.allQuestions.length,
      testsCount: allStats.testsCount,
      avgScore: allStats.avgScore,
      cutoff: INTERNAL_COMPAT_CUTOFF,
      wrongCount,
    };
  }, [
    studyStore.allQuestions,
    studyStore.history,
    studyStore.studyState.wrongMap,
  ]);

  const scheduleMetrics = useMemo(
    () => computeScheduleMetrics(scheduleStore.schedule, todayIso, todayDayKey),
    [scheduleStore.schedule, todayIso, todayDayKey]
  );

  // 30-min pre-session, Friday weigh-in & Sunday/Monday weekly schedule update reminders
  const reminders = useReminders(
    scheduleStore.schedule,
    store.bodyWeights,
    scheduleStore.structureEditVersion
  );

  // Separate Personal Trainer live sync (/coachSnapshots/{shareCode})
  const coachSync = useCoachSync({
    user: store.user,
    authReady: store.authReady,
    profile: store.profile,
    logs: store.logs,
    weights: store.bodyWeights,
    todayKcal: todayNutritionTotals.eatenKcal,
    todayProt: todayNutritionTotals.eatenProt,
    nutritionDisabled,
    studyAvgScore: studySummary.avgScore,
    studyCutoff: studySummary.cutoff,
    studyHistory: studyStore.history,
    studyBankCount: studySummary.totalQuestions,
    scheduleMetrics,
  });

  // Official PDF Simulacros history + schedule-aware correction reminder + Raul report publisher
  const officialSimulacros = useOfficialPdfSimulacros({
    user: store.user,
    authReady: store.authReady,
    athleteName: store.profile.displayName || 'Opositor CNP',
    shareCode: coachSync.shareCode,
    weeklySchedule: scheduleStore.schedule,
    prefs: studyStore.studyState.simulacroCoachPrefs,
    onUpdatePrefs: studyStore.updateSimulacroCoachPrefs,
    onRecordHistory: studyStore.recordQuizCompletion,
    onUpdateHistory: studyStore.updateQuizCompletionRecord,
    onSyncCoachSnapshot: () => coachSync.publishNow({ force: false }),
    onPublishExamReview: coachSync.publishCustomExamReview,
  });

  // Track automatic cloud sync timestamps
  useEffect(() => {
    if (store.syncStatus === 'synced') {
      recordLastSyncNow();
    }
  }, [store.syncStatus, coachSync.lastPublishedAt, recordLastSyncNow]);

  const runFullCloudSync = useCallback(
    async (options: { interactive: boolean }): Promise<boolean> => {
      if (!store.user) {
        if (options.interactive) {
          setNoSessionBanner(
            'Sin sesión de Google: los cambios se guardan solo en este dispositivo. Inicia sesión con Google con la misma cuenta en iPhone y Tablet para sincronizar en tiempo real con Firebase.'
          );
        }
        return false;
      }

      if (!options.interactive && isFirestoreQuotaPaused()) {
        return false;
      }

      setNoSessionBanner(null);
      setManualSyncError(null);

      try {
        const reachable = await testFirestoreConnection();
        const [schedRes, trainRes, studyRes, nutriRes] = await Promise.all([
          scheduleStore.syncScheduleWithCloud(),
          store.syncTrainingWithCloud(),
          studyStore.syncStudyWithCloud(),
          nutritionStore.syncNutritionWithCloud(),
        ]);
        if (!isFirestoreQuotaPaused()) {
          await coachSync.publishNow({ force: options.interactive });
        }

        const failures = [schedRes, trainRes, studyRes, nutriRes]
          .filter((r) => !r.ok)
          .map((r) => r.errorMessage)
          .filter((m): m is string => Boolean(m));

        if (!reachable && failures.length === 0) {
          failures.push(
            'No se pudo conectar con Firebase Firestore. Comprueba tu conexión a internet.'
          );
        }

        if (failures.length > 0) {
          setManualSyncError(failures[0]);
          return false;
        }

        clearFirestoreSyncError();
        store.clearSyncError();
        setManualSyncError(null);
        recordLastSyncNow();
        if (options.interactive) {
          showToast('Sincronizado con Firebase (Horario, Entreno, Estudio y Nutrición)');
        }
        return true;
      } catch (error) {
        const fallbackMsg =
          error instanceof Error && error.message
            ? `No se pudo sincronizar con Firebase (${error.message}).`
            : 'No se pudo completar la sincronización con Firebase.';
        setManualSyncError(fallbackMsg);
        return false;
      }
    },
    [
      store,
      scheduleStore,
      studyStore,
      nutritionStore,
      coachSync,
      recordLastSyncNow,
      showToast,
    ]
  );

  const handleManualSync = useCallback(async () => {
    if (manualSyncing) return;
    setManualSyncing(true);
    setDriveSyncNonce((n) => n + 1);
    try {
      await clearFirestoreQuotaPause();
      await runFullCloudSync({ interactive: true });
    } finally {
      setManualSyncing(false);
    }
  }, [manualSyncing, runFullCloudSync]);

  // Active onSnapshot listeners automatically reconnect and sync deltas when online;
  // avoid running an extra 11-query full pull on every brief Wi-Fi/4G micro-drop.
  useEffect(() => {
    const handleOnline = () => {
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistration()
          .then((reg) => reg?.update())
          .catch(() => {});
      }
    };

    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const computeBestProjected1000m = useCallback(() => {
    const summary = computeRunningProgressSummary(store.logs, todayIso);
    return summary.projected1000mSec ?? store.profile.target1000mSec;
  }, [store.logs, store.profile.target1000mSec, todayIso]);

  const triggerDailySummaryWhatsApp = useCallback(() => {
    const payload = formatDailySummaryWhatsAppMessage({
      athleteName: store.profile.displayName,
      dateIso: todayIso,
      projected1000mSec: computeBestProjected1000m(),
      target1000mSec: store.profile.target1000mSec,
      currentPullupsMax: store.profile.currentPullupsMax,
      targetPullups: store.profile.targetPullups,
      currentWeightKg: store.bodyWeights[0]?.weightKg ?? store.profile.currentWeightKg,
      targetWeightKg: store.profile.targetWeightKg,
      todayKcal: todayNutritionTotals.eatenKcal,
      targetKcal: todayNutritionTotals.kcalTarget,
      todayProt: todayNutritionTotals.eatenProt,
      targetProt: todayNutritionTotals.protTarget,
      studyAvgScore: studySummary.avgScore,
      studyCutoff: studySummary.cutoff,
      studyTestsCount: studySummary.testsCount,
      scheduleMetrics,
      coachUrl: coachSync.coachUrl,
    });
    setWhatsappPayload(payload);
  }, [
    computeBestProjected1000m,
    store.profile,
    store.bodyWeights,
    todayIso,
    todayNutritionTotals,
    studySummary,
    scheduleMetrics,
    coachSync.coachUrl,
  ]);

  const buildPeriodReportPayload = useCallback(
    (period: 'semanal' | 'mensual') => {
      const daysWindow = period === 'semanal' ? 7 : 30;
      const startIso = addDaysIso(todayIso, -(daysWindow - 1));
      const periodLogs = store.logs.filter((l) => l.date >= startIso && l.date <= todayIso);
      const runKm = periodLogs
        .filter((l) => l.modality === 'run')
        .reduce((acc, l) => acc + (l.distanceKm || 0), 0);
      const strengthSessions = periodLogs.filter((l) => l.modality === 'strength').length;
      const pullupsTotal = periodLogs.reduce((acc, l) => acc + (l.pullupsTotal || 0), 0);
      const totalMinutes = periodLogs.reduce((acc, l) => acc + (l.durationMin || 0), 0);
      const periodSimulacrosCount = studyStore.history.filter(
        (h) => h.date.slice(0, 10) >= startIso
      ).length;

      const common = {
        athleteName: store.profile.displayName,
        dateIso: todayIso,
        workoutsCount: periodLogs.length,
        runKm: Number(runKm.toFixed(1)),
        strengthSessions,
        pullupsTotal,
        totalMinutes,
        projected1000mSec: computeBestProjected1000m(),
        target1000mSec: store.profile.target1000mSec,
        currentWeightKg: store.bodyWeights[0]?.weightKg ?? store.profile.currentWeightKg,
        targetWeightKg: store.profile.targetWeightKg,
        allWeights: store.bodyWeights,
        studyAvgScore: studySummary.avgScore,
        studyCutoff: studySummary.cutoff,
        studySimulacrosCount: studySummary.testsCount,
        periodSimulacrosCount,
        scheduleMetrics,
        coachUrl: coachSync.coachUrl,
      };

      return period === 'semanal'
        ? formatWeeklySummaryWhatsAppMessage(common)
        : formatMonthlySummaryWhatsAppMessage(common);
    },
    [
      todayIso,
      store.logs,
      store.profile,
      store.bodyWeights,
      studyStore.history,
      studySummary,
      scheduleMetrics,
      coachSync.coachUrl,
      computeBestProjected1000m,
    ]
  );

  const triggerWeeklySummaryWhatsApp = useCallback(() => {
    setWhatsappPayload(buildPeriodReportPayload('semanal'));
  }, [buildPeriodReportPayload]);

  const triggerMonthlySummaryWhatsApp = useCallback(() => {
    setWhatsappPayload(buildPeriodReportPayload('mensual'));
  }, [buildPeriodReportPayload]);

  const handleOpenTodayForDay = (dayKey: DayKey) => {
    setSelectedDayKey(dayKey);
    setActiveTab('hoy');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenTrainingDay = (day: DayKey) => {
    setSelectedTrainingDay(day);
    setActiveTab('entreno');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenStrength = (day: StrengthDayId) => {
    handleOpenTrainingDay(day);
  };

  const handleOpenRun = (day: RunDayId) => {
    handleOpenTrainingDay(day);
  };

  const pendingRaulTopicRef = useRef<number | null>(null);
  const [pendingRaulTopicNum, setPendingRaulTopicNum] = useState<number | null>(null);
  const [raulTopicSentEvent, setRaulTopicSentEvent] = useState<{
    temaNum: number;
    nonce: number;
  } | null>(null);

  const settlePendingRaulTopicShare = useCallback(() => {
    const settledTema = pendingRaulTopicRef.current;
    if (settledTema === null) return;
    pendingRaulTopicRef.current = null;
    setPendingRaulTopicNum(null);
    setRaulTopicSentEvent((prev) => ({
      temaNum: settledTema,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  const handleRecordQuizWithWhatsApp = useCallback(
    async (params: {
      record: StudyHistoryRecord;
      wrongIds: string[];
      correctIds: string[];
      wrongTopicsSummary?: Array<{ tema: number; count: number; title?: string }>;
      questions?: StudyQuestion[];
      answers?: Array<number | null>;
      dudas?: boolean[];
    }): Promise<void> => {
      await studyStore.recordQuizCompletion(params);
      if (params.questions && params.answers && params.dudas) {
        void coachSync.saveAndSyncExamReview({
          record: params.record,
          questions: params.questions,
          answers: params.answers,
          dudas: params.dudas,
        });
      }
      if (coachSync.autoWhatsAppPrompt) {
        setWhatsappPayload(
          formatStudyWhatsAppMessage(
            store.profile.displayName,
            params.record,
            studyStore.studyState.cutoff,
            coachSync.coachUrl,
            {
              wrongTopicsSummary: params.wrongTopicsSummary,
              questions: params.questions,
              answers: params.answers,
              dudas: params.dudas,
            }
          )
        );
      }
    },
    [
      studyStore,
      coachSync,
      store.profile.displayName,
    ]
  );

  const handleShareCompletedQuizToRaul = useCallback(
    (params: {
      record: StudyHistoryRecord;
      wrongTopicsSummary?: Array<{ tema: number; count: number; title?: string }>;
      questions: StudyQuestion[];
      answers: Array<number | null>;
      dudas: boolean[];
    }) => {
      setWhatsappPayload(
        formatStudyWhatsAppMessage(
          store.profile.displayName,
          params.record,
          studyStore.studyState.cutoff,
          coachSync.coachUrl,
          {
            wrongTopicsSummary: params.wrongTopicsSummary,
            questions: params.questions,
            answers: params.answers,
            dudas: params.dudas,
          }
        )
      );
    },
    [store.profile.displayName, studyStore.studyState.cutoff, coachSync.coachUrl]
  );

  const handleShareTopicRead = useCallback(
    (temaNum: number, temaTitle: string) => {
      pendingRaulTopicRef.current = temaNum;
      setPendingRaulTopicNum(temaNum);
      setWhatsappPayload(
        formatTopicReadWhatsAppMessage(
          store.profile.displayName,
          temaNum,
          temaTitle,
          todayIso,
          coachSync.coachUrl
        )
      );
    },
    [store.profile.displayName, todayIso, coachSync.coachUrl]
  );

  const handleSharePsicoResult = useCallback(
    (record: PsicoHistoryRecord) => {
      setWhatsappPayload(
        formatPsicoWhatsAppMessage(
          store.profile.displayName,
          record,
          studyStore.studyState.cutoff,
          coachSync.coachUrl
        )
      );
    },
    [store.profile.displayName, studyStore.studyState.cutoff, coachSync.coachUrl]
  );

  const handleAddWeightWithWhatsApp = useCallback(
    async (weightKg: number, dateStr?: string, note?: string) => {
      const targetDate = dateStr || todayIso;
      await store.addBodyWeight(weightKg, targetDate, note);
      if (coachSync.autoWhatsAppPrompt) {
        const combinedWeights = [
          ...store.bodyWeights.filter((w) => w.date !== targetDate),
          { date: targetDate, weightKg },
        ];
        setWhatsappPayload(
          formatWeightWhatsAppMessage(
            store.profile.displayName,
            weightKg,
            store.profile.targetWeightKg,
            targetDate,
            note,
            coachSync.coachUrl,
            combinedWeights
          )
        );
      }
    },
    [
      store,
      coachSync.autoWhatsAppPrompt,
      coachSync.coachUrl,
      todayIso,
    ]
  );

  return (
    <div className="min-h-screen bg-[#090e17] text-[#f1f5f9] flex flex-col">
      {/* 3-Zone Top Bar Contract (compact 56px + iPhone Dynamic Island safe-area top inset) */}
      <header className="sticky top-0 z-30 pt-safe bg-[#090e17]/95 backdrop-blur-md border-b border-[#223047]">
        <div className="max-w-6xl mx-auto h-14 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-5">
          {/* Zone 1: Brand Emblem + Single-line Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('hoy')}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <img
              src="/cnp-logo-badge.png"
              alt="Escudo Policía Nacional"
              width={32}
              height={32}
              className="w-8 h-8 rounded-lg border border-sky-400/25 object-cover shrink-0 shadow-sm"
            />
            <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white group-hover:text-sky-200 transition-colors">
              Plan CNP
            </span>
          </button>

          {/* Zone 2: Clean Single-Line 6-Tab Nav Links (Desktop & Landscape Tablet lg+) */}
          <nav
            aria-label="Navegación principal"
            className="hidden lg:flex items-center gap-4 xl:gap-6 text-sm font-medium min-w-0"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              const isOff = item.id === 'nutricion' && nutritionDisabled;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={isOff ? 'Nutrición apagada (pulsa para reactivar)' : undefined}
                  onClick={() => handleNavTabSelect(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                    active
                      ? 'border-sky-400 text-white font-semibold'
                      : isOff
                        ? 'border-transparent text-slate-500/70 hover:text-slate-300'
                        : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {isOff && (
                    <span className="text-[10px] font-mono-num text-slate-500">Off</span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Responsive Mobile/Tablet/Desktop Actions + Dedicated Manual Sync & Timestamp */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              data-testid="header-notifications-btn"
              aria-label={
                examDrafts.pendingDrafts.length > 0
                  ? `Notificaciones: ${examDrafts.pendingDrafts.length} PDF listo para revisión`
                  : 'Configurar notificaciones y recordatorios'
              }
              title={
                examDrafts.pendingDrafts.length > 0
                  ? `${examDrafts.pendingDrafts.length} PDF(s) auditado(s) listo(s) para revisión`
                  : 'Notificaciones (30 min antes y pesaje viernes)'
              }
              className={`relative min-h-[38px] min-w-[36px] px-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                examDrafts.pendingDrafts.length > 0
                  ? 'bg-emerald-500/15 border-emerald-400/55 text-emerald-300 hover:bg-emerald-500/25 hover:text-white'
                  : reminders.settings.enabled
                  ? 'bg-[#111927] border-sky-400/40 text-sky-300 hover:text-white'
                  : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              {examDrafts.pendingDrafts.length > 0 || reminders.activeBanner ? (
                <BellRing
                  className={`w-3.5 h-3.5 animate-pulse ${
                    examDrafts.pendingDrafts.length > 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              {examDrafts.pendingDrafts.length > 0 ? (
                <span
                  data-testid="header-bell-drafts-badge"
                  className="font-mono-num text-[11px] font-bold leading-none px-1.5 py-0.5 rounded-md bg-emerald-400 text-slate-950"
                >
                  {examDrafts.pendingDrafts.length}
                </span>
              ) : (
                reminders.settings.enabled && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
                  />
                )
              )}
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Activar pantalla completa'}
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              className={`hidden sm:inline-flex min-h-[38px] min-w-[36px] px-2 rounded-lg border text-xs font-semibold items-center justify-center whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isFullscreen
                  ? 'bg-sky-400/15 border-sky-400/50 text-sky-300'
                  : 'bg-[#111927] border-[#223047] text-slate-300 hover:text-white'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>

            <PWAInstallButton onToast={showToast} />

            {/* Dedicated Manual Sync button + Last-Sync Timestamp (clean on mobile 390px & tablet 768px) */}
            {(() => {
              const hasError = Boolean(
                firestoreAlert || store.syncError || manualSyncError || store.syncStatus === 'error'
              );
              const isLocalOnly = !store.user;
              const btnTone = hasError
                ? 'border-rose-400/70 hover:border-rose-400 text-rose-300'
                : isLocalOnly
                ? 'border-amber-400/55 hover:border-amber-400 text-amber-300'
                : 'border-emerald-400/45 hover:border-emerald-400 text-emerald-300';
              const subText = hasError
                ? 'Error'
                : isLocalOnly
                ? 'Solo local'
                : formatSyncTimeHHMM(lastSyncedAt);
              const subTone = hasError
                ? 'text-rose-300'
                : isLocalOnly
                ? 'text-amber-300'
                : 'text-emerald-300/90';

              return (
                <button
                  type="button"
                  disabled={manualSyncing}
                  onClick={() => void handleManualSync()}
                  data-testid="header-manual-sync-btn"
                  aria-label={`Sincronizar ahora. Estado: ${subText}`}
                  title={
                    isLocalOnly
                      ? 'Sin sesión de Google · Inicia sesión para sincronizar con Firebase'
                      : `Sincronizar ahora con Firebase · Última sync: ${formatSyncTimeHHMM(lastSyncedAt)}`
                  }
                  className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-[#111927] border hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${btnTone}`}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${manualSyncing ? 'animate-spin text-sky-400' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="flex flex-col items-start leading-none text-left">
                    <span className="text-[11px] font-bold text-white">
                      {manualSyncing ? 'Sync...' : 'Sync'}
                    </span>
                    <span
                      data-testid="header-last-sync-time"
                      className={`font-mono-num text-[9.5px] mt-0.5 ${subTone}`}
                    >
                      {subText}
                    </span>
                  </span>
                </button>
              );
            })()}

            {/* Separate Account / Sign-Out control (never collides with Sync!) */}
            {store.user ? (
              <button
                type="button"
                onClick={() => {
                  void store.signOutUser();
                  showToast('Sesión cerrada · Modo local activo');
                }}
                aria-label="Cerrar sesión de Google"
                title={`Conectado como ${store.user.displayName || store.user.email || 'Google'} · Pulsar para cerrar sesión`}
                className="min-h-[38px] min-w-[38px] px-2 sm:px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-rose-300 hover:border-rose-400/50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="hidden xl:inline max-w-[82px] truncate text-slate-200">
                  {store.user.displayName?.split(' ')[0] || 'Cuenta'}
                </span>
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void store.signInWithGoogle()}
                disabled={store.authLoading}
                data-testid="header-google-signin-btn"
                className="min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span>{store.authLoading ? '...' : 'Google'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-nav-safe lg:pb-12">
        <PWAUpdateBanner />
        <OfflineBanner />

        {/* Live In-App Reminder Banner (30-min pre-session, Friday weigh-in, or Sunday/Monday schedule update) */}
        {reminders.activeBanner &&
          !(
            reminders.activeBanner.kind === 'monday_schedule_followup' &&
            reminders.mondayScheduleModalOpen
          ) && (
            <div
              role="status"
              data-testid={`reminder-banner-${reminders.activeBanner.kind}`}
              className={`mb-4 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                reminders.activeBanner.kind === 'sunday_schedule_update' ||
                reminders.activeBanner.kind === 'monday_schedule_followup'
                  ? 'bg-amber-500/15 border border-amber-400/50'
                  : 'bg-sky-500/15 border border-sky-400/50'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {reminders.activeBanner.kind === 'friday_weigh_in' ? (
                  <Scale className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                ) : reminders.activeBanner.kind === 'sunday_schedule_update' ||
                  reminders.activeBanner.kind === 'monday_schedule_followup' ? (
                  <CalendarRange className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                ) : (
                  <BellRing className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="text-xs font-bold text-white">{reminders.activeBanner.title}</div>
                  <p className="text-xs text-slate-200 mt-0.5">{reminders.activeBanner.body}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {reminders.activeBanner.kind === 'friday_weigh_in' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('progreso');
                      setWeighInTriggerNonce((n) => n + 1);
                      reminders.dismissBanner();
                    }}
                    className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Registrar peso ahora
                  </button>
                ) : reminders.activeBanner.kind === 'sunday_schedule_update' ||
                  reminders.activeBanner.kind === 'monday_schedule_followup' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('horarios');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        reminders.dismissBanner();
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Actualizar horarios
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        reminders.markWeeklyScheduleUpdated();
                        showToast('Horarios de la semana marcados como actualizados');
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-emerald-500/20 border border-emerald-400/45 hover:bg-emerald-500/30 text-emerald-200 text-xs font-bold cursor-pointer"
                    >
                      Ya actualizado
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('hoy');
                      reminders.dismissBanner();
                    }}
                    className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Ver horario
                  </button>
                )}
                <button
                  type="button"
                  onClick={reminders.dismissBanner}
                  aria-label="Cerrar recordatorio"
                  className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

        {(() => {
          const activeSyncMessage =
            firestoreAlert?.message || store.syncError || manualSyncError || noSessionBanner;
          if (!activeSyncMessage) return null;
          const isAuthIssue =
            !store.user || firestoreAlert?.category === 'unauthenticated';
          const isQuotaIssue = firestoreAlert?.category === 'quota';
          const toneClasses =
            isAuthIssue || isQuotaIssue
              ? 'bg-amber-500/12 border-amber-500/45 text-amber-100'
              : 'bg-rose-500/12 border-rose-500/45 text-rose-100';

          return (
            <div
              role="alert"
              data-testid="firestore-sync-error-banner"
              className={`mb-5 rounded-xl border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${toneClasses}`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${isAuthIssue || isQuotaIssue ? 'text-amber-300' : 'text-rose-300'}`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="font-bold text-white">
                    {isAuthIssue
                      ? 'Sin sesión en la nube (Firebase)'
                      : isQuotaIssue
                        ? 'Cuota diaria gratuita de Firebase alcanzada'
                        : 'Error de sincronización con Firebase'}
                  </div>
                  <p className="leading-relaxed mt-0.5 opacity-95">{activeSyncMessage}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {isAuthIssue ? (
                  <button
                    type="button"
                    onClick={() => void store.signInWithGoogle()}
                    disabled={store.authLoading}
                    className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px] whitespace-nowrap cursor-pointer"
                  >
                    Iniciar sesión con Google
                  </button>
                ) : (
                  <>
                    {isQuotaIssue && (
                      <a
                        href={FIRESTORE_UPGRADE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px] whitespace-nowrap inline-flex items-center"
                      >
                        Ampliar cuota Firebase
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={manualSyncing}
                      onClick={() => void handleManualSync()}
                      className={`min-h-[34px] px-3 rounded-lg font-bold text-[11px] whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        isQuotaIssue
                          ? 'bg-[#090e17] border border-amber-400/45 text-amber-100 hover:bg-amber-500/15'
                          : 'bg-rose-400 hover:bg-rose-300 text-slate-950'
                      }`}
                    >
                      {manualSyncing ? 'Reintentando...' : 'Reintentar Sync'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearFirestoreSyncError();
                    store.clearSyncError();
                    setManualSyncError(null);
                    setNoSessionBanner(null);
                  }}
                  aria-label="Cerrar aviso"
                  className="w-8 h-8 rounded-lg bg-[#111927] border border-white/15 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

        {activeTab === 'hoy' && (
          <WeekOverview
            selectedDayKey={selectedDayKey}
            onSelectDayKey={setSelectedDayKey}
            customTopics={customTopics}
            onSelectDailyTopic={handleSelectDailyTopic}
            profile={store.profile}
            logs={store.logs}
            strengthPlans={store.strengthPlans}
            runPlans={store.runPlans}
            weeklyTrainingPlan={store.weeklyTrainingPlan}
            syncStatus={store.syncStatus}
            todayNutrition={todayNutritionTotals}
            nutritionDisabled={nutritionDisabled}
            studySummary={studySummary}
            onOpenStrength={handleOpenStrength}
            onOpenRun={handleOpenRun}
            onOpenTrainingDay={handleOpenTrainingDay}
            onOpenNutrition={() => {
              setActiveTab('nutricion');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenStudy={() => {
              setActiveTab('estudio');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            weeklySchedule={scheduleStore.schedule}
            onSetScheduleBlockStatus={scheduleStore.setBlockStatus}
            onAddScheduleBlock={scheduleStore.addBlock}
            onUpdateScheduleBlock={scheduleStore.updateBlock}
            onDeleteScheduleBlock={scheduleStore.deleteBlock}
            onReorderScheduleBlocks={scheduleStore.reorderBlocks}
            onResetScheduleDay={scheduleStore.resetDayToAuto}
            onApplyAiDaySchedule={scheduleStore.applyAiDaySchedule}
            onApplyAiWeeklySchedule={scheduleStore.applyAiWeeklySchedule}
            onLogRecovery={async (payload) => {
              await store.addWorkoutLog(payload);
              if (coachSync.autoWhatsAppPrompt) {
                setWhatsappPayload(
                  formatWorkoutWhatsAppMessage(
                    store.profile.displayName,
                    payload,
                    coachSync.coachUrl
                  )
                );
              }
            }}
            onToast={showToast}
          />
        )}

        {activeTab === 'horarios' && (
          <ScheduleWorkspace
            selectedDayKey={selectedDayKey}
            onSelectDayKey={setSelectedDayKey}
            schedule={scheduleStore.schedule}
            scheduleMetrics={scheduleMetrics}
            strengthPlans={store.strengthPlans}
            runPlans={store.runPlans}
            weeklyTrainingPlan={store.weeklyTrainingPlan}
            logs={store.logs}
            studyHistory={studyStore.history}
            todayNutrition={todayNutritionTotals}
            nutritionDisabled={nutritionDisabled}
            customTopics={customTopics}
            onSelectDailyTopic={handleSelectDailyTopic}
            onSetBlockStatus={scheduleStore.setBlockStatus}
            onAddBlock={scheduleStore.addBlock}
            onUpdateBlock={scheduleStore.updateBlock}
            onDeleteBlock={scheduleStore.deleteBlock}
            onResetDay={scheduleStore.resetDayToAuto}
            onApplyAiDay={scheduleStore.applyAiDaySchedule}
            onApplyAiWeek={scheduleStore.applyAiWeeklySchedule}
            onOpenTodayForDay={handleOpenTodayForDay}
            onOpenStrength={handleOpenStrength}
            onOpenRun={handleOpenRun}
            onOpenTrainingDay={handleOpenTrainingDay}
            onOpenNutrition={() => {
              setActiveTab('nutricion');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenStudy={() => {
              setActiveTab('estudio');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onApplyParsedWeeklySchedule={handleApplyParsedWeeklySchedule}
            onToast={showToast}
          />
        )}

        {activeTab === 'entreno' && (
          <div className="space-y-5">
            {/* Automatic Today Training Detection Banner */}
            <TodayTrainingBanner
              todayTraining={todayTraining}
              selectedTrainingDay={selectedTrainingDay}
              onJumpToTodayWorkout={handleJumpToTodayTraining}
              onStartTodayWorkout={() => {
                handleJumpToTodayTraining();
                setFocusWorkoutOpen(true);
              }}
              onLogRecovery={async () => {
                const payload = {
                  date: todayIso,
                  dayKey: todayDayKey,
                  modality: 'recovery' as const,
                  title: todayTraining.title,
                  location: todayTraining.location,
                  durationMin: 45,
                  estimatedKcalBurn: estimateWorkoutKcal({
                    modality: 'recovery',
                    weightKg: store.profile.currentWeightKg,
                    durationMin: 45,
                  }),
                  distanceKm: 0,
                  avgPaceSecPerKm: 0,
                  cadenceSpm: 0,
                  avgHr: 0,
                  splits: [],
                  pullupsTotal: 0,
                  totalSets: 0,
                  effortRpe: 3,
                  shoulderStatus: 'ok' as const,
                  lumbarStatus: 'ok' as const,
                  sensations: ['Recuperación activa', 'Hombro OK', 'Lumbar OK'],
                  notes: todayWeeklyDay.descripcion || todayTraining.subtitle,
                  source: 'manual' as const,
                };
                await store.addWorkoutLog(payload);
                if (coachSync.autoWhatsAppPrompt) {
                  setWhatsappPayload(
                    formatWorkoutWhatsAppMessage(
                      store.profile.displayName,
                      payload,
                      coachSync.coachUrl
                    )
                  );
                }
                showToast('Recuperación registrada y sincronizada');
              }}
            />

            {/* Universal 1-Step Workout Screenshot Importer (Any App · Any Modality) */}
            <UniversalWorkoutScreenshotCard
              currentWeightKg={store.profile.currentWeightKg}
              fallbackLocation={selectedWeeklyDay.ubicacion || undefined}
              onAutoSaveWorkout={async (payload, parsedExtras) => {
                const saved = await store.addWorkoutLog(payload);
                if (coachSync.autoWhatsAppPrompt) {
                  setWhatsappPayload(
                    formatWorkoutWhatsAppMessage(
                      store.profile.displayName,
                      {
                        ...payload,
                        durationSec: parsedExtras?.durationSec || undefined,
                        maxHr: parsedExtras?.maxHr || undefined,
                        elevationGainM: parsedExtras?.elevationGainM || undefined,
                        appSource: parsedExtras?.appSource || undefined,
                        exercisesSummary: parsedExtras?.exercisesSummary || undefined,
                      },
                      coachSync.coachUrl
                    )
                  );
                }
                return saved;
              }}
              onChangeWorkoutDate={async (logId, newDateIso, parsedExtras) => {
                const updated = await store.updateWorkoutLogDate(logId, newDateIso);
                if (updated && whatsappPayload?.kind === 'workout') {
                  setWhatsappPayload(
                    formatWorkoutWhatsAppMessage(
                      store.profile.displayName,
                      {
                        ...updated,
                        durationSec: parsedExtras?.durationSec || undefined,
                        maxHr: parsedExtras?.maxHr || undefined,
                        elevationGainM: parsedExtras?.elevationGainM || undefined,
                        appSource: parsedExtras?.appSource || undefined,
                        exercisesSummary: parsedExtras?.exercisesSummary || undefined,
                      },
                      coachSync.coachUrl
                    )
                  );
                }
                return updated;
              }}
              onDeleteWorkout={store.deleteWorkoutLog}
              onToast={showToast}
            />

            {/* Dynamic 7-Day Weekly Training Selector (Lun - Dom synced from PDF + edits) */}
            <nav
              aria-label="Sesiones de entrenamiento de la semana"
              data-testid="weekly-training-day-selector"
              className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2"
            >
              {DAY_KEYS_ORDER.map((dk) => {
                const dayPlan = store.weeklyTrainingPlan[dk];
                const isActive = selectedTrainingDay === dk;
                const isToday = todayDayKey === dk;
                const tipo = dayPlan.tipo;

                const activeStyle =
                  tipo === 'Fuerza'
                    ? 'bg-sky-400/15 border-sky-400 text-white'
                    : tipo === 'Carrera'
                    ? 'bg-emerald-400/15 border-emerald-400 text-white'
                    : tipo === 'Recuperacion'
                    ? 'bg-teal-400/15 border-teal-400 text-white'
                    : 'bg-slate-400/15 border-slate-400 text-white';

                const iconAccent =
                  tipo === 'Fuerza'
                    ? 'text-sky-300'
                    : tipo === 'Carrera'
                    ? 'text-emerald-300'
                    : tipo === 'Recuperacion'
                    ? 'text-teal-300'
                    : 'text-slate-400';

                const DayIcon =
                  tipo === 'Fuerza'
                    ? Dumbbell
                    : tipo === 'Carrera'
                    ? Footprints
                    : tipo === 'Recuperacion'
                    ? Waves
                    : Coffee;

                return (
                  <button
                    key={dk}
                    type="button"
                    data-testid={`training-day-btn-${dk}`}
                    aria-pressed={isActive}
                    onClick={() => setSelectedTrainingDay(dk)}
                    className={`min-h-[56px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                      isActive
                        ? activeStyle
                        : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1 ${
                          isActive ? iconAccent : 'text-slate-400'
                        }`}
                      >
                        <DayIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                        {DAY_SHORT_LABELS[dk]}
                      </span>
                      {isToday && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-white">
                          Hoy
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-semibold truncate mt-0.5">
                      {dayPlan.tituloCorto}
                    </span>
                  </button>
                );
              })}
            </nav>

            {selectedWeeklyDay.tipo === 'Fuerza' ? (
              <StrengthWorkspace
                selectedDay={selectedTrainingDay}
                onSelectDay={setSelectedTrainingDay}
                strengthPlans={store.strengthPlans}
                dynamicPlan={selectedDynamicStrengthPlan}
                weeklyDayPlan={selectedWeeklyDay}
                onRequestEditWeeklyDay={() => setEditingTrainingDay(selectedTrainingDay)}
                activeSessions={store.activeSessions}
                strengthProgress={store.strengthProgress}
                currentWeightKg={store.profile.currentWeightKg}
                soundEnabled={store.soundEnabled}
                onToggleSound={() => store.setSoundEnabled((v) => !v)}
                onUpdateSession={store.updateActiveStrengthSession}
                onResetSession={store.resetActiveStrengthSession}
                onSavePlan={store.saveStrengthPlan}
                onResetPlan={store.resetStrengthPlan}
                onCompleteSession={async (logPayload, exerciseUpdates) => {
                  await store.addWorkoutLog(logPayload);
                  await store.saveStrengthProgressBatch(exerciseUpdates);
                  if (coachSync.autoWhatsAppPrompt) {
                    setWhatsappPayload(
                      formatWorkoutWhatsAppMessage(
                        store.profile.displayName,
                        logPayload,
                        coachSync.coachUrl
                      )
                    );
                  }
                }}
                externalStartNonce={guidedStartNonce}
                onConsumeExternalStart={() => setGuidedStartNonce(0)}
                onToast={showToast}
              />
            ) : selectedWeeklyDay.tipo === 'Carrera' ? (
              <RunningWorkspace
                selectedRunDay={selectedTrainingDay}
                onSelectRunDay={setSelectedTrainingDay}
                runPlans={store.runPlans}
                dynamicPlan={selectedDynamicRunPlan}
                weeklyDayPlan={selectedWeeklyDay}
                onRequestEditWeeklyDay={() => setEditingTrainingDay(selectedTrainingDay)}
                currentWeightKg={store.profile.currentWeightKg}
                soundEnabled={store.soundEnabled}
                onSaveRunPlan={store.saveRunPlan}
                onResetRunPlan={store.resetRunPlan}
                onSaveRun={async (payload) => {
                  await store.addWorkoutLog(payload);
                  if (coachSync.autoWhatsAppPrompt) {
                    setWhatsappPayload(
                      formatWorkoutWhatsAppMessage(
                        store.profile.displayName,
                        payload,
                        coachSync.coachUrl
                      )
                    );
                  }
                }}
                externalStartNonce={guidedStartNonce}
                onConsumeExternalStart={() => setGuidedStartNonce(0)}
                onToast={showToast}
              />
            ) : (
              <WeeklyTrainingNonGuidedCard
                dayKey={selectedTrainingDay}
                dayPlan={selectedWeeklyDay}
                onEditDay={() => setEditingTrainingDay(selectedTrainingDay)}
                onLogRecovery={
                  selectedWeeklyDay.tipo === 'Recuperacion'
                    ? async () => {
                        const payload = {
                          date: todayIso,
                          dayKey: selectedTrainingDay,
                          modality: 'recovery' as const,
                          title: selectedWeeklyDay.tituloCorto,
                          location: selectedWeeklyDay.ubicacion || 'Piscina / Sauna',
                          durationMin: 45,
                          estimatedKcalBurn: estimateWorkoutKcal({
                            modality: 'recovery',
                            weightKg: store.profile.currentWeightKg,
                            durationMin: 45,
                          }),
                          distanceKm: 0,
                          avgPaceSecPerKm: 0,
                          cadenceSpm: 0,
                          avgHr: 0,
                          splits: [],
                          pullupsTotal: 0,
                          totalSets: 0,
                          effortRpe: 3,
                          shoulderStatus: 'ok' as const,
                          lumbarStatus: 'ok' as const,
                          sensations: ['Recuperación activa', 'Hombro OK', 'Lumbar OK'],
                          notes: selectedWeeklyDay.descripcion || selectedWeeklyDay.subtituloRitmo,
                          source: 'manual' as const,
                        };
                        await store.addWorkoutLog(payload);
                        if (coachSync.autoWhatsAppPrompt) {
                          setWhatsappPayload(
                            formatWorkoutWhatsAppMessage(
                              store.profile.displayName,
                              payload,
                              coachSync.coachUrl
                            )
                          );
                        }
                        showToast('Recuperación registrada y sincronizada');
                      }
                    : undefined
                }
              />
            )}

            <TrainingHistoryCard
              logs={store.logs}
              onChangeLogDate={store.updateWorkoutLogDate}
              onDeleteLog={store.deleteWorkoutLog}
              onToast={showToast}
            />
          </div>
        )}

        {activeTab === 'nutricion' && (
          <NutritionWorkspace
            profile={store.profile}
            nutritionState={nutritionStore.state}
            weeklyMenu={nutritionStore.weeklyMenu}
            hasCustomMenu={nutritionStore.hasCustomMenu}
            todayBurnedKcal={todayBurnedKcal}
            onResetCustomWeeklyMenu={nutritionStore.resetCustomWeeklyMenu}
            onUpdateMealOption={nutritionStore.updateMealOption}
            onRestoreMealOption={nutritionStore.restoreMealOption}
            onAddCustomFood={nutritionStore.addCustomFood}
            onDeleteCustomFood={nutritionStore.deleteCustomFood}
            onSaveMealTemplate={nutritionStore.saveMealTemplate}
            onDeleteMealTemplate={nutritionStore.deleteMealTemplate}
            onDistributeWeeklyPdfText={handleDistributeNutritionPdfText}
            onToggleMeal={nutritionStore.toggleMeal}
            onCycleVariant={nutritionStore.cycleMealVariant}
            onAddExtraMeal={nutritionStore.addExtraMeal}
            onRemoveExtraMeal={nutritionStore.removeExtraMeal}
            onResetDay={nutritionStore.resetDay}
            onToggleSupplement={nutritionStore.toggleSupplement}
            onToggleInventory={nutritionStore.toggleInventoryItem}
            onAddCustomInventory={nutritionStore.addCustomInventoryItem}
            onRemoveCustomInventory={nutritionStore.removeCustomInventoryItem}
            onResetInventoryChecked={nutritionStore.resetInventoryChecked}
            onAddScanHistory={nutritionStore.addScanHistory}
            onClearScanHistory={nutritionStore.clearScanHistory}
            nutritionDisabled={nutritionDisabled}
            onToggleNutritionDisabled={handleToggleNutritionDisabled}
            onToast={showToast}
          />
        )}

        {activeTab === 'estudio' && (
          <StudyWorkspace
            studyState={studyStore.studyState}
            allQuestions={studyStore.allQuestions}
            customQuestions={studyStore.customQuestions}
            excludedQuestions={studyStore.excludedQuestions}
            history={studyStore.history}
            weeklySchedule={scheduleStore.schedule}
            customTopics={customTopics}
            topicTouchMap={topicTouchMap}
            onRecordTopicTouches={handleRecordTopicTouches}
            onRegisterHistoricalTopics={handleRegisterHistoricalTopics}
            onRemoveTopicFromCurve={handleRemoveTopicFromCurve}
            onToggleTopicRead={handleToggleTopicRead}
            onSaveDriveTemarioIndex={studyStore.saveDriveTemarioIndex}
            driveSyncNonce={driveSyncNonce}
            onResetTopicTouches={handleResetTopicTouches}
            onSelectDailyTopic={handleSelectDailyTopic}
            onConsumePrintableSimNumber={studyStore.consumeNextPrintableSimNumber}
            onSetPrintableSimCounter={studyStore.setPrintableSimCounter}
            officialSimulacros={officialSimulacros.simulacros}
            officialSimulacrosLoading={officialSimulacros.loading}
            simulacroCoachPrefs={officialSimulacros.prefs}
            todayCorrectionSlot={officialSimulacros.todayCorrectionSlot}
            notificationPermission={officialSimulacros.notificationPermission}
            onSimulacroGenerated={officialSimulacros.saveGeneratedSimulacro}
            onUpdateSimulacroQuestions={officialSimulacros.updateOfficialSimulacroQuestions}
            onOpenCorrectionModal={officialSimulacros.openCorrectionModal}
            onToggleCorrectionAlarm={officialSimulacros.requestCorrectionAlarmToggle}
            onUpdateSimulacroCoachPrefs={officialSimulacros.updatePrefs}
            onToggleFav={studyStore.toggleFav}
            onMarkDominated={studyStore.markWrongDominated}
            onRecordQuizCompletion={handleRecordQuizWithWhatsApp}
            onUpdateQuizCompletionRecord={studyStore.updateQuizCompletionRecord}
            onAddSingleQuestion={studyStore.addSingleQuestion}
            onAddGeneratedQuestionsBatch={studyStore.addGeneratedQuestionsBatch}
            onImportUniversalText={studyStore.importUniversalText}
            onUpdateQuestion={studyStore.updateSingleQuestion}
            onBatchUpdateQuestions={studyStore.batchUpdateQuestions}
            onExcludeQuestion={studyStore.excludeDefectiveQuestion}
            onRestoreExcludedQuestion={studyStore.restoreExcludedQuestion}
            onDeleteQuestion={studyStore.deleteQuestion}
            onClearQuestionBank={studyStore.clearQuestionBank}
            onApplyBankReaudit={studyStore.applyBankReauditBatch}
            onReclassifyBankTopicsLocally={studyStore.reclassifyBankTopicsLocally}
            onApplyTopicVerificationUpdates={studyStore.applyTopicVerificationUpdates}
            autoReaudit={autoReaudit}
            onDeleteHistoryRecord={studyStore.deleteHistoryRecord}
            onBuildFullBackupPayload={studyStore.buildFullBackupPayload}
            driveAccessToken={store.driveAccessToken}
            cachedDriveFileIds={autoDriveSync.cachedDriveFileIds}
            driveAutoSyncing={autoDriveSync.driveAutoSyncing}
            drivePrecaching={autoDriveSync.drivePrecaching}
            onMarkDriveFileCached={autoDriveSync.markDriveFileCached}
            authLoading={store.authLoading}
            processedDriveFiles={studyStore.processedDriveFiles}
            driveBankMeta={studyStore.driveBankMeta}
            driveBankSyncing={studyStore.driveBankSyncing}
            driveBankSyncError={studyStore.driveBankSyncError}
            onSyncDriveBank={studyStore.syncBankFromDriveAppsScript}
            onMarkDriveFileProcessed={studyStore.markDriveFileProcessed}
            onConnectGoogleDrive={store.signInWithGoogle}
            onShareTopicRead={handleShareTopicRead}
            onShareCompletedQuiz={handleShareCompletedQuizToRaul}
            pendingRaulTopicNum={pendingRaulTopicNum}
            raulTopicSentEvent={raulTopicSentEvent}
            onSharePsicoResult={handleSharePsicoResult}
            pendingExamDrafts={examDrafts.pendingDrafts}
            updatingDraftId={examDrafts.updatingDraftId}
            requestedDraftToReview={requestedDraftToReview}
            onClearRequestedDraft={() => setRequestedDraftToReview(null)}
            onMarkExamDraftStatus={examDrafts.markDraftStatus}
            onToast={showToast}
          />
        )}

        {activeTab === 'progreso' && (
          <ProgressWorkspace
            profile={store.profile}
            logs={store.logs}
            bodyWeights={store.bodyWeights}
            todayNutrition={todayNutritionTotals}
            nutritionState={nutritionStore.state}
            nutritionDisabled={nutritionDisabled}
            studyState={studyStore.studyState}
            studyQuestions={studyStore.allQuestions}
            studyHistory={studyStore.history}
            scheduleMetrics={scheduleMetrics}
            coachUrl={coachSync.coachUrl}
            coachLastPublishedAt={coachSync.lastPublishedAt}
            coachPublishing={coachSync.publishing}
            onShareDailySummaryWhatsApp={triggerDailySummaryWhatsApp}
            onShareWeeklySummaryWhatsApp={triggerWeeklySummaryWhatsApp}
            onShareMonthlySummaryWhatsApp={triggerMonthlySummaryWhatsApp}
            syncStatus={store.syncStatus}
            weighInTriggerNonce={weighInTriggerNonce}
            onUpdateProfile={store.updateProfileGoals}
            onRefreshCoachSnapshot={coachSync.syncIfChanged}
            onAddWeight={handleAddWeightWithWhatsApp}
            onDeleteWeight={store.deleteBodyWeight}
            onClearQuestionBank={studyStore.clearQuestionBank}
            onToast={showToast}
          />
        )}
      </main>

      {/* Mobile & Portrait Tablet Fixed Bottom Navigation (Thumb Zone, 6 Tabs) */}
      <nav
        aria-label="Navegación móvil"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#090e17]/95 backdrop-blur-md border-t border-[#223047] pb-safe"
      >
        <div className="grid grid-cols-6 h-15 max-w-2xl mx-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const isOff = item.id === 'nutricion' && nutritionDisabled;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  handleNavTabSelect(item.id);
                  window.scrollTo({ top: 0, behavior: 'instant' });
                }}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] cursor-pointer ${
                  active
                    ? 'text-sky-400'
                    : isOff
                      ? 'text-slate-600'
                      : 'text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] sm:text-[11px] leading-none font-semibold tracking-tight truncate max-w-full px-0.5">
                  {isOff ? 'Nutr. Off' : item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Full-Screen Zero-Scroll Mobile Focused Workout Player */}
      <FocusWorkoutModal
        open={focusWorkoutOpen}
        mode={todayTraining.modality === 'run' ? 'run' : 'strength'}
        dayKey={todayDayKey}
        strengthPlan={todayDynamicStrengthPlan}
        runPlan={todayDynamicRunPlan}
        activeStrengthSession={store.activeSessions[todayDayKey]}
        strengthProgress={store.strengthProgress}
        currentWeightKg={store.profile.currentWeightKg}
        soundEnabled={store.soundEnabled}
        onUpdateStrengthSession={store.updateActiveStrengthSession}
        onResetStrengthSession={store.resetActiveStrengthSession}
        onCompleteStrengthSession={async (logPayload, exerciseUpdates) => {
          await store.addWorkoutLog(logPayload);
          await store.saveStrengthProgressBatch(exerciseUpdates);
          if (coachSync.autoWhatsAppPrompt) {
            setWhatsappPayload(
              formatWorkoutWhatsAppMessage(
                store.profile.displayName,
                logPayload,
                coachSync.coachUrl
              )
            );
          }
        }}
        onCompleteRunSession={async (logPayload) => {
          await store.addWorkoutLog(logPayload);
          if (coachSync.autoWhatsAppPrompt) {
            setWhatsappPayload(
              formatWorkoutWhatsAppMessage(
                store.profile.displayName,
                logPayload,
                coachSync.coachUrl
              )
            );
          }
        }}
        onOpenRunLiveTool={() => {
          setSelectedTrainingDay(todayDayKey);
          setActiveTab('entreno');
        }}
        onClose={() => setFocusWorkoutOpen(false)}
        onToast={showToast}
      />

      {/* Dynamic Weekly Training Day Editor Modal */}
      {editingTrainingDay && (
        <WeeklyTrainingDayEditorModal
          dayKey={editingTrainingDay}
          initialDay={store.weeklyTrainingPlan[editingTrainingDay]}
          onSave={async (dayKey, nextDay) => {
            await store.updateWeeklyTrainingDay(dayKey, nextDay);
            showToast(`Entrenamiento de ${DAY_LABELS_ES[dayKey]} guardado y sincronizado`);
          }}
          onClose={() => setEditingTrainingDay(null)}
        />
      )}

      {/* Notifications Settings Modal */}
      <NotificationCenterModal
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        settings={reminders.settings}
        permission={reminders.permission}
        nextUpcomingText={reminders.nextUpcomingText}
        onUpdateSettings={reminders.updateSettings}
        onRequestPermission={reminders.requestNotificationPermission}
        onSendTest={reminders.sendTestNotification}
        pendingExamDrafts={examDrafts.pendingDrafts}
        updatingDraftId={examDrafts.updatingDraftId}
        onOpenExamDraft={(draft) => {
          setNotificationsOpen(false);
          setActiveTab('estudio');
          setRequestedDraftToReview(draft);
        }}
        onDiscardExamDraft={async (draft) => {
          const ok = await examDrafts.markDraftStatus(draft.id, 'DESCARTADO');
          if (ok) {
            showToast(`Borrador «${draft.nombreArchivo}» marcado como descartado`);
          } else {
            showToast('No se pudo actualizar el estado del borrador en Firestore');
          }
        }}
        onToast={showToast}
      />

      {/* Monday First-Open Weekly Schedule Reminder Modal (when Sunday update was missed) */}
      <MondayScheduleReminderModal
        open={reminders.mondayScheduleModalOpen}
        onGoToSchedule={() => {
          reminders.snoozeMondayScheduleModal();
          setActiveTab('horarios');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onMarkAlreadyUpdated={() => {
          reminders.markWeeklyScheduleUpdated();
          showToast('Horarios de esta semana marcados como actualizados');
        }}
        onRemindLater={() => {
          reminders.snoozeMondayScheduleModal();
        }}
      />

      {/* Non-blocking Raúl Visual Report Share Prompt (PNG Chart + Dynamic Text) */}
      <WhatsAppShareToast
        payload={whatsappPayload}
        onSent={(sentPayload) => {
          if (sentPayload.kind === 'topic_read') {
            settlePendingRaulTopicShare();
          }
        }}
        onDismiss={() => {
          if (whatsappPayload?.kind === 'topic_read') {
            settlePendingRaulTopicShare();
          }
          setWhatsappPayload(null);
        }}
        onCopied={(msg) => showToast(msg || 'Reporte listo para enviar a Raúl')}
      />

      {/* Global Official Simulacro Correction + Photo Upload + Raul Share Modal */}
      <SimulacroCorrectionModal
        open={officialSimulacros.correctionModalOpen}
        simulacros={officialSimulacros.simulacros}
        initialTargetId={officialSimulacros.correctionModalTargetId}
        initialStartWithA9={officialSimulacros.correctionModalStartA9}
        prefs={officialSimulacros.prefs}
        onClose={officialSimulacros.closeCorrectionModal}
        onSaveCorrection={officialSimulacros.saveCorrectionAndCreateReport}
      />

      {/* Toast Feedback */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 top-safe-toast z-50 px-4 py-2 rounded-xl bg-emerald-400 text-slate-950 text-xs font-bold shadow-xl whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const reportId = getSimulacroReportIdFromUrl();
  const coachShareCode = getCoachShareCodeFromUrl();
  return (
    <ErrorBoundary>
      {reportId ? (
        <CoachSimulacroReportView reportId={reportId} />
      ) : coachShareCode ? (
        <CoachPortalView shareCode={coachShareCode} />
      ) : (
        <PlanCnpApp />
      )}
    </ErrorBoundary>
  );
}
