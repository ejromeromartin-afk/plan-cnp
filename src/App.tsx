import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellRing,
  BookOpen,
  CalendarDays,
  Cloud,
  Dumbbell,
  Footprints,
  LogOut,
  Maximize2,
  Minimize2,
  Scale,
  Utensils,
  X,
} from 'lucide-react';
import { CoachPortalView } from './components/CoachPortalView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NotificationCenterModal } from './components/NotificationCenterModal';
import { NutritionWorkspace } from './components/NutritionWorkspace';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { ProgressWorkspace } from './components/ProgressWorkspace';
import { RunningWorkspace } from './components/RunningWorkspace';
import { StrengthWorkspace } from './components/StrengthWorkspace';
import { StudyWorkspace } from './components/StudyWorkspace';
import { WeekOverview } from './components/WeekOverview';
import { WhatsAppShareToast } from './components/WhatsAppShareToast';
import { useCoachSync } from './hooks/useCoachSync';
import { useNutritionStore } from './hooks/useNutritionStore';
import { useReminders } from './hooks/useReminders';
import { useScheduleStore } from './hooks/useScheduleStore';
import { useStudyStore } from './hooks/useStudyStore';
import { useTrainingStore } from './hooks/useTrainingStore';
import type { StudyHistoryRecord } from './types/study';
import type { RunDayId, StrengthDayId } from './types/training';
import {
  computeDayNutritionTotals,
  getTodayNutritionDayId,
} from './utils/nutritionMath';
import { computeScheduleMetrics } from './utils/scheduleMetrics';
import {
  getDayKeyFromDate,
  getTodayISO,
  project1000mSeconds,
} from './utils/trainingMath';
import {
  formatDailySummaryWhatsAppMessage,
  formatStudyWhatsAppMessage,
  formatWeightWhatsAppMessage,
  formatWorkoutWhatsAppMessage,
  type WhatsAppSharePayload,
} from './utils/whatsappShare';

type MainTab = 'hoy' | 'entreno' | 'nutricion' | 'estudio' | 'progreso';
type TrainingSubTab = 'fuerza' | 'carrera';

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

