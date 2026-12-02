import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarCheck,
  Check,
  Copy,
  Download,
  Dumbbell,
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
  UserCheck,
  Utensils,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { MEDICAL_PROTOCOLS } from '../data/workouts';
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
  Modality,
  WorkoutLog,
} from '../types/training';
import type { ScheduleAdherenceMetrics } from '../utils/scheduleMetrics';
import {
  buildWorkoutSummaryText,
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
  autoWhatsAppPrompt: boolean;
  onToggleAutoWhatsAppPrompt: (enabled: boolean) => void;
  onPublishCoachNow: () => Promise<void>;
  onRegenerateCoachLink: () => Promise<void>;
  onShareDailySummaryWhatsApp: () => void;
  syncStatus: 'local' | 'syncing' | 'synced' | 'error';
  onUpdateProfile: (partial: Partial<Omit<AthleteProfile, 'userId' | 'updatedAt'>>) => Promise<void>;
  onSetStudyCutoff: (val: number) => void;
  onAddWeight: (weightKg: number, dateStr?: string, note?: string) => Promise<void>;
  onDeleteWeight: (id: string) => Promise<void>;
  onDeleteLog: (id: string) => Promise<void>;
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
  autoWhatsAppPrompt,
  onToggleAutoWhatsAppPrompt,
  onPublishCoachNow,
  onRegenerateCoachLink,
  onShareDailySummaryWhatsApp,
  syncStatus,
  onUpdateProfile,
  onSetStudyCutoff,
  onAddWeight,
  onDeleteWeight,
  onDeleteLog,
  onToast,
}) => {
  const [filter, setFilter] = useState<'all' | Modality>('all');
  const [weightDate, setWeightDate] = useState(getTodayISO());
  const [weightInput, setWeightInput] = useState('');
  const [weightError, setWeightError] = useState<string | null>(null);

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

  // Study (Edupol BOE 2026) metrics
  const studyStats = useMemo(() => {
    const count = studyHistory.length;
    const avg = count > 0 ? studyHistory.reduce((s, h) => s + h.score, 0) / count : 0;
    const best = count > 0 ? Math.max(...studyHistory.map((h) => h.score)) : 0;
    const aptos = studyHistory.filter((h) => h.score >= studyState.cutoff).length;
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
      count,
      avg,
      best,
      aptos,
      wrongCount,
      totalQuestions: studyQuestions.length,
      blockAgg,
      weakestTopics,
    };
  }, [studyHistory, studyQuestions, studyState.cutoff, studyState.qStats, studyState.wrongMap]);

  const filteredLogs = useMemo(
    () => (filter === 'all' ? logs : logs.filter((l) => l.modality === filter)),
    [logs, filter]
  );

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

  const chartPoints = useMemo(() => bodyWeights.slice(0, 12).reverse(), [bodyWeights]);
  const studyPoints = useMemo(() => studyHistory.slice(0, 15).reverse(), [studyHistory]);

  return (
    <div className="space-y-6">
      {/* Header + Editable Goals + Export */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-400">
            Centro Unificado · Entreno, Peso/Nutrición y Estudio BOE 2026
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white mt-1">
            Progreso Integral CNP
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setEditingGoals((v) => !v)}
            className={`min-h-[42px] px-4 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
              editingGoals
                ? 'bg-sky-400 border-sky-400 text-slate-950'
                : 'bg-[#111927] border-sky-400/50 text-sky-300 hover:text-white'
            }`}
          >
            <Target className="w-4 h-4" />
            {editingGoals ? 'Cerrar objetivos' : 'Editar mis objetivos'}
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[42px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4 text-sky-400" /> Backup JSON
          </button>
        </div>
      </div>

      {/* Editable Goals Drawer (Used directly by KPIs + Gemini AI Coach) */}
      {editingGoals && (
        <form
          onSubmit={(e) => void handleSaveAllGoals(e)}
          className="rounded-2xl bg-[#111927] border border-sky-400/50 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sky-400">
              <Pencil className="w-4 h-4" />
              <h2 className="font-display text-xl font-bold text-white">
                Objetivos Editables Plan CNP
              </h2>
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
                Objetivo dominadas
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
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 font-mono-num text-sm text-white outline-none focus:border-sky-400"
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
          <p className="text-xs text-slate-400">
            {bestRunStats.totalKm} km acumulados ({bestRunStats.runCount} carreras · {bestRunStats.strengthCount} fuerza)
          </p>
        </section>

        {/* Pillar 2: Peso & Nutrición */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400">
              <Utensils className="w-4 h-4" /> Peso & Nutrición
            </span>
            <span className="font-mono-num text-xs text-slate-400">
              Meta {profile.targetWeightKg.toFixed(1)} kg
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-slate-400">Peso actual</div>
              <div className="font-mono-num text-2xl font-bold text-white">
                {latestWeight.toFixed(1)} kg
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Hoy (kcal / P)</div>
              <div className="font-mono-num text-lg font-bold text-emerald-400 mt-1">
                {todayNutrition.eatenKcal} / {todayNutrition.eatenProt}g
              </div>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
            <div className="h-full rounded-full bg-emerald-400" style={{ width: `${weightPct}%` }} />
          </div>
          <p className="text-xs text-slate-400">
            {weightPct}% del objetivo de peso · Objetivo {profile.targetKcal} kcal · {profile.targetProteinG} g P
          </p>
        </section>

        {/* Pillar 3: Estudio BOE 2026 */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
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
              <div className="text-[11px] text-slate-400">Nota media</div>
              <div className="font-mono-num text-2xl font-bold text-white">
                {studyStats.count > 0 ? studyStats.avg.toFixed(2) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Banco / Fallos</div>
              <div className="font-mono-num text-lg font-bold text-sky-400 mt-1">
                {studyStats.totalQuestions} <span className="text-rose-400 text-xs">({studyStats.wrongCount} f.)</span>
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
            {studyStats.aptos}/{studyStats.count} simulacros aptos · Mejor nota:{' '}
            {studyStats.count > 0 ? studyStats.best.toFixed(2) : '—'}
          </p>
        </section>
      </div>

      {/* SCHEDULE ADHERENCE TRACKING: DAILY / WEEKLY / MONTHLY */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <CalendarCheck className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-white">
                Cumplimiento del Horario · Diario, Semanal y Mensual
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Se actualiza al instante con los botones «Hecho» y «No hecho» de tu horario en la pestaña HOY.
            </p>
          </div>
          <div className="text-xs font-mono-num font-bold text-sky-300 bg-[#090e17] border border-[#223047] px-3 py-1.5 rounded-xl self-start sm:self-auto">
            Racha actual: {scheduleMetrics.streakDays} {scheduleMetrics.streakDays === 1 ? 'día' : 'días'}
          </div>
        </div>

        {/* 3 Period Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-400">Diario (Hoy)</span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.daily.done}/{scheduleMetrics.daily.total} bloques
              </span>
            </div>
            <div className="font-mono-num text-3xl font-bold text-white">
              {scheduleMetrics.daily.pct}%
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-emerald-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.daily.pct}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              <span className="text-emerald-300">{scheduleMetrics.daily.done} hechos</span> ·{' '}
              <span className="text-rose-300">{scheduleMetrics.daily.missed} no hechos</span> ·{' '}
              {scheduleMetrics.daily.pending} pend.
            </div>
          </div>

          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-sky-400">Semanal (7 días)</span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.weekly.activeDays} días registrados
              </span>
            </div>
            <div className="font-mono-num text-3xl font-bold text-white">
              {scheduleMetrics.weekly.pct}%
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-sky-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.weekly.pct}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              <span className="text-emerald-300">{scheduleMetrics.weekly.done} hechos</span> ·{' '}
              <span className="text-rose-300">{scheduleMetrics.weekly.missed} no hechos</span> de{' '}
              {scheduleMetrics.weekly.total}
            </div>
          </div>

          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-amber-300">Mensual (30 días)</span>
              <span className="font-mono-num text-slate-400">
                {scheduleMetrics.monthly.activeDays} días activos
              </span>
            </div>
            <div className="font-mono-num text-3xl font-bold text-white">
              {scheduleMetrics.monthly.pct}%
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full bg-amber-400 rounded-full transition-all"
                style={{ width: `${scheduleMetrics.monthly.pct}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400">
              <span className="text-emerald-300">{scheduleMetrics.monthly.done} hechos</span> ·{' '}
              <span className="text-rose-300">{scheduleMetrics.monthly.missed} no hechos</span> de{' '}
              {scheduleMetrics.monthly.total}
            </div>
          </div>
        </div>

        {/* 7-Day Bar Breakdown + 30-Day Activity Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200">Últimos 7 días</span>
              <span className="text-[11px] text-slate-400">Verde = Hecho · Rojo = No hecho</span>
            </div>
            <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
              {scheduleMetrics.last7Days.map((day) => {
                const doneH = day.total > 0 ? Math.round((day.done / day.total) * 100) : 0;
                const missedH = day.total > 0 ? Math.round((day.missed / day.total) * 100) : 0;
                return (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.done} hechos, ${day.missed} no hechos (${day.pct}%)`}
                    className="flex flex-col items-center gap-1.5 h-full justify-end"
                  >
                    <span className="font-mono-num text-[10px] text-slate-400">
                      {day.total > 0 ? `${day.pct}%` : '—'}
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
                const hasData = day.done > 0 || day.missed > 0;
                const cellClass = !hasData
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

      {/* PERSONAL TRAINER PORTAL & WHATSAPP GROUP SHARING */}
      <section className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <UserCheck className="w-4 h-4" aria-hidden="true" />
              <h2 className="font-display text-2xl font-bold text-white">
                App Separada del Preparador & Grupo WhatsApp
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Comparte este enlace privado con tu preparador para que instale su propia vista en directo (solo lectura) y envía tus avances al grupo de WhatsApp con un toque.
            </p>
          </div>
          <button
            type="button"
            onClick={onShareDailySummaryWhatsApp}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            Enviar resumen hoy a WhatsApp
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-white">Enlace en vivo para tu Preparador</span>
              <span className="text-[11px] text-emerald-300">
                {coachLastPublishedAt ? `Sincronizado ${coachLastPublishedAt}` : 'Inicia sesión con Google para activar nube'}
              </span>
            </div>
            <div className="rounded-lg bg-[#111927] border border-[#223047] px-3 py-2 font-mono text-[11px] text-sky-300 break-all">
              {coachUrl}
            </div>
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
                className="min-h-[36px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Copiar enlace
              </button>
              <a
                href={coachUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400/50 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Abrir vista preparador
              </a>
              <button
                type="button"
                disabled={coachPublishing}
                onClick={() => {
                  void onPublishCoachNow().then(() =>
                    onToast('Panel del preparador actualizado en directo')
                  );
                }}
                className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${coachPublishing ? 'animate-spin' : ''}`} />
                Actualizar ahora
              </button>
              <button
                type="button"
                onClick={() => {
                  void onRegenerateCoachLink().then(() =>
                    onToast('Nuevo enlace privado generado para el preparador')
                  );
                }}
                className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-300 text-xs font-semibold cursor-pointer"
              >
                Regenerar código
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3 flex flex-col justify-between">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-white">
                  Aviso automático de WhatsApp al completar actividad
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  Al guardar un entrenamiento, terminar un test de Edupol o registrar tu peso del viernes, aparecerá un botón listo con el mensaje formateado para enviarlo al grupo de WhatsApp con tu preparador.
                </p>
              </div>
              <input
                type="checkbox"
                checked={autoWhatsAppPrompt}
                onChange={(e) => onToggleAutoWhatsAppPrompt(e.target.checked)}
                className="w-5 h-5 mt-0.5 accent-emerald-400 cursor-pointer shrink-0"
              />
            </label>
            <p className="text-[11px] text-slate-500">
              Privacidad: la vista del preparador solo incluye marcas deportivas, peso, cumplimiento del horario y notas de tests (sin correo ni datos personales).
            </p>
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
              Analiza en conjunto tu progreso de Entreno, Peso/Nutrición y Estudio frente a tus objetivos editables (respetando tu hombro derecho y lumbar McGill).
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
        <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
          <div className="flex items-baseline justify-between">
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

          {chartPoints.length > 0 && (() => {
            let minV = profile.targetWeightKg;
            let maxV = Math.max(91.5, latestWeight + 1);
            chartPoints.forEach((pt) => {
              if (pt.weightKg - 1 < minV) minV = pt.weightKg - 1;
              if (pt.weightKg + 1 > maxV) maxV = pt.weightKg + 1;
            });
            const span = Math.max(2, maxV - minV);
            const left = 34;
            const right = 286;
            const top = 14;
            const bottom = 92;
            const goalY = bottom - ((profile.targetWeightKg - minV) / span) * (bottom - top);
            const coords = chartPoints.map((pt, i) => {
              const x =
                chartPoints.length === 1
                  ? (left + right) / 2
                  : left + (i / (chartPoints.length - 1)) * (right - left);
              const y = bottom - ((pt.weightKg - minV) / span) * (bottom - top);
              return { x, y, date: pt.date, weight: pt.weightKg };
            });

            return (
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <svg viewBox="0 0 300 112" className="w-full h-28 block" aria-label="Gráfica evolución de peso">
                  <line
                    x1={left}
                    y1={goalY}
                    x2={right}
                    y2={goalY}
                    stroke="#10b981"
                    strokeOpacity="0.45"
                    strokeDasharray="4,3"
                    strokeWidth="1.2"
                  />
                  <text x="4" y={goalY + 3} fill="#10b981" fontSize="9" fontWeight="700">
                    {profile.targetWeightKg.toFixed(0)}kg
                  </text>
                  <text x="4" y={top + 4} fill="#64748b" fontSize="9">
                    {maxV.toFixed(0)}kg
                  </text>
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
                  {coords.map((c, idx) => (
                    <g key={idx}>
                      <circle cx={c.x} cy={c.y} r="4" fill="#10b981" stroke="#090e17" strokeWidth="1.8" />
                      {(idx === 0 || idx === coords.length - 1 || coords.length <= 5) && (
                        <text x={c.x} y="106" textAnchor="middle" fill="#94a3b8" fontSize="9">
                          {`${c.date.slice(8, 10)}/${c.date.slice(5, 7)}`}
                        </text>
                      )}
                    </g>
                  ))}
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
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">
                Progreso de Estudio · Edupol BOE 2026
              </h2>
              <p className="text-xs text-slate-400">
                Evolución de simulacros frente a tu nota de corte ({studyState.cutoff.toFixed(2)}) y precisión por bloques
              </p>
            </div>
            <span className="font-mono-num text-xs font-bold text-sky-400">
              {studyStats.totalQuestions} preguntas
            </span>
          </div>

          {studyPoints.length === 0 ? (
            <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-6 text-center text-xs text-slate-400">
              Realiza tu primer test o simulacro en la pestaña Estudio para visualizar aquí tu curva de notas frente al corte ({studyState.cutoff.toFixed(2)}).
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

      {/* Medical Protocols + Cloud Sync Info */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-amber-400" aria-hidden="true" />
            <h2 className="font-display text-2xl font-bold text-white">
              Historial Médico & Protocolos Obligatorios
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[MEDICAL_PROTOCOLS.shoulder, MEDICAL_PROTOCOLS.lumbar].map((proto) => (
              <div key={proto.title} className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <h3 className="text-xs font-bold text-white">{proto.title}</h3>
                  <span className="text-[11px] font-medium text-amber-300">{proto.status}</span>
                </div>
                <p className="text-[11px] text-slate-400">{proto.report}</p>
                <ul className="space-y-1 text-xs text-slate-300 leading-relaxed">
                  {proto.rules.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
              </div>
            ))}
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
            Horario, Entreno, Nutrición y Estudio se sincronizan automáticamente con tu cuenta de Google.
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

      {/* Full Training History */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">
              Histórico de Entrenamientos ({filteredLogs.length})
            </h2>
            <p className="text-xs text-slate-400">
              Todas tus sesiones de carrera, fuerza y recuperación sincronizadas.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'run', label: 'Carrera' },
                { id: 'strength', label: 'Fuerza' },
                { id: 'recovery', label: 'Piscina' },
              ] as Array<{ id: 'all' | Modality; label: string }>
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilter(btn.id)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  filter === btn.id
                    ? 'bg-[#1a273d] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[#223047]">
          {filteredLogs.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              No hay entrenamientos registrados en esta categoría todavía.
            </p>
          ) : (
            filteredLogs.map((log) => (
              <article key={log.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                    <span className="font-mono-num font-semibold text-slate-200">
                      {formatShortDateES(log.date)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-semibold ${
                        log.modality === 'run'
                          ? 'text-emerald-400'
                          : log.modality === 'strength'
                          ? 'text-sky-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {log.modality === 'run'
                        ? 'Carrera'
                        : log.modality === 'strength'
                        ? 'Fuerza'
                        : 'Recuperación'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{log.location}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">~{log.estimatedKcalBurn} kcal</span>
                  </div>

                  <h3 className="text-base font-bold text-white">{log.title}</h3>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-num text-slate-300">
                    {log.modality === 'run' && (
                      <>
                        <span className="text-emerald-400 font-semibold">
                          {log.distanceKm.toFixed(2)} km
                        </span>
                        <span>{log.durationMin} min</span>
                        {log.avgPaceSecPerKm > 0 && <span>{formatPace(log.avgPaceSecPerKm)}</span>}
                        {log.cadenceSpm > 0 && <span>{log.cadenceSpm} ppm</span>}
                        {log.avgHr > 0 && <span>{log.avgHr} lpm</span>}
                      </>
                    )}
                    {log.modality === 'strength' && (
                      <>
                        <span className="text-sky-400 font-semibold">
                          {log.pullupsTotal} dominadas
                        </span>
                        <span>{log.totalSets} series</span>
                        <span>{log.durationMin} min</span>
                      </>
                    )}
                    {log.modality === 'recovery' && <span>{log.durationMin} min</span>}
                    <span className="text-slate-400">RPE {log.effortRpe}/10</span>
                  </div>

                  {log.splits.length > 0 && (
                    <p className="text-xs font-mono-num text-slate-400">
                      Parciales: {log.splits.join(' – ')}
                    </p>
                  )}

                  {log.notes && (
                    <p className="text-xs text-slate-400 leading-relaxed">{log.notes}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const txt = buildWorkoutSummaryText(log);
                      if (navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(txt).then(() => onToast('Resumen copiado'));
                      }
                    }}
                    aria-label={`Copiar resumen de ${log.title}`}
                    className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void onDeleteLog(log.id);
                      onToast('Registro eliminado');
                    }}
                    aria-label={`Eliminar ${log.title}`}
                    className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
