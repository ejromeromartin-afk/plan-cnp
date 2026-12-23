import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  ChevronRight,
  Dumbbell,
  Footprints,
  RefreshCw,
  Scale,
  Shield,
  TrendingDown,
  Utensils,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  COACH_LOCAL_PREVIEW_PREFIX,
  type CoachSnapshotDoc,
  type CoachSnapshotTest,
} from '../hooks/useCoachSync';
import {
  classifyCoachExamReviewLoadResult,
  loadLocalExamReview,
  sanitizeCoachExamReviewDoc,
  type CoachExamReviewDoc,
  type CoachExamReviewItem,
  type CoachExamReviewLoadState,
} from '../utils/examReviewSnapshot';
import {
  answerChoiceToIndex,
  sanitizeA9StoredDetails,
  type BlankQuestionDetail,
  type FailedQuestionDetail,
  type TopicErrorSummary,
} from '../utils/answerSheetA9';
import {
  loadLocalSimulacroReport,
  type CoachSimulacroReportDoc,
} from '../utils/officialPdfSimulacros';
import {
  computeGeneralSimulacroStats,
  INTERNAL_COMPAT_CUTOFF,
  resolveCoachStudyDisplayStats,
  splitCoachTestsByExamType,
} from '../utils/studyStats';
import { formatClock, formatPace } from '../utils/trainingMath';
import { CoachExamReviewModal } from './CoachExamReviewModal';

function buildReviewDocFromSimulacroReport(
  report: CoachSimulacroReportDoc,
  test: CoachSnapshotTest,
  shareCode: string
): CoachExamReviewDoc {
  const items: CoachExamReviewItem[] = [];
  (report.failedQuestions ?? []).forEach((fq) => {
    items.push({
      n: fq.number,
      tema: fq.tema,
      bloque: 'TEORIA',
      enunciado: fq.stem || `Pregunta ${fq.number}`,
      optA: fq.options?.[0] || 'Opción A',
      optB: fq.options?.[1] || 'Opción B',
      optC: fq.options?.[2] || 'Opción C',
      correctIdx: Math.max(0, answerChoiceToIndex(fq.correctAnswer)) as 0 | 1 | 2,
      selectedIdx: answerChoiceToIndex(fq.userAnswer),
      isDuda: false,
      retro: '',
    });
  });
  (report.blankQuestions ?? []).forEach((bq) => {
    items.push({
      n: bq.number,
      tema: bq.tema,
      bloque: 'TEORIA',
      enunciado: bq.stem || `Pregunta ${bq.number}`,
      optA: 'Opción A',
      optB: 'Opción B',
      optC: 'Opción C',
      correctIdx: Math.max(0, answerChoiceToIndex(bq.correctAnswer)) as 0 | 1 | 2,
      selectedIdx: -1,
      isDuda: false,
      retro: '',
    });
  });
  items.sort((a, b) => a.n - b.n);

  return {
    examId: test.id || report.reportId,
    ownerId: report.ownerId || 'local_preview',
    shareCode,
    date: report.date || test.date,
    label: report.title || test.label,
    examType: test.examType,
    total: report.totalQuestions,
    correct: report.aciertos,
    wrong: report.fallos,
    blank: report.blancas,
    score: report.nota,
    scoreNoDudas: report.nota,
    dudaCount: 0,
    dudaRight: 0,
    dudaWrong: 0,
    timeSpent: 0,
    items,
    ...(report.answerSheetImage ? { answerSheetImage: report.answerSheetImage } : {}),
    ...(report.errorsByTopic && report.errorsByTopic.length > 0
      ? { errorsByTopic: report.errorsByTopic }
      : {}),
    reportId: report.reportId,
    ...(report.notes ? { notes: report.notes } : {}),
  };
}

interface CoachPortalViewProps {
  shareCode: string;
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

  // Interactive full exam review modal state
  const [selectedExam, setSelectedExam] = useState<CoachSnapshotTest | null>(null);
  const [examReviewDoc, setExamReviewDoc] = useState<CoachExamReviewDoc | null>(null);
  const [examReviewLoading, setExamReviewLoading] = useState(false);
  const [examReviewState, setExamReviewState] = useState<CoachExamReviewLoadState>('ready');

