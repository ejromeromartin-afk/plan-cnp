import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarCheck,
  Check,
  Copy,
  Download,
  Dumbbell,
  ExternalLink,
  Footprints,
  Loader2,
  MessageCircle,
  Minus,
  Pencil,
  Plus,
  Scale,
  Sparkles,
  Target,
  Trash2,
  UserCheck,
  Utensils,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { FIREBASE_SHARED_INFO } from '../lib/firebase';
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
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import { computeGeneralSimulacroStats } from '../utils/studyStats';
import {
  formatClock,
  formatPace,
  formatShortDateES,
  getTodayISO,
  parseDurationToSeconds,
  project1000mSeconds,
} from '../utils/trainingMath';

interface AiProgressTips {
  resumen_general: string;
  entreno_tips: string[];
  peso_nutricion_tips: string[];
  estudio_tips: string[];
  prioridad_semana: string;
}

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
  onSetStudyCutoff: (val: number) => void;
  onAddWeight: (weightKg: number, dateStr?: string, note?: string) => Promise<void>;
  onDeleteWeight: (id: string) => Promise<void>;
  onClearQuestionBank: () => Promise<{ deletedCount: number }>;
  weighInTriggerNonce?: number;
  onToast: (msg: string) => void;
}

export const ProgressWorkspace: React.FC<ProgressWorkspaceProps> = ({
  profile,
  logs,
  bodyWeights,
  todayNutrition,
  nutritionState,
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
  onSetStudyCutoff,
  onAddWeight,
  onDeleteWeight,
  onClearQuestionBank,
  weighInTriggerNonce = 0,
  onToast,
}) => {
  const [clearBankStep, setClearBankStep] = useState<0 | 1 | 2>(0);
  const [clearingBank, setClearingBank] = useState(false);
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

  // Editable goals drawer state
  const [editingGoals, setEditingGoals] = useState(false);
  const [g1000m, setG1000m] = useState(formatClock(profile.target1000mSec));
  const [gPullupsTarget, setGPullupsTarget] = useState(String(profile.targetPullups));
  const [gPullupsMax, setGPullupsMax] = useState(String(profile.currentPullupsMax));
  const [gWeightTarget, setGWeightTarget] = useState(String(profile.targetWeightKg));
  const [gKcalTarget, setGKcalTarget] = useState(String(profile.targetKcal));
  const [gProtTarget, setGProtTarget] = useState(String(profile.targetProteinG));
  const [gStudyCutoff, setGStudyCutoff] = useState(String(studyState.cutoff));
  const [savingGoals, setSavingGoals] = useState(false);

  // Gemini Coach AI tips state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTips, setAiTips] = useState<AiProgressTips | null>(null);

  useEffect(() => {
    setG1000m(formatClock(profile.target1000mSec));
    setGPullupsTarget(String(profile.targetPullups));
    setGPullupsMax(String(profile.currentPullupsMax));
    setGWeightTarget(String(profile.targetWeightKg));
    setGKcalTarget(String(profile.targetKcal));
    setGProtTarget(String(profile.targetProteinG));
  }, [profile]);

  useEffect(() => {
    setGStudyCutoff(String(studyState.cutoff));
  }, [studyState.cutoff]);

  const todayIso = getTodayISO();
  const todayLogs = useMemo(() => logs.filter((l) => l.date === todayIso), [logs, todayIso]);
  const todayKcalBurn = useMemo(
    () => todayLogs.reduce((acc, l) => acc + (l.estimatedKcalBurn || 0), 0),
    [todayLogs]
  );

  // Best projected 1000m & training metrics
  const bestRunStats = useMemo(() => {
    const runLogs = logs.filter(
      (l) => l.modality === 'run' && l.distanceKm >= 0.9 && l.avgPaceSecPerKm > 0
    );
    let bestProjSec: number | null = null;
    let bestPaceSec = Infinity;
    let totalKm = 0;

    runLogs.forEach((r) => {
      totalKm += r.distanceKm;
      if (r.avgPaceSecPerKm < bestPaceSec) bestPaceSec = r.avgPaceSecPerKm;
      const durSec = r.avgPaceSecPerKm * r.distanceKm;
      const proj = project1000mSeconds(r.distanceKm, durSec);
      if (proj !== null && (bestProjSec === null || proj < bestProjSec)) {
        bestProjSec = proj;
      }
    });

    const strengthLogs = logs.filter((l) => l.modality === 'strength');
    const totalPullupsLogged = strengthLogs.reduce((s, l) => s + (l.pullupsTotal || 0), 0);

    return {
      bestProjSec,
      bestPaceSec: Number.isFinite(bestPaceSec) ? bestPaceSec : 0,
      totalKm: Number(totalKm.toFixed(1)),
      runCount: runLogs.length,
      strengthCount: strengthLogs.length,
      totalPullupsLogged,
    };
  }, [logs]);

  // Weight & Nutrition metrics
  const latestWeight = bodyWeights[0]?.weightKg ?? profile.currentWeightKg;
  const startWeight = bodyWeights.length > 0 ? Math.max(90.5, bodyWeights[bodyWeights.length - 1].weightKg) : 90.5;
  const totalToLose = Math.max(0.5, startWeight - profile.targetWeightKg);
  const weightLost = Number((startWeight - latestWeight).toFixed(1));
  const weightPct = Math.max(0, Math.min(100, Math.round((weightLost / totalToLose) * 100)));
  const pullupPct = Math.max(
    0,
    Math.min(100, Math.round((profile.currentPullupsMax / Math.max(1, profile.targetPullups)) * 100))
  );
  const weeklyMealsChecked = useMemo(
    () => Object.values(nutritionState.completedMeals || {}).filter(Boolean).length,
    [nutritionState.completedMeals]
  );

  // Study (Edupol BOE 2026) metrics — Nota media ONLY from general 100-question simulacros
  const studyStats = useMemo(() => {
    const simStats = computeGeneralSimulacroStats(studyHistory, studyState.cutoff);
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
      count: simStats.generalCount,
      topicTestsCount: simStats.topicTestsCount,
      totalTestsCount: simStats.totalTestsCount,
      avg: simStats.avgScore,
      best: simStats.bestScore,
      aptos: simStats.passedCount,
      wrongCount,
      totalQuestions: studyQuestions.length,
      blockAgg,
      weakestTopics,
    };
  }, [studyHistory, studyQuestions, studyState.cutoff, studyState.qStats, studyState.wrongMap]);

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
    const targetPullups = Math.max(1, Math.min(60, parseInt(gPullupsTarget, 10) || profile.targetPullups));
    const currentPullupsMax = Math.max(0, Math.min(60, parseInt(gPullupsMax, 10) || 0));
    const targetWeightKg = Math.max(40, Math.min(180, parseFloat(gWeightTarget) || profile.targetWeightKg));
    const targetKcal = Math.max(1200, Math.min(5000, parseInt(gKcalTarget, 10) || profile.targetKcal));
    const targetProteinG = Math.max(60, Math.min(350, parseInt(gProtTarget, 10) || profile.targetProteinG));
    const cutoffVal = Math.max(1, Math.min(10, parseFloat(gStudyCutoff) || studyState.cutoff));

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
      onSetStudyCutoff(cutoffVal);
      setEditingGoals(false);
      onToast('Objetivos Plan CNP actualizados y sincronizados');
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
    onToast(`Peso registrado: ${val.toFixed(1)} kg (sincronizado para Nutrición)`);
  };

  const handleRequestAiTips = async () => {
    if (aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const snapshot = {
        objetivosEditables: {
          meta1000m: formatClock(profile.target1000mSec),
          metaDominadas: profile.targetPullups,
          dominadasActualesMax: profile.currentPullupsMax,
          pesoObjetivoKg: profile.targetWeightKg,
          caloriasDiariasObjetivo: profile.targetKcal,
          proteinaDiariaObjetivoG: profile.targetProteinG,
          notaCorteEstudioObjetivo: studyState.cutoff,
        },
        entreno: {
          proyeccion1000mActual: bestRunStats.bestProjSec ? formatClock(bestRunStats.bestProjSec) : 'sin datos',
          mejorRitmoMedio: bestRunStats.bestPaceSec ? formatPace(bestRunStats.bestPaceSec) : 'sin datos',
          kmTotalesRegistrados: bestRunStats.totalKm,
          sesionesCarrera: bestRunStats.runCount,
          sesionesFuerza: bestRunStats.strengthCount,
          ultimas3Sesiones: logs.slice(0, 3).map((l) => ({
            fecha: l.date,
            titulo: l.title,
            km: l.distanceKm,
            dominadas: l.pullupsTotal,
            rpe: l.effortRpe,
            hombro: l.shoulderStatus,
            lumbar: l.lumbarStatus,
          })),
        },
        pesoYnutricion: {
          pesoActualKg: latestWeight,
          pesoPerdidoKg: weightLost,
          progresoPesoPct: weightPct,
          kcalHoy: todayNutrition.eatenKcal,
          proteinaHoyG: todayNutrition.eatenProt,
          comidasCompletadasHoy: `${todayNutrition.completedCount}/${todayNutrition.totalSlots}`,
          comidasMarcadasSemana: weeklyMealsChecked,
        },
        estudioEdupol: {
          preguntasEnBanco: studyStats.totalQuestions,
          testsRealizados: studyStats.count,
          notaMedia: Number(studyStats.avg.toFixed(2)),
          mejorNota: Number(studyStats.best.toFixed(2)),
          aptosSobreCorte: `${studyStats.aptos}/${studyStats.count}`,
          fallosActivos: studyStats.wrongCount,
          precisionBloques: {
            A:
              studyStats.blockAgg.A.c + studyStats.blockAgg.A.w > 0
                ? Math.round((studyStats.blockAgg.A.c / (studyStats.blockAgg.A.c + studyStats.blockAgg.A.w)) * 100)
                : null,
            B:
              studyStats.blockAgg.B.c + studyStats.blockAgg.B.w > 0
                ? Math.round((studyStats.blockAgg.B.c / (studyStats.blockAgg.B.c + studyStats.blockAgg.B.w)) * 100)
                : null,
            C:
              studyStats.blockAgg.C.c + studyStats.blockAgg.C.w > 0
                ? Math.round((studyStats.blockAgg.C.c / (studyStats.blockAgg.C.c + studyStats.blockAgg.C.w)) * 100)
                : null,
          },
          temasMasFlojos: studyStats.weakestTopics,
        },
        cumplimientoHorario: {
          diarioPct: scheduleMetrics.daily.pct,
          diarioHechos: scheduleMetrics.daily.done,
          diarioNoHechos: scheduleMetrics.daily.missed,
          semanalPct: scheduleMetrics.weekly.pct,
          mensualPct: scheduleMetrics.monthly.pct,
          rachaDias: scheduleMetrics.streakDays,
        },
      };

      const resp = await fetch('/api/ai-progress-tips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot }),
      });
      const json = (await resp.json()) as { ok?: boolean; data?: AiProgressTips; error?: string };
      if (!resp.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudieron obtener consejos de Gemini.');
      }
      setAiTips(json.data);
      onToast('Consejos personalizados de Gemini listos');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Error consultando al Coach IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      firebaseShared: FIREBASE_SHARED_INFO,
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

  // All recorded weigh-ins chronologically so full progress is always visible
  const chartPoints = useMemo(() => [...bodyWeights].reverse(), [bodyWeights]);
  // Study curve plots ONLY general 100-question simulacros
  const studyPoints = useMemo(
    () => studyStats.generalSimulacros.slice(0, 15).reverse(),
    [studyStats.generalSimulacros]
  );

  // Advanced Analytics: 1000m projection curve, 6-week training load, weight velocity & joint health
  const advancedAnalytics = useMemo(() => {
    const runTrend = logs
      .filter((l) => l.modality === 'run' && l.distanceKm >= 0.8 && l.avgPaceSecPerKm > 0)
      .slice(0, 12)
      .reverse()
      .map((l) => {
        const proj = project1000mSeconds(l.distanceKm, l.avgPaceSecPerKm * l.distanceKm);
        return {
          date: l.date,
          title: l.title,
          km: l.distanceKm,
          paceSec: l.avgPaceSecPerKm,
          proj1000Sec: proj ?? l.avgPaceSecPerKm,
        };
      });

    // Weekly load over last 6 weeks (Monday-based buckets)
    const now = new Date(`${todayIso}T12:00:00Z`);
    const dayOfWeek = (now.getUTCDay() + 6) % 7; // 0 = Mon
    const currentMon = new Date(now.getTime() - dayOfWeek * 86_400_000);
    const weeks: Array<{
      key: string;
      label: string;
      runKm: number;
      strengthCount: number;
      recoveryCount: number;
      totalMin: number;
      avgRpe: number;
      rpeCount: number;
    }> = [];
    for (let i = 5; i >= 0; i -= 1) {
      const start = new Date(currentMon.getTime() - i * 7 * 86_400_000);
      const end = new Date(start.getTime() + 6 * 86_400_000);
      const startIso = start.toISOString().slice(0, 10);
      const endIso = end.toISOString().slice(0, 10);
      const label = `${String(start.getUTCDate()).padStart(2, '0')}/${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
      weeks.push({
        key: `${startIso}_${endIso}`,
        label,
        runKm: 0,
        strengthCount: 0,
        recoveryCount: 0,
        totalMin: 0,
        avgRpe: 0,
        rpeCount: 0,
      });
    }

    logs.forEach((l) => {
      for (const w of weeks) {
        const [s, e] = w.key.split('_');
        if (l.date >= s && l.date <= e) {
          if (l.modality === 'run') w.runKm += l.distanceKm || 0;
          if (l.modality === 'strength') w.strengthCount += 1;
          if (l.modality === 'recovery') w.recoveryCount += 1;
          w.totalMin += l.durationMin || 0;
          if (l.effortRpe > 0) {
            w.avgRpe += l.effortRpe;
            w.rpeCount += 1;
          }
          break;
        }
      }
    });

    const weeklyLoad = weeks.map((w) => ({
      ...w,
      runKm: Number(w.runKm.toFixed(1)),
      avgRpe: w.rpeCount > 0 ? Number((w.avgRpe / w.rpeCount).toFixed(1)) : 0,
    }));

    // Weight velocity (kg/week) and ETA to target
    let weeklyKgRate: number | null = null;
    let prevWeightDelta: number | null = null;
    let etaWeeks: number | null = null;
    if (bodyWeights.length >= 2) {
      prevWeightDelta = Number((bodyWeights[0].weightKg - bodyWeights[1].weightKg).toFixed(1));
      const newest = bodyWeights[0];
      const oldest = bodyWeights[Math.min(bodyWeights.length - 1, 7)];
      const daysDiff = Math.max(
        1,
        Math.round(
          (new Date(`${newest.date}T12:00:00Z`).getTime() -
            new Date(`${oldest.date}T12:00:00Z`).getTime()) /
            86_400_000
        )
      );
      if (daysDiff >= 3) {
        weeklyKgRate = Number((((newest.weightKg - oldest.weightKg) / daysDiff) * 7).toFixed(2));
        const remainingKg = newest.weightKg - profile.targetWeightKg;
        if (remainingKg > 0 && weeklyKgRate < -0.05) {
          etaWeeks = Math.max(1, Math.round(remainingKg / Math.abs(weeklyKgRate)));
        }
      }
    }

    // Joint health summary over last 8 sessions
    const recent8 = logs.slice(0, 8);
    const shoulderOk = recent8.filter((l) => l.shoulderStatus === 'ok').length;
    const lumbarOk = recent8.filter((l) => l.lumbarStatus === 'ok').length;
    const avgRpeRecent =
      recent8.length > 0
        ? Number((recent8.reduce((s, l) => s + (l.effortRpe || 7), 0) / recent8.length).toFixed(1))
        : 0;

    return {
      runTrend,
      weeklyLoad,
      weeklyKgRate,
      prevWeightDelta,
      etaWeeks,
      recentCount: recent8.length,
      shoulderOk,
      lumbarOk,
      avgRpeRecent,
    };
  }, [logs, bodyWeights, profile.targetWeightKg, todayIso]);

  return (
    <div className="space-y-6">
      {/* 3-Pillar Unified KPI Row: Entreno | Peso & Nutrición | Estudio */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Pillar 1: Entrenamiento */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-400">
              <Dumbbell className="w-4 h-4" /> Entrenamiento
            </span>
            <span className="font-mono-num text-xs text-slate-400">
              Meta &lt; {formatClock(profile.target1000mSec)} · {profile.targetPullups} dom.
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-slate-400">Proyección 1.000 m</div>
              <div className="font-mono-num text-2xl font-bold text-emerald-400">
                {bestRunStats.bestProjSec ? formatClock(bestRunStats.bestProjSec) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Dominadas</div>
              <div className="font-mono-num text-2xl font-bold text-sky-400">
                {profile.currentPullupsMax}/{profile.targetPullups}
              </div>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
            <div className="h-full rounded-full bg-sky-400" style={{ width: `${pullupPct}%` }} />
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            <strong className="text-slate-300">¿Qué es la proyección?</strong> Estima tu tiempo en el 1.000 m oficial (fórmula Riegel) a partir de tu mejor ritmo registrado
            {bestRunStats.bestPaceSec > 0 ? ` (${formatPace(bestRunStats.bestPaceSec)})` : ''}. Bajará al registrar series rápidas o un test de 1.000 m.
          </p>
          <p className="text-xs text-slate-400">
            {bestRunStats.totalKm} km acumulados ({bestRunStats.runCount} carreras · {bestRunStats.strengthCount} fuerza)
          </p>
        </section>

        {/* Pillar 2: Peso & Nutrición — Comparativa directa Actual hoy vs Objetivo */}
        {(() => {
          const kcalTarget = Math.max(1, todayNutrition.kcalTarget || profile.targetKcal);
          const protTarget = Math.max(1, todayNutrition.protTarget || profile.targetProteinG);
          const kcalPct = Math.min(100, Math.round((todayNutrition.eatenKcal / kcalTarget) * 100));
          const protPct = Math.min(100, Math.round((todayNutrition.eatenProt / protTarget) * 100));
          const kcalDiff = todayNutrition.eatenKcal - kcalTarget;
          const protDiff = todayNutrition.eatenProt - protTarget;
          const kgToGoal = Number((latestWeight - profile.targetWeightKg).toFixed(1));

          return (
            <section
              data-testid="progress-weight-nutrition-card"
              className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                  <Utensils className="w-4 h-4" /> Peso & Nutrición · Hoy vs Objetivo
                </span>
                <span className="font-mono-num text-[11px] font-bold text-emerald-300">
                  {todayNutrition.completedCount}/{todayNutrition.totalSlots} comidas
                </span>
              </div>

              <div className="space-y-2.5">
                {/* Peso Actual vs Objetivo */}
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-300 font-semibold">Peso</span>
                    <span className="font-mono-num">
                      <strong className="text-white">{latestWeight.toFixed(1)} kg</strong>
                      <span className="text-slate-400"> / {profile.targetWeightKg.toFixed(1)} kg</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-400" style={{ width: `${weightPct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10.5px] text-slate-400">
                    <span>{kgToGoal > 0 ? `Faltan ${kgToGoal.toFixed(1)} kg` : 'Objetivo logrado'}</span>
                    <span className="font-mono-num text-emerald-300">{weightPct}% recorrido</span>
                  </div>
                </div>

                {/* Calorías Hoy vs Objetivo */}
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-300 font-semibold">Calorías hoy</span>
                    <span className="font-mono-num">
                      <strong className={kcalDiff > 150 ? 'text-amber-300' : 'text-white'}>
                        {todayNutrition.eatenKcal}
                      </strong>
                      <span className="text-slate-400"> / {kcalTarget} kcal</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${kcalDiff > 150 ? 'bg-amber-400' : 'bg-sky-400'}`}
                      style={{ width: `${kcalPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10.5px] text-slate-400">
                    <span>
                      {kcalDiff > 0
                        ? `+${kcalDiff} kcal sobre objetivo`
                        : `Restan ${Math.abs(kcalDiff)} kcal`}
                    </span>
                    <span className="font-mono-num text-sky-300">{kcalPct}%</span>
                  </div>
                </div>

                {/* Proteína Hoy vs Objetivo */}
                <div className="space-y-1">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-300 font-semibold">Proteína hoy</span>
                    <span className="font-mono-num">
                      <strong className={protDiff >= 0 ? 'text-emerald-400' : 'text-white'}>
                        {todayNutrition.eatenProt} g
                      </strong>
                      <span className="text-slate-400"> / {protTarget} g</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-400" style={{ width: `${protPct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10.5px] text-slate-400">
                    <span>
                      {protDiff >= 0
                        ? `Objetivo cubierto (+${protDiff} g)`
                        : `Faltan ${Math.abs(protDiff)} g`}
                    </span>
                    <span className="font-mono-num text-emerald-300">{protPct}%</span>
                  </div>
                </div>
              </div>
            </section>
          );
        })()}

        {/* Pillar 3: Estudio BOE 2026 — ONLY 100-question General Simulacros */}
        <section
          data-testid="progress-study-kpi-card"
          className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <BookOpen className="w-4 h-4" /> Estudio · Edupol
            </span>
            <span className="font-mono-num text-xs text-amber-300">
              Corte {studyState.cutoff.toFixed(2)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-slate-400">Media simulacros 100p</div>
              <div className="font-mono-num text-2xl font-bold text-white">
                {studyStats.count > 0 ? studyStats.avg.toFixed(2) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Banco / Fallos</div>
              <div className="font-mono-num text-lg font-bold text-sky-400 mt-1">
                {studyStats.totalQuestions}{' '}
                <span className="text-rose-400 text-xs">({studyStats.wrongCount} f.)</span>
              </div>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
            <div
              className="h-full rounded-full bg-amber-400"
              style={{
                width: `${studyStats.count > 0 ? Math.min(100, Math.round((studyStats.avg / 10) * 100)) : 0}%`,
              }}
            />
          </div>
          <p className="text-xs text-slate-400">
            {studyStats.count > 0
              ? `${studyStats.aptos}/${studyStats.count} simulacros 100p aptos · Mejor: ${studyStats.best.toFixed(2)}`
              : 'Sin simulacros generales de 100 preguntas aún'}
          </p>
          <p className="text-[11px] text-slate-500">
            Solo cuentan simulacros generales de 100 preguntas
            {studyStats.topicTestsCount > 0
              ? ` · ${studyStats.topicTestsCount} test${studyStats.topicTestsCount === 1 ? '' : 's'} por temas aparte`
              : ''}
            .
          </p>
        </section>
      </div>

      {/* SCHEDULE ADHERENCE TRACKING: RIGOROUS DAILY / WEEKLY / MONTHLY */}
      <section
        data-testid="schedule-adherence-section"
        className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <CalendarCheck className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-white">
                Rigor de Cumplimiento del Horario
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Hoy evalúa solo bloques vencidos hasta las <strong className="text-slate-200">{scheduleMetrics.dailyDetail.nowHHMM}</strong> (sin penalizar los bloques futuros). Semanal y mensual miden rigor real sobre bloques resueltos.
            </p>
          </div>
          <div className="text-xs font-mono-num font-bold text-sky-300 bg-[#090e17] border border-[#223047] px-3 py-1.5 rounded-xl self-start sm:self-auto">
            Racha real (≥75%): {scheduleMetrics.streakDays}{' '}
            {scheduleMetrics.streakDays === 1 ? 'día' : 'días'}
          </div>
        </div>

        {/* 3 Rigorous Period Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {/* Diario (Hasta hora actual) */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-400">
                Hoy (hasta {scheduleMetrics.dailyDetail.nowHHMM})
              </span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.daily.completedHours}h / {scheduleMetrics.daily.plannedHours}h
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-mono-num text-3xl font-bold text-white">
                {scheduleMetrics.dailyDetail.elapsedTotal > 0
                  ? `${scheduleMetrics.dailyDetail.elapsedPct}%`
                  : '—'}
              </div>
              <span className="font-mono-num text-[11px] text-slate-400">
                Día entero: {scheduleMetrics.dailyDetail.fullDayPct}% ({scheduleMetrics.daily.done}/{scheduleMetrics.daily.total})
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-emerald-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.dailyDetail.elapsedPct}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              <span className="text-emerald-300">{scheduleMetrics.dailyDetail.elapsedDone} hechos</span> ·{' '}
              <span className="text-rose-300">{scheduleMetrics.dailyDetail.elapsedMissed} fallados</span> ·{' '}
              <span className="text-amber-300">{scheduleMetrics.dailyDetail.elapsedPending} sin marcar</span> ·{' '}
              {scheduleMetrics.dailyDetail.futurePending} futuros
            </div>
          </div>

          {/* Semanal (7 días) */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-sky-400">Semanal (7 días)</span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.weekly.activeDays}/7 días con datos
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-mono-num text-3xl font-bold text-white">
                {scheduleMetrics.weekly.hasData ? `${scheduleMetrics.weekly.pct}%` : 'Sin datos'}
              </div>
              {scheduleMetrics.weekly.hasData && (
                <span className="font-mono-num text-[11px] text-slate-400">
                  Cobertura {scheduleMetrics.weekly.planCoveragePct}%
                </span>
              )}
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-sky-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.weekly.hasData ? scheduleMetrics.weekly.pct : 0}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              {scheduleMetrics.weekly.hasData ? (
                <>
                  <span className="text-emerald-300">{scheduleMetrics.weekly.done} hechos</span> ·{' '}
                  <span className="text-rose-300">{scheduleMetrics.weekly.missed} fallados</span> ·{' '}
                  <span className="text-sky-300">{scheduleMetrics.weekly.completedHours}h cumplidas</span>
                </>
              ) : (
                'Marca bloques como Hecho o No hecho en HOY para calcular tu rigor semanal.'
              )}
            </div>
          </div>

          {/* Mensual (30 días) */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-amber-300">Mensual (30 días)</span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.monthly.activeDays}/30 días con datos
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-mono-num text-3xl font-bold text-white">
                {scheduleMetrics.monthly.hasData ? `${scheduleMetrics.monthly.pct}%` : 'Sin datos'}
              </div>
              {scheduleMetrics.monthly.hasData && (
                <span className="font-mono-num text-[11px] text-slate-400">
                  Cobertura {scheduleMetrics.monthly.planCoveragePct}%
                </span>
              )}
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-amber-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.monthly.hasData ? scheduleMetrics.monthly.pct : 0}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              {scheduleMetrics.monthly.hasData ? (
                <>
                  <span className="text-emerald-300">{scheduleMetrics.monthly.done} hechos</span> ·{' '}
                  <span className="text-rose-300">{scheduleMetrics.monthly.missed} fallados</span> ·{' '}
                  <span className="text-amber-300">{scheduleMetrics.monthly.completedHours}h cumplidas</span>
                </>
              ) : (
                'Se irá completando con tus días registrados del mes.'
              )}
            </div>
          </div>
        </div>

        {/* Today's 3-Pillar Breakdown Strip (Entreno / Estudio / Comidas) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              {
                key: 'entreno' as const,
                label: 'Entrenamiento hoy',
                bar: 'bg-sky-400',
                text: 'text-sky-300',
              },
              {
                key: 'estudio' as const,
                label: 'Estudio hoy',
                bar: 'bg-amber-400',
                text: 'text-amber-300',
              },
              {
                key: 'comida' as const,
                label: 'Comidas hoy',
                bar: 'bg-emerald-400',
                text: 'text-emerald-300',
              },
            ] as const
          ).map((item) => {
            const cat = scheduleMetrics.dailyDetail.byCategory[item.key];
            return (
              <div
                key={item.key}
                className="rounded-xl bg-[#090e17] border border-[#223047] px-3.5 py-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-semibold ${item.text}`}>{item.label}</span>
                  <span className="font-mono-num text-white font-bold">
                    {cat.total > 0 ? `${cat.done}/${cat.total} (${cat.pct}%)` : 'Sin bloque'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
                  <div className={`h-full rounded-full ${item.bar}`} style={{ width: `${cat.pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {/* 7-Day Bar Breakdown + 30-Day Activity Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200">Últimos 7 días</span>
              <span className="text-[11px] text-slate-400">Verde = Hecho · Rojo = Fallado</span>
            </div>
            <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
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
                    <div className="w-full max-w-[26px] h-16 rounded-md bg-[#1a2538] overflow-hidden flex flex-col justify-end">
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

          <div className="lg:col-span-6 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200">Mapa mensual (30 días)</span>
              <span className="text-[11px] text-slate-400">Intensidad según % cumplido</span>
            </div>
            <div className="grid grid-cols-10 gap-1.5">
              {scheduleMetrics.last30Days.map((day) => {
                const cellClass = !day.hasData
                  ? 'bg-[#1a2538] border-[#223047]'
                  : day.pct >= 80
                  ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                  : day.pct >= 50
                  ? 'bg-emerald-500/55 border-emerald-400/60 text-white'
                  : day.done > 0
                  ? 'bg-amber-400/55 border-amber-300/60 text-white'
                  : 'bg-rose-500/60 border-rose-400/60 text-white';
                return (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.done}/${day.total} hechos (${day.pct}%)`}
                    className={`h-7 rounded-md border flex items-center justify-center font-mono-num text-[10px] font-bold ${cellClass}`}
                  >
                    {day.date.slice(8)}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* SIMPLIFIED PREPARADOR & RAÚL REPORTS CARD */}
      <section
        data-testid="coach-raul-reports-card"
        className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <UserCheck className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-white">
                Panel Preparador & Resúmenes para Raúl
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              El panel de Raúl se actualiza automáticamente en vivo. Envía tu resumen diario, semanal o mensual con gráfica incluida en un toque.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-400/30 px-3 py-1.5 rounded-xl shrink-0 self-start sm:self-auto">
            <span
              className={`w-2 h-2 rounded-full ${
                coachPublishing ? 'bg-amber-300 animate-pulse' : 'bg-emerald-400'
              }`}
            />
            {coachPublishing
              ? 'Sincronizando panel...'
              : coachLastPublishedAt
              ? `En vivo · ${coachLastPublishedAt}`
              : 'Sincronización automática activa'}
          </div>
        </div>

        {/* 3 Direct Report Buttons to Raúl + Open Coach Portal */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={onShareDailySummaryWhatsApp}
            className="min-h-[46px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen diario a Raúl
          </button>

          <button
            type="button"
            onClick={onShareWeeklySummaryWhatsApp}
            className="min-h-[46px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen semanal a Raúl
          </button>

          <button
            type="button"
            onClick={onShareMonthlySummaryWhatsApp}
            className="min-h-[46px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            Resumen mensual a Raúl
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-[#223047]">
          <p className="text-[11px] text-slate-400">
            Vista de solo lectura en directo para tu preparador (marcas, peso, horario y simulacros).
          </p>
          <div className="flex items-center gap-2">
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
              className="min-h-[38px] px-3.5 rounded-xl bg-[#090e17] border border-sky-400/45 hover:bg-sky-400/15 text-sky-300 hover:text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Abrir vista preparador
            </a>
          </div>
        </div>
      </section>

      {/* GEMINI AI COACH: PERSONALIZED TIPS BASED ON EDITABLE GOALS */}
      <section className="rounded-2xl bg-[#111927] border border-amber-400/40 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-300">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-white">
                Coach IA Gemini · Consejos según tus objetivos
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Analiza en conjunto tu progreso de Entrenamiento, Peso/Nutrición y Estudio frente a tus objetivos editables (respetando tu hombro derecho y lumbar McGill).
            </p>
          </div>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() => void handleRequestAiTips()}
            className="min-h-[44px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            {aiLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Analizando tus 3 pilares...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {aiTips ? 'Actualizar consejos IA' : 'Pedir consejos a Gemini'}
              </>
            )}
          </button>
        </div>

        {aiError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3 text-xs text-rose-200">
            {aiError}
          </div>
        )}

        {aiTips && (
          <div className="space-y-4 pt-1">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
              <p className="text-sm text-slate-200 leading-relaxed">{aiTips.resumen_general}</p>
              <p className="text-xs font-semibold text-amber-300">
                Prioridad de esta semana: {aiTips.prioridad_semana}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div className="rounded-xl bg-[#090e17] border border-sky-400/30 p-4 space-y-2">
                <h3 className="text-xs font-bold text-sky-400 flex items-center gap-1.5">
                  <Dumbbell className="w-3.5 h-3.5" /> Entrenamiento
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                  {aiTips.entreno_tips.map((tip, i) => (
                    <li key={i}>• {tip}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-[#090e17] border border-emerald-400/30 p-4 space-y-2">
                <h3 className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5" /> Peso y Nutrición
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                  {aiTips.peso_nutricion_tips.map((tip, i) => (
                    <li key={i}>• {tip}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-[#090e17] border border-amber-400/30 p-4 space-y-2">
                <h3 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> Estudio BOE 2026
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                  {aiTips.estudio_tips.map((tip, i) => (
                    <li key={i}>• {tip}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* UNIFIED STUDY PROGRESS SECTION + WEIGHT TRACKER */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Weight Evolution & Logger */}
        <section
          id="weigh-in-card"
          ref={weighInCardRef}
          className={`lg:col-span-5 rounded-2xl bg-[#111927] border p-5 space-y-4 transition-all ${
            weighInHighlighted
              ? 'border-amber-400 ring-2 ring-amber-400/50 shadow-lg shadow-amber-500/10'
              : 'border-[#223047]'
          }`}
        >
          {weighInHighlighted && (
            <div
              role="status"
              className="rounded-xl bg-amber-400/15 border border-amber-400/50 px-3 py-2 text-xs font-semibold text-amber-200 flex items-center gap-2"
            >
              <Scale className="w-4 h-4 text-amber-300 shrink-0" />
              Pesaje del viernes listo: introduce tu peso en ayunas abajo y pulsa guardar.
            </div>
          )}

          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">Peso en ayunas</h2>
              <p className="text-xs text-slate-400">
                Meta {profile.targetWeightKg.toFixed(1)} kg · Sincronizado con Nutrición
              </p>
            </div>
            <span className="font-mono-num text-sm font-bold text-emerald-400">
              {latestWeight.toFixed(1)} kg ({weightPct}%)
            </span>
          </div>

          {/* Velocity & ETA Strip */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2.5 py-2">
              <div className="text-[10px] text-slate-400">Últ. cambio</div>
              <div
                className={`font-mono-num text-xs font-bold mt-0.5 ${
                  advancedAnalytics.prevWeightDelta === null
                    ? 'text-slate-400'
                    : advancedAnalytics.prevWeightDelta <= 0
                    ? 'text-emerald-400'
                    : 'text-amber-300'
                }`}
              >
                {advancedAnalytics.prevWeightDelta === null
                  ? '—'
                  : `${advancedAnalytics.prevWeightDelta > 0 ? '+' : ''}${advancedAnalytics.prevWeightDelta} kg`}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2.5 py-2">
              <div className="text-[10px] text-slate-400">Ritmo/sem</div>
              <div className="font-mono-num text-xs font-bold text-sky-300 mt-0.5">
                {advancedAnalytics.weeklyKgRate !== null
                  ? `${advancedAnalytics.weeklyKgRate > 0 ? '+' : ''}${advancedAnalytics.weeklyKgRate} kg`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-2.5 py-2">
              <div className="text-[10px] text-slate-400">ETA Meta</div>
              <div className="font-mono-num text-xs font-bold text-amber-300 mt-0.5">
                {latestWeight <= profile.targetWeightKg
                  ? 'Lograda'
                  : advancedAnalytics.etaWeeks
                  ? `~${advancedAnalytics.etaWeeks} sem`
                  : `${(latestWeight - profile.targetWeightKg).toFixed(1)} kg`}
              </div>
            </div>
          </div>

          {chartPoints.length > 0 && (() => {
            const firstPt = chartPoints[0];
            const lastPt = chartPoints[chartPoints.length - 1];
            const totalDiff = Number((lastPt.weightKg - firstPt.weightKg).toFixed(1));
            let minV = profile.targetWeightKg;
            let maxV = Math.max(firstPt.weightKg + 1, latestWeight + 1);
            chartPoints.forEach((pt) => {
              if (pt.weightKg - 1 < minV) minV = pt.weightKg - 1;
              if (pt.weightKg + 1 > maxV) maxV = pt.weightKg + 1;
            });
            const span = Math.max(2, maxV - minV);
            const left = 46;
            const right = 286;
            const top = 18;
            const bottom = 104;
            const goalY = bottom - ((profile.targetWeightKg - minV) / span) * (bottom - top);
            const coords = chartPoints.map((pt, i) => {
              const x =
                chartPoints.length === 1
                  ? (left + right) / 2
                  : left + (i / (chartPoints.length - 1)) * (right - left);
              const y = bottom - ((pt.weightKg - minV) / span) * (bottom - top);
              return { x, y, date: pt.date, weight: pt.weightKg };
            });
            const areaPath =
              coords.length > 1
                ? `M ${coords[0].x.toFixed(1)} ${bottom} ${coords
                    .map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
                    .join(' ')} L ${coords[coords.length - 1].x.toFixed(1)} ${bottom} Z`
                : '';
            const labelStep = coords.length <= 6 ? 1 : Math.ceil(coords.length / 5);

            return (
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300 font-semibold">
                    Progreso ({chartPoints.length} {chartPoints.length === 1 ? 'pesaje' : 'pesajes'})
                  </span>
                  <span className="font-mono-num font-bold text-emerald-400">
                    {chartPoints.length >= 2
                      ? `${firstPt.weightKg.toFixed(1)} → ${lastPt.weightKg.toFixed(1)} kg (${totalDiff > 0 ? '+' : ''}${totalDiff} kg)`
                      : `${lastPt.weightKg.toFixed(1)} kg · Meta ${profile.targetWeightKg.toFixed(1)} kg`}
                  </span>
                </div>
                <svg viewBox="0 0 304 124" className="w-full h-36 block" aria-label="Gráfica evolución de peso">
                  <defs>
                    <linearGradient id="cnp-weight-area" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  <line
                    x1={left}
                    y1={goalY}
                    x2={right}
                    y2={goalY}
                    stroke="#10b981"
                    strokeOpacity="0.55"
                    strokeDasharray="4,3"
                    strokeWidth="1.2"
                  />
                  <text x="3" y={goalY + 3} fill="#10b981" fontSize="8.5" fontWeight="700">
                    {profile.targetWeightKg.toFixed(0)}kg
                  </text>
                  <text x="3" y={top + 3} fill="#64748b" fontSize="8.5">
                    {maxV.toFixed(0)}kg
                  </text>
                  {areaPath && <path d={areaPath} fill="url(#cnp-weight-area)" />}
                  {coords.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#10b981"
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
                          r={isLast ? 4.5 : 3.5}
                          fill={isLast ? '#ffffff' : '#10b981'}
                          stroke={isLast ? '#10b981' : '#090e17'}
                          strokeWidth="1.8"
                        />
                        {showMeta && (
                          <>
                            <text
                              x={c.x}
                              y={Math.max(11, c.y - 7)}
                              textAnchor="middle"
                              fill={isLast ? '#ffffff' : '#cbd5e1'}
                              fontSize="8.5"
                              fontWeight={isLast ? '700' : '600'}
                            >
                              {c.weight.toFixed(1)}
                            </text>
                            <text x={c.x} y="118" textAnchor="middle" fill="#94a3b8" fontSize="8.5">
                              {`${c.date.slice(8, 10)}/${c.date.slice(5, 7)}`}
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            );
          })()}

          <form onSubmit={handleAddWeightSubmit} className="space-y-2.5" noValidate>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="bw-date" className="sr-only">Fecha del pesaje</label>
                <input
                  id="bw-date"
                  type="date"
                  value={weightDate}
                  onChange={(e) => setWeightDate(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-mono-num text-white outline-none focus:border-emerald-400"
                />
              </div>
              <div>
                <label htmlFor="bw-kg" className="sr-only">Peso en kilogramos</label>
                <input
                  ref={weighInInputRef}
                  id="bw-kg"
                  type="number"
                  step="0.1"
                  placeholder="Ej. 89.6 kg"
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-mono-num text-white outline-none focus:border-emerald-400"
                />
              </div>
            </div>
            {weightError && (
              <p role="alert" className="text-xs text-rose-300">
                {weightError}
              </p>
            )}
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Registrar pesaje en ayunas
            </button>
          </form>

          <div className="space-y-1.5 pt-1">
            {bodyWeights.slice(0, 4).map((bw) => (
              <div
                key={bw.id}
                className="flex items-center justify-between text-xs py-1.5 border-b border-[#223047]/60 last:border-b-0"
              >
                <span className="font-mono-num text-slate-300">
                  {formatShortDateES(bw.date)} · <strong className="text-white">{bw.weightKg.toFixed(1)} kg</strong>
                </span>
                {bodyWeights.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void onDeleteWeight(bw.id)}
                    aria-label={`Eliminar pesaje del ${bw.date}`}
                    className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Right: Study Evolution Chart + Blocks A/B/C + Weakest Topics */}
        <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">
                Progreso de Estudio · Edupol BOE 2026
              </h2>
              <p className="text-xs text-slate-400">
                Evolución exclusiva de simulacros generales de 100 preguntas frente al corte ({studyState.cutoff.toFixed(2)}) y precisión por bloques
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Corte:</span>
              <button
                type="button"
                aria-label="Bajar nota de corte"
                onClick={() =>
                  onSetStudyCutoff(Math.max(1, Number((studyState.cutoff - 0.1).toFixed(2))))
                }
                className="w-7 h-7 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="font-mono-num text-xs font-bold text-amber-300 min-w-[40px] text-center">
                {studyState.cutoff.toFixed(2)}
              </span>
              <button
                type="button"
                aria-label="Subir nota de corte"
                onClick={() =>
                  onSetStudyCutoff(Math.min(10, Number((studyState.cutoff + 0.1).toFixed(2))))
                }
                className="w-7 h-7 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {studyPoints.length === 0 ? (
            <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-6 text-center text-xs text-slate-400">
              Realiza tu primer simulacro general de 100 preguntas en Estudio para visualizar aquí tu curva oficial frente al corte ({studyState.cutoff.toFixed(2)}). Los tests por temas no alteran esta media.
            </div>
          ) : (
            (() => {
              const left = 28;
              const right = 340;
              const top = 12;
              const bottom = 96;
              const cutoffY = bottom - (studyState.cutoff / 10) * (bottom - top);
              const coords = studyPoints.map((h, i) => {
                const x =
                  studyPoints.length === 1
                    ? (left + right) / 2
                    : left + (i / (studyPoints.length - 1)) * (right - left);
                const y = bottom - (Math.max(0, Math.min(10, h.score)) / 10) * (bottom - top);
                return { x, y, score: h.score };
              });
              return (
                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                  <svg viewBox="0 0 360 112" className="w-full h-32 block" aria-label="Gráfica progreso de estudio">
                    <line
                      x1={left}
                      y1={cutoffY}
                      x2={right}
                      y2={cutoffY}
                      stroke="#f59e0b"
                      strokeDasharray="4,3"
                      strokeWidth="1.4"
                    />
                    <text x="4" y={cutoffY + 3} fill="#fbbf24" fontSize="9" fontWeight="700">
                      {studyState.cutoff.toFixed(1)}
                    </text>
                    <text x="4" y={top + 4} fill="#64748b" fontSize="9">10</text>
                    <text x="8" y={bottom} fill="#64748b" fontSize="9">0</text>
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
                      <circle
                        key={idx}
                        cx={c.x}
                        cy={c.y}
                        r="4"
                        fill={c.score >= studyState.cutoff ? '#34d399' : '#f87171'}
                        stroke="#090e17"
                        strokeWidth="1.6"
                      />
                    ))}
                  </svg>
                </div>
              );
            })()
          )}

          {/* Block A/B/C Bars */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['A', 'B', 'C'] as StudyBlockId[]).map((b) => {
              const st = studyStats.blockAgg[b];
              const ans = st.c + st.w;
              const pct = ans > 0 ? Math.round((st.c / ans) * 100) : 0;
              return (
                <div key={b} className="rounded-xl bg-[#090e17] border border-[#223047] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">Bloque {b}</span>
                    <span className="font-mono-num font-bold text-sky-400">
                      {ans > 0 ? `${pct}%` : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
                    <div className="h-full bg-sky-400 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-[10px] text-slate-400 truncate">{BLOQUE_INFO[b].short}</p>
                </div>
              );
            })}
          </div>

          {studyStats.weakestTopics.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-xs font-bold text-amber-300">Temas con menor acierto</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {studyStats.weakestTopics.map((t) => (
                  <div
                    key={t.num}
                    className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-slate-200 truncate">
                      <strong>T{t.num}</strong> · {t.titulo}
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
      </div>

      {/* ADVANCED PHYSICAL ANALYTICS: 1000m TREND + WEEKLY LOAD + CLOUD SYNC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sky-400">
                <BarChart3 className="w-4 h-4" aria-hidden="true" />
                <h2 className="font-display text-2xl font-bold text-white">
                  Análisis Físico · Carrera, Carga y Estado Articular
                </h2>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Proyección al 1.000 m oficial, volumen semanal de las últimas 6 semanas y control post-entreno.
              </p>
            </div>
            {advancedAnalytics.recentCount > 0 && (
              <div className="flex items-center gap-2 text-[11px] font-mono-num">
                <span className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200">
                  RPE medio: <strong className="text-sky-300">{advancedAnalytics.avgRpeRecent}/10</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                  Hombro OK {advancedAnalytics.shoulderOk}/{advancedAnalytics.recentCount}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                  Lumbar OK {advancedAnalytics.lumbarOk}/{advancedAnalytics.recentCount}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1000m Projection Trend Chart */}
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-400 inline-flex items-center gap-1.5">
                  <Footprints className="w-3.5 h-3.5" /> Evolución Proyección 1.000 m
                </span>
                <span className="font-mono-num text-[11px] text-slate-400">
                  Meta &lt; {formatClock(profile.target1000mSec)}
                </span>
              </div>
              {advancedAnalytics.runTrend.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  Registra carreras para ver tu curva de proyección al 1.000 m.
                </div>
              ) : (
                (() => {
                  const pts = advancedAnalytics.runTrend;
                  const targetSec = profile.target1000mSec;
                  let minSec = Math.min(targetSec - 12, ...pts.map((p) => p.proj1000Sec - 8));
                  let maxSec = Math.max(targetSec + 25, ...pts.map((p) => p.proj1000Sec + 8));
                  minSec = Math.max(150, minSec);
                  const span = Math.max(20, maxSec - minSec);
                  const left = 36;
                  const right = 290;
                  const top = 12;
                  const bottom = 92;
                  // Lower time = better = HIGHER on chart (y closer to top)
                  const toY = (sec: number) => top + ((sec - minSec) / span) * (bottom - top);
                  const targetY = toY(targetSec);
                  const coords = pts.map((p, i) => {
                    const x =
                      pts.length === 1
                        ? (left + right) / 2
                        : left + (i / (pts.length - 1)) * (right - left);
                    return { x, y: toY(p.proj1000Sec), sec: p.proj1000Sec, date: p.date };
                  });
                  return (
                    <svg viewBox="0 0 306 112" className="w-full h-28 block" aria-label="Gráfica proyección 1000m">
                      <line
                        x1={left}
                        y1={targetY}
                        x2={right}
                        y2={targetY}
                        stroke="#10b981"
                        strokeDasharray="4,3"
                        strokeWidth="1.3"
                      />
                      <text x="2" y={targetY + 3} fill="#34d399" fontSize="8.5" fontWeight="700">
                        {formatClock(targetSec)}
                      </text>
                      <text x="2" y={bottom} fill="#64748b" fontSize="8.5">
                        {formatClock(Math.round(maxSec))}
                      </text>
                      {coords.length > 1 && (
                        <polyline
                          fill="none"
                          stroke="#34d399"
                          strokeWidth="2.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                        />
                      )}
                      {coords.map((c, idx) => (
                        <g key={idx}>
                          <circle
                            cx={c.x}
                            cy={c.y}
                            r="3.8"
                            fill={c.sec <= targetSec ? '#34d399' : '#38bdf8'}
                            stroke="#090e17"
                            strokeWidth="1.5"
                          />
                          {(idx === 0 || idx === coords.length - 1) && (
                            <text x={c.x} y="106" textAnchor="middle" fill="#94a3b8" fontSize="8.5">
                              {c.date.slice(5)}
                            </text>
                          )}
                        </g>
                      ))}
                    </svg>
                  );
                })()
              )}
            </div>

            {/* 6-Week Training Load Bar Chart */}
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-sky-400 inline-flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> Volumen Semanal (6 sem)
                </span>
                <span className="text-[10px] text-slate-400">Verde = km · Azul = Fuerza</span>
              </div>
              {(() => {
                const maxKm = Math.max(10, ...advancedAnalytics.weeklyLoad.map((w) => w.runKm));
                return (
                  <div className="grid grid-cols-6 gap-2 items-end h-28 pt-2">
                    {advancedAnalytics.weeklyLoad.map((w) => {
                      const kmH = Math.round((w.runKm / maxKm) * 100);
                      const strH = Math.min(100, w.strengthCount * 33);
                      return (
                        <div
                          key={w.key}
                          title={`Sem ${w.label}: ${w.runKm} km · ${w.strengthCount} fuerza · ${w.totalMin} min`}
                          className="flex flex-col items-center gap-1 h-full justify-end"
                        >
                          <span className="font-mono-num text-[9.5px] text-slate-300">
                            {w.runKm > 0 ? `${w.runKm}k` : w.strengthCount > 0 ? `${w.strengthCount}F` : '—'}
                          </span>
                          <div className="w-full flex items-end justify-center gap-1 h-16">
                            <div className="w-2.5 h-full rounded-sm bg-[#1a2538] flex items-end overflow-hidden">
                              <div
                                className="w-full bg-emerald-400 rounded-sm"
                                style={{ height: `${kmH}%` }}
                              />
                            </div>
                            <div className="w-2.5 h-full rounded-sm bg-[#1a2538] flex items-end overflow-hidden">
                              <div
                                className="w-full bg-sky-400 rounded-sm"
                                style={{ height: `${strH}%` }}
                              />
                            </div>
                          </div>
                          <span className="font-mono-num text-[9.5px] text-slate-400">{w.label}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        </section>

        <section className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-200">Sincronización Nube</h2>
            <span className="text-xs font-semibold text-emerald-400">
              {syncStatus === 'synced' ? 'Firebase en vivo' : 'Modo local'}
            </span>
          </div>
          <div className="font-mono-num text-2xl font-bold text-white">
            {todayLogs.length > 0 ? `+${todayKcalBurn} kcal hoy` : 'Sin sesión hoy aún'}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Horario, Entrenamiento, Nutrición y Estudio se sincronizan automáticamente con tu cuenta de Google.
          </p>
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="font-mono text-[11px] text-slate-400 truncate" title={FIREBASE_SHARED_INFO.projectId}>
              Proyecto: {FIREBASE_SHARED_INFO.projectId}
            </p>
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard
                    .writeText(FIREBASE_SHARED_INFO.projectId)
                    .then(() => onToast('ID de proyecto Firebase copiado'));
                }
              }}
              aria-label="Copiar ID de proyecto compartido"
              className="min-h-[30px] px-2 rounded-md bg-[#172234] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center gap-1 text-[11px] font-medium shrink-0 cursor-pointer"
            >
              <Copy className="w-3 h-3" /> Copiar
            </button>
          </div>
        </section>
      </div>

      {/* Bottom Controls: Ajustes, objetivos, copia de seguridad y vaciado de banco */}
      <section
        aria-label="Ajustes, objetivos y copia de seguridad"
        className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-lg font-bold text-white">
              Ajustes, objetivos y copia de seguridad
            </h2>
            <p className="text-xs text-slate-400">
              Ajusta tus metas del Plan CNP, descarga un respaldo completo en JSON o vacía el banco de preguntas ({studyQuestions.length} en banco).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingGoals((v) => !v)}
              className={`min-h-[42px] px-4 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                editingGoals
                  ? 'bg-sky-400 border-sky-400 text-slate-950'
                  : 'bg-[#090e17] border-sky-400/50 text-sky-300 hover:text-white'
              }`}
            >
              <Target className="w-4 h-4" />
              {editingGoals ? 'Cerrar objetivos' : 'Editar mis objetivos'}
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="min-h-[42px] px-4 rounded-xl bg-[#090e17] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-sky-400" /> Backup JSON
            </button>
            <button
              type="button"
              disabled={clearingBank}
              onClick={() => setClearBankStep((prev) => (prev === 0 ? 1 : 0))}
              className="min-h-[42px] px-4 rounded-xl bg-rose-500/12 border border-rose-500/45 hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" /> Vaciar banco de preguntas
            </button>
          </div>
        </div>

        {/* Double Confirmation Flow for Bank Wipe (no window.confirm) */}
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
                ¿Seguro que quieres borrar todas las <strong>{studyQuestions.length}</strong> preguntas del banco actual (localStorage, IndexedDB y Firebase)?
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
                Se eliminará todo el banco de preguntas y se reiniciará a 0 en local y en la nube. ¿Confirmar borrado definitivo?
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

        {/* Editable Goals Drawer (Used directly by KPIs + Gemini AI Coach) */}
        {editingGoals && (
          <form
            onSubmit={(e) => void handleSaveAllGoals(e)}
            className="rounded-xl bg-[#090e17] border border-sky-400/40 p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sky-400">
                <Pencil className="w-4 h-4" />
                <h3 className="font-display text-lg font-bold text-white">
                  Objetivos Editables Plan CNP
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">
                Gemini usa estos objetivos para personalizar tus consejos
              </span>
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
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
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
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label htmlFor="goal-pullups-target" className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Objetivo dominadas
                </label>
                <input
                  id="goal-pullups-target"
                  type="number"
                  min="1"
                  max="60"
                  value={gPullupsTarget}
                  onChange={(e) => setGPullupsTarget(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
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
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-emerald-400"
                />
              </div>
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
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-amber-400"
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
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label htmlFor="goal-cutoff" className="text-[11px] font-semibold text-slate-300 block mb-1">
                  Nota de corte Estudio
                </label>
                <input
                  id="goal-cutoff"
                  type="number"
                  step="0.05"
                  min="1"
                  max="10"
                  value={gStudyCutoff}
                  onChange={(e) => setGStudyCutoff(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={savingGoals}
                  className="w-full min-h-[40px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  {savingGoals ? 'Guardando...' : 'Guardar objetivos'}
                </button>
              </div>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};
