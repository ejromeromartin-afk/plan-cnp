import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  Check,
  Copy,
  Download,
  Dumbbell,
  ExternalLink,
  Footprints,
  Info,
  MessageCircle,
  Scale,
  Target,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import type { NutritionStateData } from '../types/nutrition';
import type {
  StudyBlockId,
  StudyHistoryRecord,
  StudyQuestion,
  StudyStateData,
} from '../types/study';
import type {
  AthleteProfile,
  BodyWeightEntry,
  WorkoutLog,
} from '../types/training';
import {
  computeRunningProgressSummary,
  computeWeightProgressSummary,
} from '../utils/progressMetrics';
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import {
  computeAllStudyTestsSummary,
  computeGeneralSimulacroStats,
  INTERNAL_COMPAT_CUTOFF,
} from '../utils/studyStats';
import {
  formatClock,
  formatPace,
  formatShortDateES,
  getTodayISO,
  parseDurationToSeconds,
} from '../utils/trainingMath';

interface ProgressWorkspaceProps {
  profile: AthleteProfile;
  logs: WorkoutLog[];
  bodyWeights: BodyWeightEntry[];
  todayNutrition: {
    eatenKcal: number;
    kcalTarget: number;
    eatenProt: number;
    protTarget: number;
    completedCount: number;
    totalSlots: number;
  };
  nutritionState: NutritionStateData;
  nutritionDisabled?: boolean;
  studyState: StudyStateData;
  studyQuestions: StudyQuestion[];
  studyHistory: StudyHistoryRecord[];
  scheduleMetrics: ScheduleAdherenceMetrics;
  coachUrl: string;
  coachLastPublishedAt: string | null;
  coachPublishing: boolean;
  onShareDailySummaryWhatsApp: () => void;
  onShareWeeklySummaryWhatsApp: () => void;
  onShareMonthlySummaryWhatsApp: () => void;
  syncStatus: 'local' | 'syncing' | 'synced' | 'error';
  onUpdateProfile: (partial: Partial<Omit<AthleteProfile, 'userId' | 'updatedAt'>>) => Promise<void>;
  onRefreshCoachSnapshot?: () => void;
  onAddWeight: (weightKg: number, dateStr?: string, note?: string) => Promise<void>;
  onDeleteWeight: (id: string) => Promise<void>;
  onClearQuestionBank: () => Promise<{ deletedCount: number }>;
  weighInTriggerNonce?: number;
  onToast: (msg: string) => void;
}

function ProgressRing({
  label,
  pct,
  sublabel,
  color,
}: {
  label: string;
  pct: number | null;
  sublabel: string;
  color: string;
}) {
  const safePct = pct === null ? 0 : Math.max(0, Math.min(100, Math.round(pct)));
  const r = 26;
  const circ = 2 * Math.PI * r;
  const dash = circ - (safePct / 100) * circ;
  return (
    <div className="flex flex-col items-center gap-1.5 py-2">
      <div className="relative w-16 h-16 flex items-center justify-center">
        <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90" aria-hidden="true">
          <circle cx="32" cy="32" r={r} fill="none" stroke="#1e293b" strokeWidth="5.5" />
          <circle
            cx="32"
            cy="32"
            r={r}
            fill="none"
            stroke={pct === null ? '#334155' : color}
            strokeWidth="5.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dash}
          />
        </svg>
        <span className="absolute font-mono-num text-sm font-bold text-white">
          {pct === null ? '—' : `${safePct}%`}
        </span>
      </div>
      <div className="text-center leading-tight">
        <div className="text-xs font-semibold text-slate-200">{label}</div>
        <div className="text-[11px] font-mono-num text-slate-400">{sublabel}</div>
      </div>
    </div>
  );
}

