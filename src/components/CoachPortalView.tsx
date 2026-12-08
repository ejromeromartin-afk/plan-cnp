import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  Check,
  Dumbbell,
  Footprints,
  Minus,
  Plus,
  RefreshCw,
  Scale,
  Shield,
  SlidersHorizontal,
  TrendingDown,
  Utensils,
} from 'lucide-react';
import {
  auth,
  db,
  isFirestoreQuotaPaused,
  raceWithFirestoreQuotaPause,
} from '../lib/firebase';
import {
  COACH_LOCAL_PREVIEW_PREFIX,
  type CoachSnapshotDoc,
} from '../hooks/useCoachSync';
import {
  computeGeneralSimulacroStats,
  splitCoachTestsByExamType,
} from '../utils/studyStats';
import { formatClock, formatPace } from '../utils/trainingMath';

interface CoachPortalViewProps {
  shareCode: string;
}

const COACH_CUTOFF_STORAGE_PREFIX = 'plan_cnp_coach_cutoff_v1_';

function loadLocalCoachCutoff(shareCode: string): number | null {
  try {
    const raw = window.localStorage.getItem(`${COACH_CUTOFF_STORAGE_PREFIX}${shareCode}`);
    if (!raw) return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n >= 1 && n <= 10 ? Number(n.toFixed(2)) : null;
  } catch {
    return null;
  }
}

function saveLocalCoachCutoff(shareCode: string, cutoff: number) {
  try {
    window.localStorage.setItem(`${COACH_CUTOFF_STORAGE_PREFIX}${shareCode}`, cutoff.toFixed(2));
  } catch {
    // Ignore storage quota issues
  }
}