  const handleOpenExamReview = useCallback(
    async (test: CoachSnapshotTest) => {
      setSelectedExam(test);
      setExamReviewDoc(null);
      setExamReviewState('ready');

      const examId = test.id?.trim();
      if (!examId) {
        setExamReviewLoading(false);
        setExamReviewState('historical_summary');
        return;
      }

      // Check local cache first for instant same-browser preview / offline resilience
      const localDoc = loadLocalExamReview(examId);
      if (localDoc) {
        setExamReviewDoc(localDoc);
        setExamReviewLoading(false);
      } else {
        setExamReviewLoading(true);
      }

      let remoteDoc: CoachExamReviewDoc | null = null;
      let fetchFailed = false;
      try {
        const snap = await getDoc(doc(db, 'coachSnapshots', shareCode, 'examReviews', examId));
        if (snap.exists()) {
          remoteDoc = sanitizeCoachExamReviewDoc(snap.data());
        }
      } catch {
        fetchFailed = true;
      }

      // Fallback for paper simulacros linked via reportId
      if (!remoteDoc && !localDoc && test.reportId) {
        const localRep = loadLocalSimulacroReport(test.reportId);
        if (localRep) {
          remoteDoc = buildReviewDocFromSimulacroReport(localRep, test, shareCode);
        } else {
          try {
            const repSnap = await getDoc(doc(db, 'coachSimulacroReports', test.reportId));
            if (repSnap.exists()) {
              const d = repSnap.data() as Record<string, unknown>;
              const a9 = sanitizeA9StoredDetails({
                answerSheetImage:
                  typeof d.answerSheetImage === 'string' ? d.answerSheetImage : undefined,
                failedQuestions: Array.isArray(d.failedQuestions)
                  ? (d.failedQuestions as FailedQuestionDetail[])
                  : undefined,
                blankQuestions: Array.isArray(d.blankQuestions)
                  ? (d.blankQuestions as BlankQuestionDetail[])
                  : undefined,
                errorsByTopic: Array.isArray(d.errorsByTopic)
                  ? (d.errorsByTopic as TopicErrorSummary[])
                  : undefined,
              });
              const repDoc: CoachSimulacroReportDoc = {
                reportId: test.reportId,
                ownerId: String(d.ownerId || ''),
                athleteName: String(d.athleteName || 'Opositor CNP'),
                title: String(d.title || test.label),
                date: String(d.date || test.date),
                model: d.model === 'B' || d.model === 'PAPEL' ? d.model : 'A',
                totalQuestions: Math.max(1, Math.round(Number(d.totalQuestions) || test.total)),
                aciertos: Math.max(0, Math.round(Number(d.aciertos) || test.correct)),
                fallos: Math.max(0, Math.round(Number(d.fallos) || (test.wrong ?? 0))),
                blancas: Math.max(0, Math.round(Number(d.blancas) || (test.blank ?? 0))),
                nota: Math.max(0, Math.min(10, Number(d.nota) || test.score)),
                notes: String(d.notes || ''),
                photos: [],
                ...(a9.answerSheetImage ? { answerSheetImage: a9.answerSheetImage } : {}),
                ...(a9.failedQuestions.length > 0 ? { failedQuestions: a9.failedQuestions } : {}),
                ...(a9.blankQuestions.length > 0 ? { blankQuestions: a9.blankQuestions } : {}),
                ...(a9.errorsByTopic.length > 0 ? { errorsByTopic: a9.errorsByTopic } : {}),
              };
              remoteDoc = buildReviewDocFromSimulacroReport(repDoc, test, shareCode);
            }
          } catch {
            // Keep existing fetchFailed state
          }
        }
      }

      if (remoteDoc) {
        setExamReviewDoc(remoteDoc);
      }

      setExamReviewState(
        classifyCoachExamReviewLoadResult({
          hasLocalDoc: Boolean(localDoc),
          hasRemoteDoc: Boolean(remoteDoc),
          testHasFullReview: test.hasFullReview,
          fetchFailed,
        })
      );
      setExamReviewLoading(false);
    },
    [shareCode]
  );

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