function PlanCnpApp() {
  const store = useTrainingStore();
  const nutritionStore = useNutritionStore(store.user, store.authReady);
  const studyStore = useStudyStore(store.user, store.authReady);
  const scheduleStore = useScheduleStore(
    store.user,
    store.authReady,
    store.strengthPlans,
    store.runPlans
  );

  const [activeTab, setActiveTab] = useState<MainTab>('hoy');
  const [trainingSubTab, setTrainingSubTab] = useState<TrainingSubTab>('fuerza');
  const [selectedStrengthDay, setSelectedStrengthDay] = useState<StrengthDayId>('martes');
  const [selectedRunDay, setSelectedRunDay] = useState<RunDayId>('lunes');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [whatsappPayload, setWhatsappPayload] = useState<WhatsAppSharePayload | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2600);
  }, []);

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

  const navItems: Array<{ id: MainTab; label: string; icon: typeof CalendarDays }> = [
    { id: 'hoy', label: 'Hoy', icon: CalendarDays },
    { id: 'entreno', label: 'Entreno', icon: Dumbbell },
    { id: 'nutricion', label: 'Nutrición', icon: Utensils },
    { id: 'estudio', label: 'Estudio', icon: BookOpen },
    { id: 'progreso', label: 'Progreso', icon: Activity },
  ];

  // Live cross-module metrics
  const todayIso = getTodayISO();
  const todayDayKey = getDayKeyFromDate(todayIso);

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
      }),
    [nutritionStore.state, store.profile.targetKcal, store.profile.targetProteinG, todayBurnedKcal]
  );

  const studySummary = useMemo(() => {
    const testsCount = studyStore.history.length;
    const avgScore =
      testsCount > 0
        ? studyStore.history.reduce((s, h) => s + h.score, 0) / testsCount
        : 0;
    const wrongCount = studyStore.allQuestions.filter(
      (q) => Boolean(studyStore.studyState.wrongMap[q.id])
    ).length;
    return {
      totalQuestions: studyStore.allQuestions.length,
      testsCount,
      avgScore,
      cutoff: studyStore.studyState.cutoff,
      wrongCount,
    };
  }, [
    studyStore.allQuestions,
    studyStore.history,
    studyStore.studyState.cutoff,
    studyStore.studyState.wrongMap,
  ]);

  const scheduleMetrics = useMemo(
    () => computeScheduleMetrics(scheduleStore.schedule, todayIso, todayDayKey),
    [scheduleStore.schedule, todayIso, todayDayKey]
  );

  // 30-min pre-session & Friday weigh-in notifications
  const reminders = useReminders(scheduleStore.schedule, store.bodyWeights);

  // Separate Personal Trainer live sync (/coachSnapshots/{shareCode})
  const coachSync = useCoachSync({
    user: store.user,
    authReady: store.authReady,
    profile: store.profile,
    logs: store.logs,
    weights: store.bodyWeights,
    todayKcal: todayNutritionTotals.eatenKcal,
    todayProt: todayNutritionTotals.eatenProt,
    studyAvgScore: studySummary.avgScore,
    studyCutoff: studySummary.cutoff,
    studyHistory: studyStore.history,
    studyBankCount: studySummary.totalQuestions,
    scheduleMetrics,
  });

  // Auto background sync + Service Worker update check whenever internet returns
  useEffect(() => {
    const handleOnline = () => {
      scheduleStore.flushScheduleSync();
      void coachSync.publishNow();
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistration()
          .then((reg) => reg?.update())
          .catch(() => {});
      }
      showToast('Conexión recuperada · Datos sincronizados automáticamente');
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [scheduleStore, coachSync, showToast]);

  const triggerDailySummaryWhatsApp = useCallback(() => {
    let projected = store.profile.target1000mSec;
    for (const r of store.logs) {
      if (r.modality === 'run' && r.distanceKm >= 0.8 && r.avgPaceSecPerKm > 0) {
        const p = project1000mSeconds(r.distanceKm, r.avgPaceSecPerKm * r.distanceKm);
        if (p !== null && p < projected) projected = p;
      }
    }
    const payload = formatDailySummaryWhatsAppMessage({
      athleteName: store.profile.displayName,
      dateIso: todayIso,
      projected1000mSec: projected,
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
    store.profile,
    store.logs,
    store.bodyWeights,
    todayIso,
    todayNutritionTotals,
    studySummary,
    scheduleMetrics,
    coachSync.coachUrl,
  ]);

  const handleOpenStrength = (day: StrengthDayId) => {
    setSelectedStrengthDay(day);
    setTrainingSubTab('fuerza');
    setActiveTab('entreno');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenRun = (day: RunDayId) => {
    setSelectedRunDay(day);
    setTrainingSubTab('carrera');
    setActiveTab('entreno');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRecordQuizWithWhatsApp = useCallback(
    async (params: {
      record: StudyHistoryRecord;
      wrongIds: string[];
      correctIds: string[];
    }): Promise<void> => {
      await studyStore.recordQuizCompletion(params);
      if (coachSync.autoWhatsAppPrompt) {
        setWhatsappPayload(
          formatStudyWhatsAppMessage(
            store.profile.displayName,
            params.record,
            studyStore.studyState.cutoff,
            coachSync.coachUrl
          )
        );
      }
    },
    [
      studyStore,
      coachSync.autoWhatsAppPrompt,
      coachSync.coachUrl,
      store.profile.displayName,
    ]
  );

  const handleAddWeightWithWhatsApp = useCallback(
    async (weightKg: number, dateStr?: string, note?: string) => {
      await store.addBodyWeight(weightKg, dateStr, note);
      if (coachSync.autoWhatsAppPrompt) {
        setWhatsappPayload(
          formatWeightWhatsAppMessage(
            store.profile.displayName,
            weightKg,
            store.profile.targetWeightKg,
            dateStr || todayIso,
            note,
            coachSync.coachUrl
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
      {/* 3-Zone Top Bar Contract (compact 56px) */}
      <header className="sticky top-0 z-30 h-14 bg-[#090e17]/92 backdrop-blur-md border-b border-[#223047]">
        <div className="max-w-6xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-5">
          {/* Zone 1: Brand Emblem + Single-line Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('hoy')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <img
              src="/cnp-logo-badge.png"
              alt="Escudo Policía Nacional"
              width={34}
              height={34}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-sky-400/25 object-cover shrink-0 shadow-sm"
            />
            <span className="font-display text-xl font-bold tracking-tight text-white group-hover:text-sky-200 transition-colors">
              Plan CNP
            </span>
          </button>

          {/* Zone 2: Clean Single-Line 5-Tab Nav Links (Desktop) */}
          <nav
            aria-label="Navegación principal"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-sky-400 text-white font-semibold'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Notifications + Fullscreen + Install PWA + Cloud Sync */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label="Configurar notificaciones y recordatorios"
              title="Notificaciones (30 min antes y pesaje viernes)"
              className={`relative min-h-[38px] min-w-[38px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                reminders.settings.enabled
                  ? 'bg-[#111927] border-sky-400/40 text-sky-300 hover:text-white'
                  : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              {reminders.activeBanner ? (
                <BellRing className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">Avisos</span>
              {reminders.settings.enabled && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Activar pantalla completa'}
              title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              className={`min-h-[38px] min-w-[38px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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
              <span className="hidden xl:inline">
                {isFullscreen ? 'Salir' : 'Pantalla completa'}
              </span>
            </button>
            <PWAInstallButton onToast={showToast} />
            {store.user ? (
              <button
                type="button"
                onClick={() => {
                  void store.signOutUser();
                  showToast('Sesión cerrada · Modo local activo');
                }}
                aria-label="Cerrar sesión de Google"
                className="min-h-[38px] px-3 sm:px-3.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-emerald-300 hover:text-white inline-flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-emerald-400" />
                <span className="max-w-[90px] sm:max-w-[120px] truncate">
                  {store.user.displayName?.split(' ')[0] || 'Sincronizado'}
                </span>
                <LogOut className="w-3.5 h-3.5 text-slate-400" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void store.signInWithGoogle()}
                disabled={store.authLoading}
                className="min-h-[38px] px-3 sm:px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {store.authLoading ? 'Conectando...' : 'Sincronizar Google'}
                </span>
                <span className="sm:hidden">
                  {store.authLoading ? '...' : 'Google'}
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12">
        <OfflineBanner />

        {/* Live In-App Reminder Banner (30-min pre-session or Friday weigh-in) */}
        {reminders.activeBanner && (
          <div
            role="status"
            className="mb-4 rounded-2xl bg-sky-500/15 border border-sky-400/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              {reminders.activeBanner.kind === 'friday_weigh_in' ? (
                <Scale className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              ) : (
                <BellRing className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-bold text-white">{reminders.activeBanner.title}</div>
                <p className="text-xs text-slate-200 mt-0.5">{reminders.activeBanner.body}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {reminders.activeBanner.kind === 'friday_weigh_in' ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('progreso');
                    reminders.dismissBanner();
                  }}
                  className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Registrar peso ahora
                </button>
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

        {store.syncError && (
          <div
            role="alert"
            className="mb-5 rounded-xl bg-amber-500/10 border border-amber-500/40 px-4 py-3 text-xs text-amber-200"
          >
            {store.syncError}
          </div>
        )}

        {activeTab === 'hoy' && (
          <WeekOverview
            profile={store.profile}
            logs={store.logs}
            strengthPlans={store.strengthPlans}
            runPlans={store.runPlans}
            syncStatus={store.syncStatus}
            todayNutrition={todayNutritionTotals}
            studySummary={studySummary}
            onOpenStrength={handleOpenStrength}
            onOpenRun={handleOpenRun}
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

        {activeTab === 'entreno' && (
          <div className="space-y-5">
            {/* Sub-tab Switcher: Fuerza | Carrera */}
            <div
              role="tablist"
              aria-label="Modalidad de entrenamiento"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111927] border border-[#223047]"
            >
              <button
                role="tab"
                type="button"
                aria-selected={trainingSubTab === 'fuerza'}
                onClick={() => setTrainingSubTab('fuerza')}
                className={`min-h-[40px] px-4 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                  trainingSubTab === 'fuerza'
                    ? 'bg-sky-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Dumbbell className="w-4 h-4" /> Fuerza · Nou Mestalla
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={trainingSubTab === 'carrera'}
                onClick={() => setTrainingSubTab('carrera')}
                className={`min-h-[40px] px-4 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                  trainingSubTab === 'carrera'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Footprints className="w-4 h-4" /> Carrera · Turia
              </button>
            </div>

            {trainingSubTab === 'fuerza' ? (
              <StrengthWorkspace
                selectedDay={selectedStrengthDay}
                onSelectDay={setSelectedStrengthDay}
                strengthPlans={store.strengthPlans}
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
                onToast={showToast}
              />
            ) : (
              <RunningWorkspace
                selectedRunDay={selectedRunDay}
                onSelectRunDay={setSelectedRunDay}
                runPlans={store.runPlans}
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
                onToast={showToast}
              />
            )}
          </div>
        )}

        {activeTab === 'nutricion' && (
          <NutritionWorkspace
            profile={store.profile}
            nutritionState={nutritionStore.state}
            todayBurnedKcal={todayBurnedKcal}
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
            onToast={showToast}
          />
        )}

        {activeTab === 'estudio' && (
          <StudyWorkspace
            studyState={studyStore.studyState}
            allQuestions={studyStore.allQuestions}
            customQuestions={studyStore.customQuestions}
            history={studyStore.history}
            onSetCutoff={studyStore.setCutoff}
            onToggleFav={studyStore.toggleFav}
            onMarkDominated={studyStore.markWrongDominated}
            onRecordQuizCompletion={handleRecordQuizWithWhatsApp}
            onAddSingleQuestion={studyStore.addSingleQuestion}
            onAddGeneratedQuestionsBatch={studyStore.addGeneratedQuestionsBatch}
            onImportUniversalText={studyStore.importUniversalText}
            onDeleteQuestion={studyStore.deleteQuestion}
            onRestoreBaseQuestions={studyStore.restoreBaseQuestions}
            onDeleteHistoryRecord={studyStore.deleteHistoryRecord}
            onBuildFullBackupPayload={studyStore.buildFullBackupPayload}
            driveAccessToken={store.driveAccessToken}
            authLoading={store.authLoading}
            processedDriveFiles={studyStore.processedDriveFiles}
            onMarkDriveFileProcessed={studyStore.markDriveFileProcessed}
            onConnectGoogleDrive={store.signInWithGoogle}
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
            studyState={studyStore.studyState}
            studyQuestions={studyStore.allQuestions}
            studyHistory={studyStore.history}
            scheduleMetrics={scheduleMetrics}
            coachUrl={coachSync.coachUrl}
            coachLastPublishedAt={coachSync.lastPublishedAt}
            coachPublishing={coachSync.publishing}
            autoWhatsAppPrompt={coachSync.autoWhatsAppPrompt}
            onToggleAutoWhatsAppPrompt={coachSync.setAutoWhatsAppPrompt}
            onPublishCoachNow={coachSync.publishNow}
            onRegenerateCoachLink={coachSync.regenerateShareCode}
            onShareDailySummaryWhatsApp={triggerDailySummaryWhatsApp}
            syncStatus={store.syncStatus}
            onUpdateProfile={store.updateProfileGoals}
            onSetStudyCutoff={studyStore.setCutoff}
            onAddWeight={handleAddWeightWithWhatsApp}
            onDeleteWeight={store.deleteBodyWeight}
            onDeleteLog={store.deleteWorkoutLog}
            onToast={showToast}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation (Thumb Zone, 5 Tabs) */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#090e17]/95 backdrop-blur-md border-t border-[#223047] pb-safe"
      >
        <div className="grid grid-cols-5 h-15">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  window.scrollTo({ top: 0, behavior: 'instant' });
                }}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] cursor-pointer ${
                  active ? 'text-sky-400' : 'text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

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
        onToast={showToast}
      />

      {/* Non-blocking WhatsApp Group Share Prompt */}
      <WhatsAppShareToast
        payload={whatsappPayload}
        onDismiss={() => setWhatsappPayload(null)}
        onCopied={() => showToast('Mensaje copiado para pegar en WhatsApp')}
      />

      {/* Toast Feedback */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 top-16 z-50 px-4 py-2 rounded-xl bg-emerald-400 text-slate-950 text-xs font-bold shadow-xl whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const coachShareCode = getCoachShareCodeFromUrl();
  return (
    <ErrorBoundary>
      {coachShareCode ? <CoachPortalView shareCode={coachShareCode} /> : <PlanCnpApp />}
    </ErrorBoundary>
  );
}