export const ProgressWorkspace: React.FC<ProgressWorkspaceProps> = ({
  profile,
  logs,
  bodyWeights,
  todayNutrition,
  nutritionDisabled = false,
  studyState,
  studyQuestions,
  studyHistory,
  scheduleMetrics,
  coachUrl,
  coachLastPublishedAt,
  coachPublishing,
  onShareDailySummaryWhatsApp,
  onShareWeeklySummaryWhatsApp,
  onShareMonthlySummaryWhatsApp,
  syncStatus,
  onUpdateProfile,
  onRefreshCoachSnapshot,
  onAddWeight,
  onDeleteWeight,
  onClearQuestionBank,
  weighInTriggerNonce = 0,
  onToast,
}) => {
  const [clearBankStep, setClearBankStep] = useState<0 | 1 | 2>(0);
  const [clearingBank, setClearingBank] = useState(false);
  const [studyChartMode, setStudyChartMode] = useState<'simulacros' | 'todos'>('todos');

  const [weightDate, setWeightDate] = useState(getTodayISO());
  const [weightInput, setWeightInput] = useState('');
  const [weightError, setWeightError] = useState<string | null>(null);
  const [weighInHighlighted, setWeighInHighlighted] = useState(false);
  const weighInCardRef = useRef<HTMLElement | null>(null);
  const weighInInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!weighInTriggerNonce) return;
    setWeightDate(getTodayISO());
    setWeighInHighlighted(true);
    const scrollTimer = window.setTimeout(() => {
      weighInCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      weighInInputRef.current?.focus();
    }, 90);
    const clearTimer = window.setTimeout(() => setWeighInHighlighted(false), 4500);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [weighInTriggerNonce]);

  useEffect(() => {
    onRefreshCoachSnapshot?.();
  }, [onRefreshCoachSnapshot]);

  // Editable goals drawer state
  const [editingGoals, setEditingGoals] = useState(false);
  const [g1000m, setG1000m] = useState(formatClock(profile.target1000mSec));
  const [gPullupsTarget, setGPullupsTarget] = useState(String(profile.targetPullups));
  const [gPullupsMax, setGPullupsMax] = useState(String(profile.currentPullupsMax));
  const [gWeightTarget, setGWeightTarget] = useState(String(profile.targetWeightKg));
  const [gKcalTarget, setGKcalTarget] = useState(String(profile.targetKcal));
  const [gProtTarget, setGProtTarget] = useState(String(profile.targetProteinG));
  const [savingGoals, setSavingGoals] = useState(false);

  useEffect(() => {
    setG1000m(formatClock(profile.target1000mSec));
    setGPullupsTarget(String(profile.targetPullups));
    setGPullupsMax(String(profile.currentPullupsMax));
    setGWeightTarget(String(profile.targetWeightKg));
    setGKcalTarget(String(profile.targetKcal));
    setGProtTarget(String(profile.targetProteinG));
  }, [profile]);

  const todayIso = getTodayISO();

  const runningSummary = useMemo(
    () => computeRunningProgressSummary(logs, todayIso),
    [logs, todayIso]
  );

  const weightSummary = useMemo(
    () => computeWeightProgressSummary(bodyWeights, profile),
    [bodyWeights, profile]
  );

  const pullupPct = Math.max(
    0,
    Math.min(100, Math.round((profile.currentPullupsMax / Math.max(1, profile.targetPullups)) * 100))
  );

  const runGapSec =
    runningSummary.projected1000mSec !== null
      ? runningSummary.projected1000mSec - profile.target1000mSec
      : null;

  // Visual progress bar for 1.000 m: 5:00 (300s) -> target (e.g. 3:20 = 200s)
  const runBarPct = useMemo(() => {
    if (runningSummary.projected1000mSec === null) return 0;
    const baseline = Math.max(profile.target1000mSec + 120, 320);
    const span = Math.max(30, baseline - profile.target1000mSec);
    const achieved = baseline - runningSummary.projected1000mSec;
    return Math.max(6, Math.min(100, Math.round((achieved / span) * 100)));
  }, [runningSummary.projected1000mSec, profile.target1000mSec]);

  const studyStats = useMemo(() => {
    const simStats = computeGeneralSimulacroStats(studyHistory, INTERNAL_COMPAT_CUTOFF);
    const allStats = computeAllStudyTestsSummary(studyHistory);
    const wrongCount = studyQuestions.filter((q) => Boolean(studyState.wrongMap[q.id])).length;

    const blockAgg: Record<StudyBlockId, { c: number; w: number; t: number }> = {
      A: { c: 0, w: 0, t: 0 },
      B: { c: 0, w: 0, t: 0 },
      C: { c: 0, w: 0, t: 0 },
    };
    studyHistory.forEach((h) => {
      (['A', 'B', 'C'] as StudyBlockId[]).forEach((b) => {
        const bs = h.blockStats?.[b];
        if (bs) {
          blockAgg[b].c += bs.c;
          blockAgg[b].w += bs.w;
          blockAgg[b].t += bs.t;
        }
      });
    });

    const topicAcc: Record<number, { seen: number; ok: number }> = {};
    studyQuestions.forEach((q) => {
      if (q.tema === null) return;
      const st = studyState.qStats[q.id];
      if (!st || st.seen <= 0) return;
      if (!topicAcc[q.tema]) topicAcc[q.tema] = { seen: 0, ok: 0 };
      topicAcc[q.tema].seen += st.seen;
      topicAcc[q.tema].ok += st.ok;
    });

    const weakestTopics = Object.entries(topicAcc)
      .map(([numStr, st]) => {
        const num = Number(numStr);
        const t = TEMARIO.find((item) => item.num === num);
        return {
          num,
          titulo: t?.titulo || `Tema ${num}`,
          pct: Math.round((st.ok / st.seen) * 100),
          seen: st.seen,
        };
      })
      .sort((a, b) => a.pct - b.pct)
      .slice(0, 4);

    return {
      generalSimulacros: simStats.generalSimulacros,
      simCount: simStats.generalCount,
      topicTestsCount: simStats.topicTestsCount,
      totalTestsCount: allStats.testsCount,
      avg: allStats.avgScore,
      best: allStats.bestScore,
      simAvg: simStats.avgScore,
      wrongCount,
      totalQuestions: studyQuestions.length,
      blockAgg,
      weakestTopics,
    };
  }, [studyHistory, studyQuestions, studyState.qStats, studyState.wrongMap]);

  const sortedWeightsDesc = useMemo(
    () => [...bodyWeights].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
    [bodyWeights]
  );
  const weightChartPoints = useMemo(
    () => [...sortedWeightsDesc].reverse().slice(-14),
    [sortedWeightsDesc]
  );
  const studyChartPoints = useMemo(() => {
    const src =
      studyChartMode === 'simulacros' ? studyStats.generalSimulacros : studyHistory;
    return [...src]
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
      .slice(-12);
  }, [studyChartMode, studyStats.generalSimulacros, studyHistory]);

  const handleConfirmClearBank = async () => {
    setClearingBank(true);
    try {
      const res = await onClearQuestionBank();
      setClearBankStep(0);
      onToast(
        res.deletedCount > 0
          ? `Banco de preguntas vaciado (${res.deletedCount} eliminadas). Ahora está a 0.`
          : 'Banco de preguntas restablecido a 0.'
      );
    } finally {
      setClearingBank(false);
    }
  };

  const handleSaveAllGoals = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const parsed1000 = parseDurationToSeconds(g1000m);
    const target1000mSec =
      parsed1000 !== null && parsed1000 >= 120 && parsed1000 <= 600
        ? parsed1000
        : profile.target1000mSec;
    const targetPullups = Math.max(
      1,
      Math.min(60, parseInt(gPullupsTarget, 10) || profile.targetPullups)
    );
    const currentPullupsMax = Math.max(0, Math.min(60, parseInt(gPullupsMax, 10) || 0));
    const targetWeightKg = Math.max(
      40,
      Math.min(180, parseFloat(gWeightTarget) || profile.targetWeightKg)
    );
    const targetKcal = Math.max(1200, Math.min(5000, parseInt(gKcalTarget, 10) || profile.targetKcal));
    const targetProteinG = Math.max(
      60,
      Math.min(350, parseInt(gProtTarget, 10) || profile.targetProteinG)
    );

    setSavingGoals(true);
    try {
      await onUpdateProfile({
        target1000mSec,
        targetPullups,
        currentPullupsMax,
        targetWeightKg,
        targetKcal,
        targetProteinG,
      });
      setEditingGoals(false);
      onToast('Objetivos Plan CNP actualizados');
    } finally {
      setSavingGoals(false);
    }
  };

  const handleAddWeightSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setWeightError(null);
    const val = parseFloat(weightInput);
    if (!Number.isFinite(val) || val < 40 || val > 180) {
      setWeightError('Introduce un peso válido entre 40 y 180 kg.');
      return;
    }
    await onAddWeight(val, weightDate, 'Pesaje en ayunas');
    setWeightInput('');
    onToast(`Peso registrado: ${val.toFixed(1)} kg`);
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      bodyWeights,
      workoutLogs: logs,
      studySummary: {
        cutoff: studyState.cutoff,
        totalQuestions: studyQuestions.length,
        history: studyHistory,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plan_cnp_backup_${todayIso}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('Copia JSON descargada');
  };

  const confidenceCopy =
    runningSummary.confidence === 'direct'
      ? 'Test 1.000 m medido'
      : runningSummary.confidence === 'high_effort'
        ? 'Proyección desde serie / ritmo exigente'
        : runningSummary.confidence === 'easy_run_conservative'
          ? 'Estimación conservadora (solo rodajes suaves)'
          : 'Registra una carrera para calcular tu marca';

  return (
    <div className="space-y-6" data-testid="progress-workspace">
      {/* Clean Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Progreso · Plan CNP
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Estado actual frente a tus metas físicas, peso, estudio y cumplimiento semanal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setEditingGoals((v) => !v)}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              editingGoals
                ? 'bg-sky-400 border-sky-400 text-slate-950'
                : 'bg-[#111927] border-[#223047] hover:border-sky-400/60 text-slate-200 hover:text-white'
            }`}
          >
            <Target className="w-3.5 h-3.5" aria-hidden="true" />
            {editingGoals ? 'Cerrar objetivos' : 'Editar objetivos'}
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#111927] border border-[#223047] hover:border-slate-500 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            Backup
          </button>
        </div>
      </div>

      {/* Collapsible Editable Goals Form */}
      {editingGoals && (
        <form
          onSubmit={(e) => void handleSaveAllGoals(e)}
          className="rounded-2xl bg-[#111927] border border-sky-400/45 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">Tus objetivos Plan CNP</h2>
            <span className="text-xs text-slate-400">Se actualizan al instante en toda la app</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <div>
              <label htmlFor="goal-1000m" className="text-[11px] font-semibold text-slate-300 block mb-1">
                Meta 1.000 m (MM:SS)
              </label>
              <input
                id="goal-1000m"
                type="text"
                value={g1000m}
                onChange={(e) => setG1000m(e.target.value)}
                placeholder="3:20"
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>
            <div>
              <label htmlFor="goal-pullups-max" className="text-[11px] font-semibold text-slate-300 block mb-1">
                Dominadas actuales (máx)
              </label>
              <input
                id="goal-pullups-max"
                type="number"
                min="0"
                max="60"
                value={gPullupsMax}
                onChange={(e) => setGPullupsMax(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label htmlFor="goal-pullups-target" className="text-[11px] font-semibold text-slate-300 block mb-1">
                Meta dominadas
              </label>
              <input
                id="goal-pullups-target"
                type="number"
                min="1"
                max="60"
                value={gPullupsTarget}
                onChange={(e) => setGPullupsTarget(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label htmlFor="goal-weight" className="text-[11px] font-semibold text-slate-300 block mb-1">
                Peso objetivo (kg)
              </label>
              <input
                id="goal-weight"
                type="number"
                step="0.5"
                min="40"
                max="180"
                value={gWeightTarget}
                onChange={(e) => setGWeightTarget(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
              />
            </div>
            {!nutritionDisabled && (
              <>
                <div>
                  <label htmlFor="goal-kcal" className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Objetivo diario (kcal)
                  </label>
                  <input
                    id="goal-kcal"
                    type="number"
                    step="50"
                    min="1200"
                    max="5000"
                    value={gKcalTarget}
                    onChange={(e) => setGKcalTarget(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label htmlFor="goal-prot" className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Proteína diaria (g)
                  </label>
                  <input
                    id="goal-prot"
                    type="number"
                    step="5"
                    min="60"
                    max="350"
                    value={gProtTarget}
                    onChange={(e) => setGProtTarget(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-amber-400"
                  />
                </div>
              </>
            )}
            <div className="flex items-end">
              <button
                type="submit"
                disabled={savingGoals}
                className="w-full min-h-[40px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                {savingGoals ? 'Guardando...' : 'Guardar metas'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* 4-Pillar Executive Summary Strip (Single-Elevation, Clean Visual Progress Bars) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Pillar 1: 1.000 m */}
        <section
          data-testid="progress-1000m-card"
          className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400">
              <Footprints className="w-4 h-4" aria-hidden="true" />
              1.000 m
            </span>
            <span
              className={`font-mono-num text-xs font-bold ${
                runGapSec === null
                  ? 'text-slate-400'
                  : runGapSec <= 0
                    ? 'text-emerald-300'
                    : 'text-amber-300'
              }`}
            >
              {runGapSec === null
                ? `Meta ${formatClock(profile.target1000mSec)}`
                : runGapSec <= 0
                  ? 'En meta'
                  : `+${runGapSec}s`}
            </span>
          </div>

          <div>
            <div className="font-mono-num text-3xl font-bold text-white tracking-tight">
              {runningSummary.projected1000mSec !== null
                ? formatClock(runningSummary.projected1000mSec)
                : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Objetivo &lt; {formatClock(profile.target1000mSec)} · {confidenceCopy}
            </div>
          </div>

          <div className="space-y-2">
            <div className="h-2 rounded-full bg-[#1e293b] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  runGapSec !== null && runGapSec <= 0 ? 'bg-emerald-400' : 'bg-sky-400'
                }`}
                style={{ width: `${runBarPct}%` }}
              />
            </div>
            {runningSummary.sourceRun ? (
              <p className="text-[11px] text-slate-400 leading-snug">
                Calculado con{' '}
                <strong className="text-slate-200">{runningSummary.sourceRun.title}</strong> (
                {runningSummary.sourceRun.distanceKm} km a{' '}
                {formatPace(runningSummary.sourceRun.avgPaceSecPerKm)} ·{' '}
                {formatShortDateES(runningSummary.sourceRun.date).slice(0, 5)}).
              </p>
            ) : (
              <p className="text-[11px] text-slate-400">
                Registra un test de 1.000 m o series rápidas para ver tu marca real.
              </p>
            )}
          </div>
        </section>

        {/* Pillar 2: Dominadas */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-400">
              <Dumbbell className="w-4 h-4" aria-hidden="true" />
              Dominadas
            </span>
            <span className="font-mono-num text-xs font-bold text-sky-300">{pullupPct}%</span>
          </div>

          <div>
            <div className="font-mono-num text-3xl font-bold text-white tracking-tight">
              {profile.currentPullupsMax}
              <span className="text-lg font-normal text-slate-400"> / {profile.targetPullups}</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {Math.max(0, profile.targetPullups - profile.currentPullupsMax) === 0
                ? 'Objetivo de dominadas conseguido'
                : `Faltan ${profile.targetPullups - profile.currentPullupsMax} para la meta`}
            </div>
          </div>

          <div className="space-y-2">
            <div className="h-2 rounded-full bg-[#1e293b] overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-400 transition-all"
                style={{ width: `${pullupPct}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400 font-mono-num">
              {runningSummary.strengthCount} sesiones fuerza · {runningSummary.totalKm} km corridos
            </p>
          </div>
        </section>

        {/* Pillar 3: Peso Corporal (cleanly omits Nutrition macros when disabled) */}
        <section
          data-testid="progress-weight-nutrition-card"
          className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Scale className="w-4 h-4" aria-hidden="true" />
              Peso corporal
            </span>
            <span className="font-mono-num text-xs font-bold text-emerald-300">
              {weightSummary.progressPct}%
            </span>
          </div>

          <div>
            <div className="font-mono-num text-3xl font-bold text-white tracking-tight">
              {weightSummary.latestWeight.toFixed(1)}
              <span className="text-lg font-normal text-slate-400"> kg</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Meta {weightSummary.targetWeight.toFixed(1)} kg ·{' '}
              {weightSummary.remainingKg > 0
                ? `faltan ${weightSummary.remainingKg.toFixed(1)} kg`
                : 'meta alcanzada'}
            </div>
          </div>

          <div className="space-y-2">
            <div className="h-2 rounded-full bg-[#1e293b] overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-400 transition-all"
                style={{ width: `${weightSummary.progressPct}%` }}
              />
            </div>
            {nutritionDisabled ? (
              <p className="text-[11px] text-slate-400 font-mono-num">
                {weightSummary.weightLost > 0
                  ? `−${weightSummary.weightLost.toFixed(1)} kg desde inicio`
                  : `${bodyWeights.length} pesaje${bodyWeights.length === 1 ? '' : 's'} registrados`}
              </p>
            ) : (
              <p className="text-[11px] text-slate-400 font-mono-num">
                Hoy: {todayNutrition.eatenKcal}/{todayNutrition.kcalTarget} kcal ·{' '}
                {todayNutrition.eatenProt}g prot
              </p>
            )}
          </div>
        </section>

        {/* Pillar 4: Estudio Edupol */}
        <section
          data-testid="progress-study-kpi-card"
          className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-300">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
              Estudio · Edupol
            </span>
            <span className="font-mono-num text-xs text-slate-400">
              {studyStats.totalTestsCount} {studyStats.totalTestsCount === 1 ? 'test' : 'tests'}
            </span>
          </div>

          <div>
            <div className="font-mono-num text-3xl font-bold text-white tracking-tight">
              {studyStats.totalTestsCount > 0 ? studyStats.avg.toFixed(2) : '—'}
              <span className="text-lg font-normal text-slate-400"> / 10</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {studyStats.totalTestsCount > 0
                ? `Mejor: ${studyStats.best.toFixed(2)} · ${studyStats.simCount} sim. 100p`
                : 'Completa tu primer test para ver tu media'}
            </div>
          </div>

          <div className="space-y-2">
            <div className="h-2 rounded-full bg-[#1e293b] overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-400 transition-all"
                style={{
                  width: `${
                    studyStats.totalTestsCount > 0
                      ? Math.min(100, Math.round((studyStats.avg / 10) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="text-[11px] text-slate-400 font-mono-num">
              {studyStats.totalQuestions} preg. ·{' '}
              <span className="text-rose-300">{studyStats.wrongCount} fallos activos</span>
            </p>
          </div>
        </section>
      </div>

      {/* Main Visual Charts Grid — Row 1: Carrera 1.000m + Peso Corporal */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Carrera & 1.000m Visual Chart + Weekly Load */}
        <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                <Footprints className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                Evolución del 1.000 m y Carga Física
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cada punto es una carrera válida. Arriba = más rápido · Línea verde = tu meta ({formatClock(profile.target1000mSec)}).
              </p>
            </div>
            {runningSummary.recentCount > 0 && (
              <div className="flex items-center gap-3 text-xs font-mono-num text-slate-300">
                <span>RPE {runningSummary.avgRpeRecent}</span>
                <span className="text-emerald-300">
                  Hombro {runningSummary.shoulderOk}/{runningSummary.recentCount}
                </span>
                <span className="text-emerald-300">
                  Lumbar {runningSummary.lumbarOk}/{runningSummary.recentCount}
                </span>
              </div>
            )}
          </div>

          {runningSummary.confidence === 'easy_run_conservative' && (
            <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3.5 py-2.5 text-xs text-sky-100 flex items-start gap-2">
              <Info className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Tus carreras registradas son rodajes aeróbicos suaves, así que la estimación ({formatClock(runningSummary.projected1000mSec || 0)}) es conservadora. Cuando subas un <strong>test de 1.000 m</strong> o <strong>series en pista</strong>, el gráfico priorizará esa marca real.
              </span>
            </div>
          )}

          {/* 1.000m SVG Chart */}
          {runningSummary.runTrend.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#223047] py-10 px-4 text-center text-xs text-slate-400">
              Aún no hay carreras de al menos 800 m registradas. Registra una carrera en Entreno para ver tu curva al 1.000 m.
            </div>
          ) : (
            (() => {
              const pts = runningSummary.runTrend;
              const targetSec = profile.target1000mSec;
              let minSec = Math.min(targetSec - 10, ...pts.map((p) => p.projected1000mSec - 10));
              let maxSec = Math.max(targetSec + 25, ...pts.map((p) => p.projected1000mSec + 10));
              minSec = Math.max(150, minSec);
              const span = Math.max(25, maxSec - minSec);
              const left = 44;
              const right = 500;
              const top = 18;
              const bottom = 140;
              const toY = (sec: number) => top + ((sec - minSec) / span) * (bottom - top);
              const targetY = toY(targetSec);
              const coords = pts.map((p, i) => {
                const x =
                  pts.length === 1
                    ? (left + right) / 2
                    : left + (i / (pts.length - 1)) * (right - left);
                return {
                  x,
                  y: toY(p.projected1000mSec),
                  sec: p.projected1000mSec,
                  date: p.date,
                  tier: p.tier,
                  title: p.title,
                  pace: p.avgPaceSecPerKm,
                  km: p.distanceKm,
                };
              });
              const labelStep = coords.length <= 6 ? 1 : Math.ceil(coords.length / 6);
              return (
                <div>
                  <svg
                    viewBox="0 0 520 166"
                    className="w-full h-44 block"
                    aria-label="Gráfica de evolución de proyección al 1.000 metros"
                  >
                    <line x1={left} y1={top} x2={right} y2={top} stroke="#1e293b" strokeWidth="1" />
                    <line
                      x1={left}
                      y1={(top + bottom) / 2}
                      x2={right}
                      y2={(top + bottom) / 2}
                      stroke="#1e293b"
                      strokeWidth="1"
                    />
                    <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#1e293b" strokeWidth="1" />
                    <line
                      x1={left}
                      y1={targetY}
                      x2={right}
                      y2={targetY}
                      stroke="#10b981"
                      strokeDasharray="5,4"
                      strokeWidth="1.5"
                    />
                    <text x="4" y={targetY + 3} fill="#34d399" fontSize="10" fontWeight="700">
                      {formatClock(targetSec)}
                    </text>
                    <text x="4" y={bottom + 3} fill="#64748b" fontSize="9.5">
                      {formatClock(Math.round(maxSec))}
                    </text>

                    {coords.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                      />
                    )}

                    {coords.map((c, idx) => {
                      const showLabel =
                        idx === 0 || idx === coords.length - 1 || idx % labelStep === 0;
                      const dotColor =
                        c.tier === 'direct_1000m' || c.sec <= targetSec
                          ? '#34d399'
                          : c.tier === 'high_effort'
                            ? '#38bdf8'
                            : '#94a3b8';
                      return (
                        <g key={`${c.date}_${idx}`}>
                          <title>
                            {`${c.title} (${formatShortDateES(c.date)}): ${c.km} km a ${formatPace(
                              c.pace
                            )} → Proy. 1.000 m ${formatClock(c.sec)}`}
                          </title>
                          <circle
                            cx={c.x}
                            cy={c.y}
                            r={idx === coords.length - 1 ? 5.5 : 4.2}
                            fill={dotColor}
                            stroke="#111927"
                            strokeWidth="2"
                          />
                          {showLabel && (
                            <>
                              <text
                                x={c.x}
                                y={Math.max(12, c.y - 9)}
                                textAnchor="middle"
                                fill="#e2e8f0"
                                fontSize="9.5"
                                fontWeight="700"
                              >
                                {formatClock(c.sec)}
                              </text>
                              <text
                                x={c.x}
                                y="158"
                                textAnchor="middle"
                                fill="#94a3b8"
                                fontSize="9.5"
                              >
                                {`${c.date.slice(8, 10)}/${c.date.slice(5, 7)}`}
                              </text>
                            </>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" /> Test 1.000 m / En meta
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-sky-400" /> Series / Exigente
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-slate-400" /> Rodaje suave
                      </span>
                    </div>
                    {runningSummary.latestRun && (
                      <span className="font-mono-num">
                        Última: {runningSummary.latestRun.distanceKm} km ·{' '}
                        {formatPace(runningSummary.latestRun.avgPaceSecPerKm)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()
          )}

          {/* 6-Week Training Load Bar Strip */}
          <div className="pt-4 border-t border-[#1e293b] space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                Volumen últimas 6 semanas
              </span>
              <span className="text-[11px] text-slate-400">Verde = km · Azul = sesiones fuerza</span>
            </div>
            {(() => {
              const maxKm = Math.max(10, ...runningSummary.weeklyLoad.map((w) => w.runKm));
              return (
                <div className="grid grid-cols-6 gap-2.5 items-end h-24">
                  {runningSummary.weeklyLoad.map((w) => {
                    const kmH = Math.round((w.runKm / maxKm) * 100);
                    const strH = Math.min(100, w.strengthCount * 33);
                    return (
                      <div
                        key={w.key}
                        title={`Sem ${w.label}: ${w.runKm} km · ${w.strengthCount} fuerza · ${w.totalMin} min`}
                        className="flex flex-col items-center gap-1 h-full justify-end"
                      >
                        <span className="font-mono-num text-[10px] text-slate-300">
                          {w.runKm > 0 ? `${w.runKm}k` : w.strengthCount > 0 ? `${w.strengthCount}F` : '—'}
                        </span>
                        <div className="w-full flex items-end justify-center gap-1 h-14">
                          <div className="w-3 h-full rounded-sm bg-[#1e293b] flex items-end overflow-hidden">
                            <div
                              className="w-full bg-emerald-400 rounded-sm"
                              style={{ height: `${kmH}%` }}
                            />
                          </div>
                          <div className="w-3 h-full rounded-sm bg-[#1e293b] flex items-end overflow-hidden">
                            <div
                              className="w-full bg-sky-400 rounded-sm"
                              style={{ height: `${strH}%` }}
                            />
                          </div>
                        </div>
                        <span className="font-mono-num text-[10px] text-slate-400">{w.label}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </section>

        {/* Weight Evolution + Quick Weigh-in Form */}
        <section
          id="weigh-in-card"
          ref={weighInCardRef}
          className={`lg:col-span-5 rounded-2xl bg-[#111927] border p-5 sm:p-6 space-y-4 transition-all ${
            weighInHighlighted
              ? 'border-amber-400 ring-2 ring-amber-400/50'
              : 'border-[#223047]'
          }`}
        >
          {weighInHighlighted && (
            <div
              role="status"
              className="rounded-xl bg-amber-400/15 border border-amber-400/50 px-3 py-2 text-xs font-semibold text-amber-200 flex items-center gap-2"
            >
              <Scale className="w-4 h-4 text-amber-300 shrink-0" />
              Pesaje del viernes listo: introduce tu peso en ayunas y pulsa guardar.
            </div>
          )}

          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-white">Peso en ayunas</h2>
              <p className="text-xs text-slate-400">
                Meta {profile.targetWeightKg.toFixed(1)} kg
              </p>
            </div>
            <div className="text-right font-mono-num">
              <div className="text-lg font-bold text-amber-300">
                {weightSummary.latestWeight.toFixed(1)} kg
              </div>
              {weightSummary.weeklyKgRate !== null && (
                <div className="text-[11px] text-slate-400">
                  {weightSummary.weeklyKgRate > 0 ? '+' : ''}
                  {weightSummary.weeklyKgRate} kg/sem
                  {weightSummary.etaWeeks ? ` · ~${weightSummary.etaWeeks} sem` : ''}
                </div>
              )}
            </div>
          </div>

          {weightChartPoints.length > 0 ? (
            (() => {
              const firstPt = weightChartPoints[0];
              let minV = profile.targetWeightKg;
              let maxV = Math.max(firstPt.weightKg + 1, weightSummary.latestWeight + 1);
              weightChartPoints.forEach((pt) => {
                if (pt.weightKg - 1 < minV) minV = pt.weightKg - 1;
                if (pt.weightKg + 1 > maxV) maxV = pt.weightKg + 1;
              });
              const span = Math.max(2, maxV - minV);
              const left = 40;
              const right = 330;
              const top = 16;
              const bottom = 112;
              const goalY = bottom - ((profile.targetWeightKg - minV) / span) * (bottom - top);
              const coords = weightChartPoints.map((pt, i) => {
                const x =
                  weightChartPoints.length === 1
                    ? (left + right) / 2
                    : left + (i / (weightChartPoints.length - 1)) * (right - left);
                const y = bottom - ((pt.weightKg - minV) / span) * (bottom - top);
                return { x, y, date: pt.date, weight: pt.weightKg };
              });
              const areaPath =
                coords.length > 1
                  ? `M ${coords[0].x.toFixed(1)} ${bottom} ${coords
                      .map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
                      .join(' ')} L ${coords[coords.length - 1].x.toFixed(1)} ${bottom} Z`
                  : '';
              const labelStep = coords.length <= 5 ? 1 : Math.ceil(coords.length / 5);

              return (
                <svg viewBox="0 0 348 134" className="w-full h-36 block" aria-label="Gráfica evolución de peso">
                  <defs>
                    <linearGradient id="cnp-weight-fill-v2" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  <line
                    x1={left}
                    y1={goalY}
                    x2={right}
                    y2={goalY}
                    stroke="#10b981"
                    strokeDasharray="4,3"
                    strokeWidth="1.3"
                  />
                  <text x="2" y={goalY + 3} fill="#34d399" fontSize="9" fontWeight="700">
                    {profile.targetWeightKg.toFixed(0)}kg
                  </text>
                  <text x="2" y={top + 4} fill="#64748b" fontSize="9">
                    {maxV.toFixed(0)}kg
                  </text>
                  {areaPath && <path d={areaPath} fill="url(#cnp-weight-fill-v2)" />}
                  {coords.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                    />
                  )}
                  {coords.map((c, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === coords.length - 1;
                    const showMeta = isFirst || isLast || idx % labelStep === 0;
                    return (
                      <g key={`${c.date}_${idx}`}>
                        <circle
                          cx={c.x}
                          cy={c.y}
                          r={isLast ? 4.8 : 3.5}
                          fill={isLast ? '#ffffff' : '#fbbf24'}
                          stroke={isLast ? '#fbbf24' : '#111927'}
                          strokeWidth="1.8"
                        />
                        {showMeta && (
                          <>
                            <text
                              x={c.x}
                              y={Math.max(11, c.y - 8)}
                              textAnchor="middle"
                              fill={isLast ? '#ffffff' : '#cbd5e1'}
                              fontSize="9"
                              fontWeight={isLast ? '700' : '600'}
                            >
                              {c.weight.toFixed(1)}
                            </text>
                            <text x={c.x} y="128" textAnchor="middle" fill="#94a3b8" fontSize="8.5">
                              {`${c.date.slice(8, 10)}/${c.date.slice(5, 7)}`}
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })}
                </svg>
              );
            })()
          ) : (
            <div className="rounded-xl border border-dashed border-[#223047] py-6 text-center text-xs text-slate-400">
              Añade tu primer pesaje abajo para ver la curva hacia {profile.targetWeightKg} kg.
            </div>
          )}

          {/* Inline Weigh-In Form */}
          <form onSubmit={handleAddWeightSubmit} className="space-y-2.5 pt-2 border-t border-[#1e293b]" noValidate>
            <div className="grid grid-cols-2 gap-2">
              <input
                id="bw-date"
                aria-label="Fecha del pesaje"
                type="date"
                value={weightDate}
                onChange={(e) => setWeightDate(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-mono-num text-white outline-none focus:border-emerald-400"
              />
              <input
                ref={weighInInputRef}
                id="bw-kg"
                aria-label="Peso en kilogramos"
                type="number"
                step="0.1"
                placeholder="Ej. 88.4 kg"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-mono-num text-white outline-none focus:border-emerald-400"
              />
            </div>
            {weightError && (
              <p role="alert" className="text-xs text-rose-300">
                {weightError}
              </p>
            )}
            <button
              type="submit"
              className="w-full min-h-[40px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer transition-colors"
            >
              Registrar pesaje
            </button>
          </form>

          {sortedWeightsDesc.length > 0 && (
            <div className="divide-y divide-[#1e293b] pt-1">
              {sortedWeightsDesc.slice(0, 4).map((bw) => (
                <div key={bw.id} className="flex items-center justify-between text-xs py-1.5">
                  <span className="font-mono-num text-slate-300">
                    {formatShortDateES(bw.date)} ·{' '}
                    <strong className="text-white">{bw.weightKg.toFixed(1)} kg</strong>
                  </span>
                  {bodyWeights.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void onDeleteWeight(bw.id)}
                      aria-label={`Eliminar pesaje del ${bw.date}`}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Main Visual Charts Grid — Row 2: Estudio + Cumplimiento de Horarios */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Study Visual Evolution */}
        <section className="lg:col-span-6 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-300" aria-hidden="true" />
                Notas de Estudio
              </h2>
              <p className="text-xs text-slate-400">
                Escala oficial 0–10 · Media {studyStats.totalTestsCount > 0 ? studyStats.avg.toFixed(2) : '—'}
              </p>
            </div>
            <div className="inline-flex rounded-lg bg-[#090e17] border border-[#223047] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setStudyChartMode('todos')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  studyChartMode === 'todos'
                    ? 'bg-sky-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Todos ({studyStats.totalTestsCount})
              </button>
              <button
                type="button"
                onClick={() => setStudyChartMode('simulacros')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  studyChartMode === 'simulacros'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Simulacros 100p ({studyStats.simCount})
              </button>
            </div>
          </div>

          {studyChartPoints.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#223047] py-8 px-4 text-center text-xs text-slate-400">
              {studyChartMode === 'simulacros'
                ? 'Completa un simulacro general de 100 preguntas para ver su curva aquí.'
                : 'Realiza tu primer test en la pestaña Estudio para visualizar tu evolución.'}
            </div>
          ) : (
            (() => {
              const left = 28;
              const right = 420;
              const top = 16;
              const bottom = 112;
              const midY = (top + bottom) / 2;
              const coords = studyChartPoints.map((h, i) => {
                const x =
                  studyChartPoints.length === 1
                    ? (left + right) / 2
                    : left + (i / (studyChartPoints.length - 1)) * (right - left);
                const y = bottom - (Math.max(0, Math.min(10, h.score)) / 10) * (bottom - top);
                return { x, y, score: h.score, date: h.date, label: h.label };
              });
              return (
                <svg viewBox="0 0 440 136" className="w-full h-36 block" aria-label="Gráfica evolución de notas de estudio">
                  <line x1={left} y1={top} x2={right} y2={top} stroke="#1e293b" strokeWidth="1" />
                  <line
                    x1={left}
                    y1={midY}
                    x2={right}
                    y2={midY}
                    stroke="#334155"
                    strokeDasharray="3,3"
                    strokeWidth="1"
                  />
                  <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#1e293b" strokeWidth="1" />
                  <text x="4" y={top + 4} fill="#64748b" fontSize="9.5">10</text>
                  <text x="8" y={midY + 3} fill="#64748b" fontSize="9.5">5</text>
                  <text x="8" y={bottom + 3} fill="#64748b" fontSize="9.5">0</text>
                  {coords.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                    />
                  )}
                  {coords.map((c, idx) => (
                    <g key={idx}>
                      <title>{`${c.label}: ${c.score.toFixed(2)} / 10`}</title>
                      <circle
                        cx={c.x}
                        cy={c.y}
                        r="4.5"
                        fill={c.score >= 5 ? '#34d399' : '#f87171'}
                        stroke="#111927"
                        strokeWidth="1.8"
                      />
                      <text
                        x={c.x}
                        y={Math.max(12, c.y - 8)}
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="9"
                        fontWeight="700"
                      >
                        {c.score.toFixed(1)}
                      </text>
                      <text x={c.x} y="128" textAnchor="middle" fill="#94a3b8" fontSize="8.5">
                        {`${c.date.slice(8, 10)}/${c.date.slice(5, 7)}`}
                      </text>
                    </g>
                  ))}
                </svg>
              );
            })()
          )}

          {/* Clean Block A/B/C Horizontal Bars */}
          <div className="space-y-2.5 pt-3 border-t border-[#1e293b]">
            {(['A', 'B', 'C'] as StudyBlockId[]).map((b) => {
              const st = studyStats.blockAgg[b];
              const ans = st.c + st.w;
              const pct = ans > 0 ? Math.round((st.c / ans) * 100) : 0;
              return (
                <div key={b} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300 font-medium truncate">
                      Bloque {b} · <span className="text-slate-400">{BLOQUE_INFO[b].short}</span>
                    </span>
                    <span className="font-mono-num font-bold text-sky-300 shrink-0 ml-2">
                      {ans > 0 ? `${pct}%` : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1e293b] overflow-hidden">
                    <div className="h-full bg-sky-400 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          {studyStats.weakestTopics.length > 0 && (
            <div className="pt-3 border-t border-[#1e293b] space-y-2">
              <div className="text-xs font-bold text-amber-300">Temas a reforzar</div>
              <div className="divide-y divide-[#1e293b]">
                {studyStats.weakestTopics.map((t) => (
                  <div key={t.num} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 truncate">
                      <strong className="text-white">T{t.num}</strong> · {t.titulo}
                    </span>
                    <span className="font-mono-num font-bold text-amber-300 shrink-0">
                      {t.pct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Schedule Adherence — Clean Rings + 7-Day Visual Bars */}
        <section
          data-testid="schedule-adherence-section"
          className="lg:col-span-6 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                <CalendarCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                Cumplimiento de Horarios
              </h2>
              <p className="text-xs text-slate-400">
                Hasta las {scheduleMetrics.dailyDetail.nowHHMM} hoy · Racha actual:{' '}
                <strong className="text-sky-300 font-mono-num">
                  {scheduleMetrics.streakDays} {scheduleMetrics.streakDays === 1 ? 'día' : 'días'}
                </strong>
              </p>
            </div>
          </div>

          {/* 3 Clean SVG Rings */}
          <div className="grid grid-cols-3 gap-2 border-y border-[#1e293b] py-2">
            <ProgressRing
              label="Hoy"
              pct={
                scheduleMetrics.dailyDetail.elapsedTotal > 0
                  ? scheduleMetrics.dailyDetail.elapsedPct
                  : null
              }
              sublabel={`${scheduleMetrics.daily.done}/${scheduleMetrics.daily.total}`}
              color="#34d399"
            />
            <ProgressRing
              label="7 días"
              pct={scheduleMetrics.weekly.hasData ? scheduleMetrics.weekly.pct : null}
              sublabel={`${scheduleMetrics.weekly.completedHours}h`}
              color="#38bdf8"
            />
            <ProgressRing
              label="30 días"
              pct={scheduleMetrics.monthly.hasData ? scheduleMetrics.monthly.pct : null}
              sublabel={`${scheduleMetrics.monthly.activeDays}d reg.`}
              color="#fbbf24"
            />
          </div>

          {/* 7-Day Visual Bars */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Últimos 7 días</span>
              <span className="text-[11px] text-slate-400">Verde = Hecho · Rojo = Fallado</span>
            </div>
            <div className="grid grid-cols-7 gap-2 items-end h-28 pt-1">
              {scheduleMetrics.last7Days.map((day) => {
                const doneH = day.total > 0 ? Math.round((day.done / day.total) * 100) : 0;
                const missedH = day.total > 0 ? Math.round((day.missed / day.total) * 100) : 0;
                return (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.done} hechos, ${day.missed} fallados (${day.pct}%)`}
                    className="flex flex-col items-center gap-1.5 h-full justify-end"
                  >
                    <span className="font-mono-num text-[10px] text-slate-400">
                      {day.hasData ? `${day.pct}%` : '—'}
                    </span>
                    <div className="w-full max-w-[28px] h-16 rounded-md bg-[#1e293b] overflow-hidden flex flex-col justify-end">
                      {missedH > 0 && (
                        <div className="w-full bg-rose-500/80" style={{ height: `${missedH}%` }} />
                      )}
                      {doneH > 0 && (
                        <div className="w-full bg-emerald-400" style={{ height: `${doneH}%` }} />
                      )}
                    </div>
                    <span className="text-[10px] font-semibold text-slate-300">
                      {day.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Today Breakdown Bars (omits Comidas when Nutrition is powered off) */}
          <div className="space-y-2 pt-3 border-t border-[#1e293b]">
            {(
              [
                { key: 'entreno' as const, label: 'Entrenamiento hoy', bar: 'bg-sky-400' },
                { key: 'estudio' as const, label: 'Estudio hoy', bar: 'bg-amber-400' },
                ...(!nutritionDisabled
                  ? [{ key: 'comida' as const, label: 'Comidas hoy', bar: 'bg-emerald-400' }]
                  : []),
              ] as const
            ).map((item) => {
              const cat = scheduleMetrics.dailyDetail.byCategory[item.key];
              return (
                <div key={item.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">{item.label}</span>
                    <span className="font-mono-num font-bold text-white">
                      {cat.total > 0 ? `${cat.done}/${cat.total} (${cat.pct}%)` : 'Sin bloque'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1e293b] overflow-hidden">
                    <div className={`h-full rounded-full ${item.bar}`} style={{ width: `${cat.pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Preparador (Raúl) Live Portal & WhatsApp Reports */}
      <section
        data-testid="coach-raul-reports-card"
        className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              Vista Preparador & Resúmenes para Raúl
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Raúl ve tus marcas, peso, horarios y puede abrir cualquier examen completo con tus fallos y dudas.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-300 shrink-0">
            <span
              className={`w-2 h-2 rounded-full ${
                coachPublishing ? 'bg-amber-300 animate-pulse' : 'bg-emerald-400'
              }`}
            />
            {coachPublishing
              ? 'Sincronizando...'
              : coachLastPublishedAt
                ? `En vivo · ${coachLastPublishedAt}`
                : syncStatus === 'synced'
                  ? 'Sincronizado en vivo'
                  : 'Vista local lista'}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={onShareDailySummaryWhatsApp}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen diario
          </button>
          <button
            type="button"
            onClick={onShareWeeklySummaryWhatsApp}
            className="min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen semanal
          </button>
          <button
            type="button"
            onClick={onShareMonthlySummaryWhatsApp}
            className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen mensual
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1e293b]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard
                    .writeText(coachUrl)
                    .then(() => onToast('Enlace del preparador copiado'));
                }
              }}
              aria-label="Copiar enlace del preparador"
              className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400/50 text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Copiar enlace
            </button>
            <a
              href={coachUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="open-coach-portal-link"
              className="min-h-[38px] px-3.5 rounded-xl bg-[#090e17] border border-sky-400/45 hover:bg-sky-400/15 text-sky-300 hover:text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Abrir vista preparador
            </a>
          </div>

          <button
            type="button"
            disabled={clearingBank}
            onClick={() => setClearBankStep((prev) => (prev === 0 ? 1 : 0))}
            className="min-h-[36px] px-3 rounded-xl bg-rose-500/10 border border-rose-500/35 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Vaciar banco ({studyQuestions.length})
          </button>
        </div>

        {clearBankStep === 1 && (
          <div
            role="alert"
            className="rounded-xl bg-amber-500/10 border border-amber-400/45 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-100"
          >
            <div>
              <strong className="text-amber-300 block mb-0.5">
                Confirmación 1/2 · Vaciar banco de preguntas
              </strong>
              <span>
                ¿Seguro que quieres borrar todas las <strong>{studyQuestions.length}</strong> preguntas del banco local?
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setClearBankStep(0)}
                className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => setClearBankStep(2)}
                className="min-h-[36px] px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold cursor-pointer"
              >
                Sí, continuar (1/2)
              </button>
            </div>
          </div>
        )}

        {clearBankStep === 2 && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/15 border border-rose-500/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-100"
          >
            <div>
              <strong className="text-rose-300 block mb-0.5">
                Confirmación final 2/2 · Acción irreversible
              </strong>
              <span>
                Se eliminará todo el banco de preguntas y se reiniciará a 0. ¿Confirmar borrado definitivo?
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={clearingBank}
                onClick={() => setClearBankStep(0)}
                className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearingBank}
                onClick={() => void handleConfirmClearBank()}
                className="min-h-[36px] px-3.5 rounded-lg bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearingBank ? 'Vaciando...' : 'Confirmar borrado definitivo'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