  const derived = useMemo(() => {
    if (!snapshot) return null;
    const { simulacros100, topicTests } = splitCoachTestsByExamType(snapshot.recentTests);
    const simStats = computeGeneralSimulacroStats(simulacros100, INTERNAL_COMPAT_CUTOFF);
    const studyDisplay = resolveCoachStudyDisplayStats(snapshot);

    const simulacrosChrono = [...simulacros100].sort((a, b) =>
      String(a.date || '').localeCompare(String(b.date || ''))
    );
    const topicTestsChrono = [...topicTests].sort((a, b) =>
      String(a.date || '').localeCompare(String(b.date || ''))
    );

    const simAvgScore = simStats.avgScore;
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
      studyDisplay,
      simulacros100,
      simulacrosChrono,
      topicTests,
      topicTestsChrono,
      simAvgScore,
      topicAvgScore,
      weightsChrono,
      weightDelta,
      weightRemaining,
      runGapSec,
      pullupPct,
      kcalPct,
      protPct,
    };
  }, [snapshot]);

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

                <div
                  data-testid="coach-study-kpi-card"
                  className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-sky-300">
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="w-3.5 h-3.5" /> Estudio
                    </span>
                    <span
                      className={`font-mono-num text-[10px] font-bold ${
                        derived.studyDisplay.hasTests ? 'text-emerald-300' : 'text-slate-400'
                      }`}
                    >
                      {derived.studyDisplay.hasTests
                        ? `${derived.studyDisplay.testsCount} ${
                            derived.studyDisplay.testsCount === 1 ? 'TEST' : 'TESTS'
                          }`
                        : 'SIN TESTS'}
                    </span>
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-white">
                    {derived.studyDisplay.hasTests ? derived.studyDisplay.avgScore.toFixed(2) : '—'}{' '}
                    <span className="text-sm text-slate-400 font-normal">/ 10</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {derived.studyDisplay.testsCount}{' '}
                    {derived.studyDisplay.testsCount === 1 ? 'test' : 'tests'} · {snapshot.studyBankCount} preg.
                  </div>
                </div>
              </div>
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
                        ? `${derived.simulacros100.length} ${
                            derived.simulacros100.length === 1
                              ? 'simulacro oficial'
                              : 'simulacros oficiales'
                          } · Escala 0–10`
                        : 'Solo simulacros oficiales completos · Escala 0–10'}
                    </p>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-emerald-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg shrink-0">
                    {derived.simulacros100.length > 0
                      ? `Media ${derived.simAvgScore.toFixed(2)} / 10`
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
                                fill={c.score >= 5 ? '#34d399' : '#f87171'}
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
                      const isStrong = t.score >= 5;
                      const wrongCount =
                        typeof t.wrong === 'number'
                          ? t.wrong
                          : Math.max(0, t.total - t.correct - (t.blank ?? 0));
                      return (
                        <button
                          key={`sim_${t.id || t.date}_${i}`}
                          type="button"
                          data-testid={`coach-exam-row-${t.id || `sim_${i}`}`}
                          onClick={() => void handleOpenExamReview(t)}
                          className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[#090e17] transition-colors flex items-center justify-between gap-2 text-xs text-left cursor-pointer group"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white group-hover:text-emerald-300 transition-colors truncate">
                              {t.label}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono-num flex flex-wrap items-center gap-x-1.5">
                              <span>
                                {formatShortDate(t.date)} · {t.correct} ok · {wrongCount} fallos
                                {typeof t.dudaCount === 'number' && t.dudaCount > 0
                                  ? ` · ${t.dudaCount} ${t.dudaCount === 1 ? 'duda' : 'dudas'}`
                                  : ''}
                              </span>
                              <span className="text-slate-600">·</span>
                              <span
                                className={
                                  t.hasFullReview ? 'text-emerald-300 font-sans font-semibold' : 'text-slate-500 font-sans'
                                }
                              >
                                {t.hasFullReview ? 'Examen completo' : 'Resumen'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-mono-num font-bold px-2 py-0.5 rounded-md border ${
                                isStrong
                                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                  : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                              }`}
                            >
                              {t.score.toFixed(2)} / 10
                            </span>
                            <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-white transition-colors" />
                          </div>
                        </button>
                      );
                    })}
                    <p className="pt-2 text-[11px] text-slate-400">
                      Pulsa en cualquier simulacro para abrir el examen completo o su resumen analítico.
                    </p>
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
                        ? `${derived.topicTests.length} ${
                            derived.topicTests.length === 1
                              ? 'test parcial o por bloque'
                              : 'tests parciales o por bloque'
                          }`
                        : 'Solo tests parciales, por temas, bloques o fallos'}
                    </p>
                  </div>
                  <span className="font-mono-num text-xs font-bold text-sky-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg shrink-0">
                    {derived.topicTests.length > 0
                      ? `Media ${derived.topicAvgScore.toFixed(2)} / 10`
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
                      const wrongCount =
                        typeof t.wrong === 'number'
                          ? t.wrong
                          : Math.max(0, t.total - t.correct - (t.blank ?? 0));
                      return (
                        <button
                          key={`topic_${t.id || t.date}_${i}`}
                          type="button"
                          data-testid={`coach-exam-row-${t.id || `topic_${i}`}`}
                          onClick={() => void handleOpenExamReview(t)}
                          className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[#090e17] transition-colors flex items-center justify-between gap-2 text-xs text-left cursor-pointer group"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white group-hover:text-sky-300 transition-colors truncate">
                              {t.label}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono-num flex flex-wrap items-center gap-x-1.5">
                              <span>
                                {formatShortDate(t.date)} · {t.correct} ok · {wrongCount} fallos
                                {typeof t.dudaCount === 'number' && t.dudaCount > 0
                                  ? ` · ${t.dudaCount} ${t.dudaCount === 1 ? 'duda' : 'dudas'}`
                                  : ''}
                              </span>
                              <span className="text-slate-600">·</span>
                              <span
                                className={
                                  t.hasFullReview ? 'text-sky-300 font-sans font-semibold' : 'text-slate-500 font-sans'
                                }
                              >
                                {t.hasFullReview ? 'Examen completo' : 'Resumen'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono-num font-bold px-2 py-0.5 rounded-md border bg-sky-500/15 border-sky-500/35 text-sky-300">
                              {t.score.toFixed(2)} / 10
                            </span>
                            <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-white transition-colors" />
                          </div>
                        </button>
                      );
                    })}
                    <p className="pt-2 text-[11px] text-slate-400">
                      Pulsa en cualquier test para abrir las preguntas completas o su resumen analítico.
                    </p>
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
                    {snapshot.nutritionDisabled ? 'Peso Corporal' : 'Peso Corporal & Nutrición Hoy'}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Actual {snapshot.currentWeightKg.toFixed(1)} kg · Meta {snapshot.targetWeightKg.toFixed(1)} kg
                  </p>
                </div>
                <span className="font-mono-num text-xs font-bold text-emerald-300 bg-[#090e17] border border-[#223047] px-2.5 py-1 rounded-lg">
                  {snapshot.currentWeightKg.toFixed(1)} kg
                </span>
              </div>

              <div className={`grid grid-cols-1 ${snapshot.nutritionDisabled ? '' : 'lg:grid-cols-2'} gap-4 items-center`}>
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

                {/* Nutrition Kcal + Protein Dual Bars (hidden when Nutrition tab is powered off) */}
                {!snapshot.nutritionDisabled && (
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
                )}
              </div>
            </section>

            {/* Recent Workouts with Shoulder / Lumbar Safety Badges */}
            {(() => {
              const recentWorkouts = Array.isArray(snapshot.recentWorkouts)
                ? snapshot.recentWorkouts
                : [];
              return (
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-400">
                  <Activity className="w-4 h-4" />
                  <h2 className="font-display text-lg font-bold text-white">
                    Últimos entrenamientos & Estado Articular ({recentWorkouts.length})
                  </h2>
                </div>
                <CalendarCheck className="w-4 h-4 text-slate-500" />
              </div>

              {recentWorkouts.length === 0 ? (
                <p className="text-xs text-slate-400">Aún no hay entrenamientos registrados.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {recentWorkouts.map((w, idx) => {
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
              );
            })()}
          </>
        )}
      </main>

      <CoachExamReviewModal
        open={selectedExam !== null}
        summaryTest={selectedExam}
        reviewDoc={examReviewDoc}
        loading={examReviewLoading}
        loadState={examReviewState}
        onRetry={() => {
          if (selectedExam) void handleOpenExamReview(selectedExam);
        }}
        onClose={() => {
          setSelectedExam(null);
          setExamReviewDoc(null);
          setExamReviewState('ready');
        }}
      />
    </div>
  );
};