function loadLocalPreviewSnapshot(shareCode: string): CoachSnapshotDoc | null {
  try {
    const raw = window.localStorage.getItem(`${COACH_LOCAL_PREVIEW_PREFIX}${shareCode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CoachSnapshotDoc;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.recentTests)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function formatShortDate(rawDate: string): string {
  const s = String(rawDate || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}`;
  return s.slice(0, 10) || '—';
}

function statusBadgeStyle(status?: string): { label: string; cls: string } {
  if (status === 'pain') {
    return { label: 'Dolor', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  }
  if (status === 'caution' || status === 'mild') {
    return { label: 'Molestia', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  }
  return { label: 'OK', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' };
}

function AdherenceRing({ label, pct, color }: { label: string; pct: number; color: string }) {
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  const r = 24;
  const circ = 2 * Math.PI * r;
  const dash = circ - (safePct / 100) * circ;
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl bg-[#090e17] border border-[#223047] px-2.5 py-2.5">
      <div className="relative w-14 h-14 flex items-center justify-center">
        <svg viewBox="0 0 60 60" className="w-14 h-14 -rotate-90" aria-hidden="true">
          <circle cx="30" cy="30" r={r} fill="none" stroke="#1a2538" strokeWidth="5.5" />
          <circle
            cx="30"
            cy="30"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="5.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dash}
          />
        </svg>
        <span className="absolute font-mono-num text-xs font-bold text-white">{safePct}%</span>
      </div>
      <span className="text-[10px] font-semibold text-slate-400">{label}</span>
    </div>
  );
}

export const CoachPortalView: React.FC<CoachPortalViewProps> = ({ shareCode }) => {
  const [snapshot, setSnapshot] = useState<CoachSnapshotDoc | null>(null);
  const [updatedLabel, setUpdatedLabel] = useState<string>('En directo');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive editable nota de corte (always live for the coach, and cloud-persisted when signed in as owner)
  const [cutoffOverride, setCutoffOverride] = useState<number | null>(() =>
    loadLocalCoachCutoff(shareCode)
  );
  const [cutoffInput, setCutoffInput] = useState<string>('');
  const [cutoffSavedNotice, setCutoffSavedNotice] = useState<string | null>(null);
  const [savingCutoff, setSavingCutoff] = useState(false);

  useEffect(() => {
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(shareCode)) {
      setError('El enlace del preparador no tiene un código válido.');
      setLoading(false);
      return;
    }

    const localFallback = loadLocalPreviewSnapshot(shareCode);
    if (localFallback) {
      setSnapshot(localFallback);
      setUpdatedLabel('Vista local');
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    const ref = doc(db, 'coachSnapshots', shareCode);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setLoading(false);
        if (!snap.exists()) {
          const cached = loadLocalPreviewSnapshot(shareCode);
          if (cached) {
            setSnapshot(cached);
            setUpdatedLabel('Vista local');
            setError(null);
            return;
          }
          setSnapshot(null);
          setError(
            'Aún no hay datos sincronizados para este código. Pide al opositor que inicie sesión con Google en su app Plan CNP y pulse «Actualizar ahora».'
          );
          return;
        }
        const data = snap.data() as CoachSnapshotDoc & {
          updatedAt?: { toDate?: () => Date };
        };
        setSnapshot(data);
        setError(null);
        setCutoffInput((prev) =>
          prev ? prev : String(loadLocalCoachCutoff(shareCode) ?? data.studyCutoff ?? 7.7)
        );
        if (data.updatedAt?.toDate) {
          setUpdatedLabel(
            data.updatedAt.toDate().toLocaleString('es-ES', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          );
        }
      },
      () => {
        setLoading(false);
        const cached = loadLocalPreviewSnapshot(shareCode);
        if (cached) {
          setSnapshot(cached);
          setUpdatedLabel('Vista local (sin conexión)');
          setError(null);
          return;
        }
        setError('No se pudo conectar en directo con el panel del opositor. Comprueba tu conexión.');
      }
    );

    return () => unsub();
  }, [shareCode]);

  const effectiveCutoff = useMemo(() => {
    if (cutoffOverride !== null) return cutoffOverride;
    return snapshot?.studyCutoff ?? 7.7;
  }, [cutoffOverride, snapshot?.studyCutoff]);

  useEffect(() => {
    if (snapshot && !cutoffInput) {
      setCutoffInput(effectiveCutoff.toFixed(2));
    }
  }, [snapshot, effectiveCutoff, cutoffInput]);

  const applyCutoffValue = async (rawVal: number) => {
    const clamped = Math.max(1, Math.min(10, Number(rawVal.toFixed(2))));
    setCutoffOverride(clamped);
    setCutoffInput(clamped.toFixed(2));
    saveLocalCoachCutoff(shareCode, clamped);

    const isOwner = Boolean(snapshot && auth.currentUser && auth.currentUser.uid === snapshot.ownerId);
    if (isOwner && snapshot && !isFirestoreQuotaPaused()) {
      setSavingCutoff(true);
      try {
        await raceWithFirestoreQuotaPause(
          updateDoc(doc(db, 'coachSnapshots', shareCode), {
            studyCutoff: clamped,
            updatedAt: serverTimestamp(),
          })
        );
        await raceWithFirestoreQuotaPause(
          updateDoc(doc(db, `users/${snapshot.ownerId}/studyState`, 'current'), {
            cutoff: clamped,
            updatedAt: serverTimestamp(),
          })
        ).catch(() => {
          // Ignore if studyState doc hasn't been created yet
        });
        setCutoffSavedNotice(`Nota de corte ${clamped.toFixed(2)} guardada en nube`);
      } catch {
        setCutoffSavedNotice(`Corte ${clamped.toFixed(2)} aplicado en este dispositivo`);
      } finally {
        setSavingCutoff(false);
      }
    } else {
      setCutoffSavedNotice(`Corte ${clamped.toFixed(2)} aplicado en la vista del preparador`);
    }
    window.setTimeout(() => setCutoffSavedNotice(null), 2600);
  };

  const handleCutoffFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(cutoffInput.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    void applyCutoffValue(parsed);
  };

  const derived = useMemo(() => {
    if (!snapshot) return null;
    const { simulacros100, topicTests } = splitCoachTestsByExamType(snapshot.recentTests);
    const simStats = computeGeneralSimulacroStats(simulacros100, effectiveCutoff);

    const simulacrosChrono = [...simulacros100].sort((a, b) =>
      String(a.date || '').localeCompare(String(b.date || ''))
    );
    const topicTestsChrono = [...topicTests].sort((a, b) =>
      String(a.date || '').localeCompare(String(b.date || ''))
    );

    const aptosCount = simStats.passedCount;
    const aptoPct =
      simStats.generalCount > 0
        ? Math.round((aptosCount / simStats.generalCount) * 100)
        : 0;
    const avgTests =
      simStats.generalCount > 0 ? simStats.avgScore : snapshot.studyAvgScore;
    const topicAvgScore =
      topicTests.length > 0
        ? Number(
            (topicTests.reduce((acc, t) => acc + t.score, 0) / topicTests.length).toFixed(2)
          )
        : 0;

    const weightsChrono = [...snapshot.recentWeights].reverse();
    const weightDelta =
      weightsChrono.length >= 2
        ? Number((weightsChrono[weightsChrono.length - 1].weightKg - weightsChrono[0].weightKg).toFixed(1))
        : 0;
    const weightRemaining = Math.max(
      0,
      Number((snapshot.currentWeightKg - snapshot.targetWeightKg).toFixed(1))
    );

    const runGapSec = snapshot.projected1000mSec - snapshot.target1000mSec;
    const pullupPct = Math.max(
      0,
      Math.min(100, Math.round((snapshot.currentPullupsMax / Math.max(1, snapshot.targetPullups)) * 100))
    );
    const kcalPct = Math.max(
      0,
      Math.min(100, Math.round((snapshot.todayKcal / Math.max(1, snapshot.targetKcal)) * 100))
    );
    const protPct = Math.max(
      0,
      Math.min(100, Math.round((snapshot.todayProt / Math.max(1, snapshot.targetProt)) * 100))
    );

    return {
      simulacros100,
      simulacrosChrono,
      topicTests,
      topicTestsChrono,
      topicAvgScore,
      aptosCount,
      aptoPct,
      avgTests,
      weightsChrono,
      weightDelta,
      weightRemaining,
      runGapSec,
      pullupPct,
      kcalPct,
      protPct,
    };
  }, [snapshot, effectiveCutoff]);

  return (
    <div className="min-h-screen bg-[#090e17] text-slate-100 pb-10">
      <header className="sticky top-0 z-30 border-b border-[#223047] bg-[#090e17]/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/cnp-logo-badge.png"
              alt="Escudo Policía Nacional"
              className="w-9 h-9 rounded-xl object-contain bg-[#1e3464] border border-sky-400/40 p-1 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display font-bold text-base sm:text-lg text-white leading-tight truncate">
                Plan CNP · Preparador
              </div>
              <div className="text-[11px] text-emerald-300 font-semibold truncate">
                Panel visual en directo · {updatedLabel}
              </div>
            </div>
          </div>

          <a
            href="/"
            className="min-h-[36px] px-3 rounded-xl bg-[#111927] border border-[#223047] hover:border-sky-400/50 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 shrink-0"
          >
            App Opositor
          </a>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {loading && (
          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-8 text-center space-y-2">
            <RefreshCw className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
            <p className="text-sm text-slate-300">Conectando con el progreso en directo...</p>
          </div>
        )}

        {!loading && error && (
          <div className="rounded-2xl bg-[#111927] border border-amber-400/40 p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2 text-amber-300">
              <Shield className="w-5 h-5" />
              <h1 className="font-display text-xl font-bold text-white">
                Panel visual del Preparador
              </h1>
            </div>
            <p className="text-sm text-amber-200 leading-relaxed">{error}</p>
            <p className="text-xs text-slate-400">
              Añade esta vista a la pantalla de inicio en tu móvil para consultar gráficas, marcas físicas, estado de hombro/lumbar y notas al instante.
            </p>
          </div>
        )}

        {!loading && snapshot && derived && (
          <>
            {/* Athlete Hero + 3 Adherence Rings (Mobile-First) */}
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                    Opositor Policía Nacional · Escala Básica
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
                    {snapshot.athleteName}
                  </h1>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Sincronizado en vivo · Última actualización: {updatedLabel}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2 shrink-0">
                  <AdherenceRing label="Hoy" pct={snapshot.scheduleDailyPct} color="#34d399" />
                  <AdherenceRing label="7 días" pct={snapshot.scheduleWeeklyPct} color="#38bdf8" />
                  <AdherenceRing label="30 días" pct={snapshot.scheduleMonthlyPct} color="#fbbf24" />
                </div>
              </div>

              {/* Quick 4-Metric Visual Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-400">
                    <span className="inline-flex items-center gap-1">
                      <Footprints className="w-3.5 h-3.5" /> 1.000 m
                    </span>
                    <span
                      className={`font-mono-num text-[10px] font-bold ${
                        derived.runGapSec <= 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {derived.runGapSec <= 0 ? 'EN META' : `+${derived.runGapSec}s`}
                    </span>
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {formatClock(snapshot.projected1000mSec)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Meta &lt; {formatClock(snapshot.target1000mSec)}
                  </div>
                </div>

                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-sky-400">
                    <span className="inline-flex items-center gap-1">
                      <Dumbbell className="w-3.5 h-3.5" /> Dominadas
                    </span>
                    <span className="font-mono-num text-[10px] font-bold text-sky-300">
                      {derived.pullupPct}%
                    </span>
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {snapshot.currentPullupsMax}
                    <span className="text-sm text-slate-400 font-normal">/{snapshot.targetPullups}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-400"
                      style={{ width: `${derived.pullupPct}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-amber-300">
                    <span className="inline-flex items-center gap-1">
                      <Scale className="w-3.5 h-3.5" /> Peso
                    </span>
                    {derived.weightDelta !== 0 && (
                      <span
                        className={`font-mono-num text-[10px] font-bold inline-flex items-center gap-0.5 ${
                          derived.weightDelta < 0 ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        <TrendingDown className="w-3 h-3" />
                        {derived.weightDelta > 0 ? `+${derived.weightDelta}` : derived.weightDelta} kg
                      </span>
                    )}
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {snapshot.currentWeightKg.toFixed(1)} kg
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Meta {snapshot.targetWeightKg.toFixed(1)} kg ({derived.weightRemaining > 0 ? `−${derived.weightRemaining} kg` : 'lograda'})
                  </div>
                </div>

                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-sky-300">
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="w-3.5 h-3.5" /> Estudio
                    </span>
                    <span
                      className={`font-mono-num text-[10px] font-bold ${
                        derived.avgTests >= effectiveCutoff ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {snapshot.studyTestsCount > 0
                        ? derived.avgTests >= effectiveCutoff
                          ? 'APTO'
                          : 'BAJO CORTE'
                        : 'SIN TESTS'}
                    </span>
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {snapshot.studyTestsCount > 0 ? derived.avgTests.toFixed(2) : '—'}
                    <span className="text-sm text-amber-300 font-normal">
                      /{effectiveCutoff.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {snapshot.studyTestsCount} tests · {snapshot.studyBankCount} preg.
                  </div>
                </div>
              </div>
            </section>

            {/* Editable Nota de Corte Control (Interactive for Coach) */}
            <section
              aria-label="Configurar nota de corte"
              className="rounded-2xl bg-[#111927] border border-amber-400/40 p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-amber-300">
                    <SlidersHorizontal className="w-4 h-4" />
                    <h2 className="font-display text-lg font-bold text-white">
                      Nota de corte editable · Simulador APTO
                    </h2>
                  </div>
                  <p className="text-xs text-slate-400">
                    Ajusta la nota de corte para recalcular al instante los aprobados y la línea de corte en las gráficas.
                  </p>
                </div>

                <form
                  onSubmit={handleCutoffFormSubmit}
                  className="flex flex-wrap items-center gap-2 shrink-0"
                >
                  <button
                    type="button"
                    aria-label="Bajar nota de corte 0.1"
                    onClick={() => void applyCutoffValue(effectiveCutoff - 0.1)}
                    className="w-10 h-10 rounded-xl bg-[#090e17] border border-[#223047] hover:border-amber-400/60 text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    id="coach-cutoff-input"
                    aria-label="Nota de corte"
                    type="number"
                    step="0.05"
                    min="1"
                    max="10"
                    value={cutoffInput}
                    onChange={(e) => setCutoffInput(e.target.value)}
                    className="w-20 min-h-[40px] rounded-xl bg-[#090e17] border border-amber-400/50 px-2.5 text-center font-mono-num text-sm font-bold text-amber-300 outline-none focus:border-amber-300"
                  />
                  <button
                    type="button"
                    aria-label="Subir nota de corte 0.1"
                    onClick={() => void applyCutoffValue(effectiveCutoff + 0.1)}
                    className="w-10 h-10 rounded-xl bg-[#090e17] border border-[#223047] hover:border-amber-400/60 text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <button
                    type="submit"
                    disabled={savingCutoff}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Aplicar corte
                  </button>
                </form>
              </div>

              {cutoffSavedNotice && (
                <div
                  role="status"
                  className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-3 py-2 text-xs text-emerald-300 font-medium"
                >
                  {cutoffSavedNotice}
                </div>
              )}
            </section>

            {/* Two Independent Study Charts: 100-Question Simulacros vs By-Topic Tests */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
              {/* Chart 1: Notas de Simulacros (100 preguntas) */}
              <section
                data-testid="coach-simulacros-chart"
                aria-label="Notas de Simulacros (100 preguntas)"
                className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" />
                      Notas de Simulacros (100 preguntas)
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      {derived.simulacros100.length > 0
                        ? `${derived.aptosCount}/${derived.simulacros100.length} aptos frente a corte ${effectiveCutoff.toFixed(2)} (${derived.aptoPct}%)`
                        : `Solo simulacros oficiales completos · Escala 0–10`}
                    </p>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-emerald-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg shrink-0">
                    {derived.simulacros100.length > 0
                      ? `Media ${derived.avgTests.toFixed(2)}`
                      : '0 sim.'}
                  </span>
                </div>

                {derived.simulacrosChrono.length === 0 ? (
                  <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-6 text-center space-y-1">
                    <p className="text-xs font-semibold text-slate-300">
                      Sin simulacros de 100 preguntas todavía
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Cuando el opositor complete simulacros generales de 100 preguntas aparecerá aquí su evolución sobre 10.
                    </p>
                  </div>
                ) : (
                  (() => {
                    const pts = derived.simulacrosChrono;
                    const left = 30;
                    const right = 342;
                    const top = 16;
                    const bottom = 108;
                    const cutoffY = bottom - (effectiveCutoff / 10) * (bottom - top);
                    const coords = pts.map((t, i) => {
                      const x =
                        pts.length === 1
                          ? (left + right) / 2
                          : left + (i / (pts.length - 1)) * (right - left);
                      const y =
                        bottom - (Math.max(0, Math.min(10, t.score)) / 10) * (bottom - top);
                      return { x, y, score: t.score, date: t.date, label: t.label };
                    });
                    const areaPath =
                      coords.length > 1
                        ? `M ${coords[0].x.toFixed(1)} ${bottom} ` +
                          coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ') +
                          ` L ${coords[coords.length - 1].x.toFixed(1)} ${bottom} Z`
                        : '';
                    return (
                      <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                        <svg
                          viewBox="0 0 360 132"
                          className="w-full h-36 block"
                          aria-label="Evolución cronológica de simulacros de 100 preguntas"
                        >
                          <defs>
                            <linearGradient id="coachSim100Fill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#34d399" stopOpacity="0.28" />
                              <stop offset="100%" stopColor="#34d399" stopOpacity="0.02" />
                            </linearGradient>
                          </defs>
                          <line x1={left} y1={top} x2={right} y2={top} stroke="#1e293b" strokeWidth="1" />
                          <line
                            x1={left}
                            y1={(top + bottom) / 2}
                            x2={right}
                            y2={(top + bottom) / 2}
                            stroke="#1e293b"
                            strokeWidth="1"
                            strokeDasharray="2,3"
                          />
                          <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#1e293b" strokeWidth="1" />
                          <line
                            x1={left}
                            y1={cutoffY}
                            x2={right}
                            y2={cutoffY}
                            stroke="#f59e0b"
                            strokeDasharray="4,3"
                            strokeWidth="1.5"
                          />
                          <text x="2" y={cutoffY + 3} fill="#fbbf24" fontSize="8.5" fontWeight="700">
                            {effectiveCutoff.toFixed(1)}
                          </text>
                          <text x="6" y={top + 4} fill="#64748b" fontSize="8.5">
                            10
                          </text>
                          <text x="10" y={(top + bottom) / 2 + 3} fill="#64748b" fontSize="8.5">
                            5
                          </text>
                          <text x="10" y={bottom + 2} fill="#64748b" fontSize="8.5">
                            0
                          </text>
                          {areaPath && <path d={areaPath} fill="url(#coachSim100Fill)" />}
                          {coords.length > 1 && (
                            <polyline
                              fill="none"
                              stroke="#34d399"
                              strokeWidth="2.4"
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
                                r="4.5"
                                fill={c.score >= effectiveCutoff ? '#34d399' : '#f87171'}
                                stroke="#090e17"
                                strokeWidth="1.8"
                              />
                              <text
                                x={c.x}
                                y={Math.max(12, c.y - 8)}
                                textAnchor="middle"
                                fill="#e2e8f0"
                                fontSize="8.5"
                                fontWeight="700"
                              >
                                {c.score.toFixed(2)}
                              </text>
                              <text
                                x={c.x}
                                y="124"
                                textAnchor="middle"
                                fill="#94a3b8"
                                fontSize="8"
                              >
                                {formatShortDate(c.date)}
                              </text>
                            </g>
                          ))}
                        </svg>
                      </div>
                    );
                  })()
                )}

                {derived.simulacros100.length > 0 && (
                  <div className="divide-y divide-[#223047]">
                    {derived.simulacros100.slice(0, 5).map((t, i) => {
                      const passed = t.score >= effectiveCutoff;
                      return (
                        <div
                          key={`sim_${t.date}_${i}`}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">{t.label}</div>
                            <div className="text-[11px] text-slate-400 font-mono-num">
                              {formatShortDate(t.date)} · {t.correct}/{t.total} aciertos
                            </div>
                          </div>
                          <span
                            className={`font-mono-num font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                              passed
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            {t.score.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Chart 2: Notas de Test (por temas) */}
              <section
                data-testid="coach-topic-tests-chart"
                aria-label="Notas de Test (por temas)"
                className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
                      Notas de Test (por temas)
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      {derived.topicTests.length > 0
                        ? `${derived.topicTests.length} test${derived.topicTests.length === 1 ? '' : 's'} parciales o por bloque`
                        : 'Solo tests parciales, por temas, bloques o fallos'}
                    </p>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-sky-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg shrink-0">
                    {derived.topicTests.length > 0
                      ? `Media ${derived.topicAvgScore.toFixed(2)}`
                      : '0 tests'}
                  </span>
                </div>

                {derived.topicTestsChrono.length === 0 ? (
                  <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-6 text-center space-y-1">
                    <p className="text-xs font-semibold text-slate-300">
                      Sin tests por temas todavía
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Aquí se mostrarán los resultados de tests por tema o bloque sin mezclarse con los simulacros de 100 preguntas.
                    </p>
                  </div>
                ) : (
                  (() => {
                    const pts = derived.topicTestsChrono;
                    const left = 30;
                    const right = 342;
                    const top = 16;
                    const bottom = 108;
                    const plotWidth = right - left;
                    const barSlot = plotWidth / Math.max(1, pts.length);
                    const barWidth = Math.min(34, Math.max(14, barSlot * 0.56));

                    return (
                      <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                        <svg
                          viewBox="0 0 360 132"
                          className="w-full h-36 block"
                          aria-label="Resultados de tests parciales y por temas"
                        >
                          <line x1={left} y1={top} x2={right} y2={top} stroke="#1e293b" strokeWidth="1" />
                          <line
                            x1={left}
                            y1={(top + bottom) / 2}
                            x2={right}
                            y2={(top + bottom) / 2}
                            stroke="#1e293b"
                            strokeWidth="1"
                            strokeDasharray="2,3"
                          />
                          <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#1e293b" strokeWidth="1" />
                          <text x="6" y={top + 4} fill="#64748b" fontSize="8.5">
                            10
                          </text>
                          <text x="10" y={(top + bottom) / 2 + 3} fill="#64748b" fontSize="8.5">
                            5
                          </text>
                          <text x="10" y={bottom + 2} fill="#64748b" fontSize="8.5">
                            0
                          </text>
                          {pts.map((t, idx) => {
                            const cx = left + barSlot * idx + barSlot / 2;
                            const clampedScore = Math.max(0, Math.min(10, t.score));
                            const h = Math.max(4, (clampedScore / 10) * (bottom - top));
                            const y = bottom - h;
                            const fill = clampedScore >= 7 ? '#38bdf8' : clampedScore >= 5 ? '#818cf8' : '#f87171';
                            return (
                              <g key={`topic_bar_${idx}`}>
                                <rect
                                  x={cx - barWidth / 2}
                                  y={y}
                                  width={barWidth}
                                  height={h}
                                  rx="4"
                                  fill={fill}
                                  fillOpacity="0.85"
                                />
                                <text
                                  x={cx}
                                  y={Math.max(12, y - 5)}
                                  textAnchor="middle"
                                  fill="#e2e8f0"
                                  fontSize="8.5"
                                  fontWeight="700"
                                >
                                  {t.score.toFixed(1)}
                                </text>
                                <text
                                  x={cx}
                                  y="124"
                                  textAnchor="middle"
                                  fill="#94a3b8"
                                  fontSize="8"
                                >
                                  {formatShortDate(t.date)}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    );
                  })()
                )}

                {derived.topicTests.length > 0 && (
                  <div className="divide-y divide-[#223047]">
                    {derived.topicTests.slice(0, 5).map((t, i) => {
                      const pct =
                        t.total > 0 ? Math.round((t.correct / t.total) * 100) : 0;
                      return (
                        <div
                          key={`topic_${t.date}_${i}`}
                          className="py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">{t.label}</div>
                            <div className="text-[11px] text-slate-400 font-mono-num">
                              {formatShortDate(t.date)} · {t.correct}/{t.total} ({pct}%)
                            </div>
                          </div>
                          <span className="font-mono-num font-bold px-2 py-0.5 rounded-md border shrink-0 bg-sky-500/15 border-sky-500/35 text-sky-300">
                            {t.score.toFixed(2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Weight SVG Chart + Nutrition Gauges */}
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                    <Scale className="w-4 h-4 text-amber-300" />
                    Peso Corporal & Nutrición Hoy
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Actual {snapshot.currentWeightKg.toFixed(1)} kg · Meta {snapshot.targetWeightKg.toFixed(1)} kg
                  </p>
                </div>
                <span className="font-mono-num text-xs font-bold text-emerald-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg">
                  {snapshot.currentWeightKg.toFixed(1)} kg
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
                {derived.weightsChrono.length > 0 ? (() => {
                  const pts = derived.weightsChrono;
                  let minV = snapshot.targetWeightKg - 0.5;
                  let maxV = Math.max(snapshot.currentWeightKg + 1, snapshot.targetWeightKg + 2);
                  pts.forEach((p) => {
                    if (p.weightKg - 0.8 < minV) minV = p.weightKg - 0.8;
                    if (p.weightKg + 0.8 > maxV) maxV = p.weightKg + 0.8;
                  });
                  const span = Math.max(2, maxV - minV);
                  const left = 36;
                  const right = 344;
                  const top = 14;
                  const bottom = 104;
                  const goalY = bottom - ((snapshot.targetWeightKg - minV) / span) * (bottom - top);
                  const coords = pts.map((p, i) => {
                    const x =
                      pts.length === 1
                        ? (left + right) / 2
                        : left + (i / (pts.length - 1)) * (right - left);
                    const y = bottom - ((p.weightKg - minV) / span) * (bottom - top);
                    return { x, y, w: p.weightKg, d: p.date };
                  });
                  return (
                    <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                      <svg viewBox="0 0 360 124" className="w-full h-32 block" aria-label="Gráfica peso opositor">
                        <line
                          x1={left}
                          y1={goalY}
                          x2={right}
                          y2={goalY}
                          stroke="#10b981"
                          strokeDasharray="4,3"
                          strokeWidth="1.4"
                        />
                        <text x="2" y={goalY + 3} fill="#34d399" fontSize="9" fontWeight="700">
                          {snapshot.targetWeightKg.toFixed(0)}kg
                        </text>
                        <text x="2" y={top + 4} fill="#64748b" fontSize="9">
                          {maxV.toFixed(0)}kg
                        </text>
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
                        {coords.map((c, idx) => (
                          <g key={idx}>
                            <circle cx={c.x} cy={c.y} r="4" fill="#fbbf24" stroke="#090e17" strokeWidth="1.8" />
                            {(idx === 0 || idx === coords.length - 1 || coords.length <= 5) && (
                              <text x={c.x} y="118" textAnchor="middle" fill="#94a3b8" fontSize="8.5">
                                {c.d.slice(5)}
                              </text>
                            )}
                          </g>
                        ))}
                      </svg>
                    </div>
                  );
                })() : (
                  <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-5 text-center text-xs text-slate-400">
                    Sin pesajes registrados todavía.
                  </div>
                )}

                {/* Nutrition Kcal + Protein Dual Bars */}
                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Utensils className="w-3.5 h-3.5 text-emerald-400" />
                    Ingesta de hoy
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono-num">
                      <span className="text-slate-400">Calorías</span>
                      <span className="text-white font-bold">
                        {snapshot.todayKcal} / {snapshot.targetKcal} kcal ({derived.kcalPct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#1a2538] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-400"
                        style={{ width: `${derived.kcalPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono-num">
                      <span className="text-slate-400">Proteína</span>
                      <span className="text-sky-300 font-bold">
                        {snapshot.todayProt} / {snapshot.targetProt} g ({derived.protPct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#1a2538] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-sky-400"
                        style={{ width: `${derived.protPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Recent Workouts with Shoulder / Lumbar Safety Badges */}
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-400">
                  <Activity className="w-4 h-4" />
                  <h2 className="font-display text-lg font-bold text-white">
                    Últimos entrenamientos & Estado Articular ({snapshot.recentWorkouts.length})
                  </h2>
                </div>
                <CalendarCheck className="w-4 h-4 text-slate-500" />
              </div>

              {snapshot.recentWorkouts.length === 0 ? (
                <p className="text-xs text-slate-400">Aún no hay entrenamientos registrados.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {snapshot.recentWorkouts.map((w, idx) => {
                    const sh = statusBadgeStyle(w.shoulderStatus);
                    const lu = statusBadgeStyle(w.lumbarStatus);
                    return (
                      <div
                        key={`${w.date}_${idx}`}
                        className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">{w.title}</div>
                            <div className="text-[11px] text-slate-400 font-mono-num">
                              {w.date} · {w.durationMin} min · RPE {w.effortRpe}/10
                            </div>
                          </div>
                          <div className="text-right font-mono-num text-xs font-bold shrink-0">
                            {w.modality === 'run' ? (
                              <span className="text-emerald-400">
                                {w.distanceKm} km · {w.avgPaceSecPerKm > 0 ? formatPace(w.avgPaceSecPerKm) : '—'}
                              </span>
                            ) : w.modality === 'strength' ? (
                              <span className="text-sky-400">{w.pullupsTotal} dom.</span>
                            ) : (
                              <span className="text-teal-300">Recup.</span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                          <span className={`px-2 py-0.5 rounded-md border ${sh.cls}`}>
                            Hombro: {sh.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border ${lu.cls}`}>
                            Lumbar: {lu.label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
