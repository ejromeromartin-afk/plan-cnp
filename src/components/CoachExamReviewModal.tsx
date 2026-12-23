import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileWarning,
  HelpCircle,
  Info,
  Loader2,
  MinusCircle,
  RefreshCw,
  ScanLine,
  Search,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CoachSnapshotTest } from '../hooks/useCoachSync';
import {
  computeExamReviewCounts,
  computeHistoricalExamSummaryMetrics,
  filterExamReviewItems,
  getExamReviewItemStatus,
  type CoachExamReviewDoc,
  type CoachExamReviewLoadState,
  type CoachExamReviewTopicError,
  type ExamReviewFilter,
} from '../utils/examReviewSnapshot';
import { formatTopicShortLabel } from '../utils/answerSheetA9';
import { formatClock } from '../utils/trainingMath';

interface CoachExamReviewModalProps {
  open: boolean;
  summaryTest: CoachSnapshotTest | null;
  reviewDoc: CoachExamReviewDoc | null;
  loading: boolean;
  loadState: CoachExamReviewLoadState;
  onRetry?: () => void;
  onClose: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C'] as const;

function formatShortDate(rawDate: string): string {
  const s = String(rawDate || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return s.slice(0, 10) || '—';
}

export const CoachExamReviewModal: React.FC<CoachExamReviewModalProps> = ({
  open,
  summaryTest,
  reviewDoc,
  loading,
  loadState,
  onRetry,
  onClose,
}) => {
  const [filter, setFilter] = useState<ExamReviewFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [a9LightboxOpen, setA9LightboxOpen] = useState(false);
  const [a9LightboxZoomed, setA9LightboxZoomed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFilter('all');
    setSearchQuery('');
    setA9LightboxOpen(false);
    setA9LightboxZoomed(false);
  }, [open, summaryTest?.id, summaryTest?.date]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (a9LightboxOpen) {
          setA9LightboxOpen(false);
          setA9LightboxZoomed(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, a9LightboxOpen]);

  const counts = useMemo(
    () => (reviewDoc ? computeExamReviewCounts(reviewDoc.items) : null),
    [reviewDoc]
  );

  const derivedErrorsByTopic = useMemo<CoachExamReviewTopicError[]>(() => {
    if (!reviewDoc) return [];
    if (Array.isArray(reviewDoc.errorsByTopic) && reviewDoc.errorsByTopic.length > 0) {
      return [...reviewDoc.errorsByTopic].sort((a, b) => b.count - a.count);
    }
    const map = new Map<number | 'none', CoachExamReviewTopicError>();
    for (const item of reviewDoc.items) {
      if (getExamReviewItemStatus(item) !== 'wrong') continue;
      const key: number | 'none' = item.tema ?? 'none';
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.questionNumbers.push(item.n);
      } else {
        map.set(key, {
          tema: item.tema,
          label: formatTopicShortLabel(item.tema),
          count: 1,
          questionNumbers: [item.n],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return (a.tema ?? 999) - (b.tema ?? 999);
    });
  }, [reviewDoc]);

  const summaryMetrics = useMemo(() => {
    if (!summaryTest) return null;
    return computeHistoricalExamSummaryMetrics({
      total: reviewDoc?.total ?? summaryTest.total,
      correct: reviewDoc?.correct ?? summaryTest.correct,
      wrong: reviewDoc?.wrong ?? summaryTest.wrong,
      blank: reviewDoc?.blank ?? summaryTest.blank,
      score: reviewDoc?.score ?? summaryTest.score,
      scoreNoDudas: reviewDoc?.scoreNoDudas ?? summaryTest.scoreNoDudas,
      dudaCount: reviewDoc?.dudaCount ?? summaryTest.dudaCount,
      timeSpent: reviewDoc?.timeSpent ?? summaryTest.timeSpent,
      blockStats: summaryTest.blockStats,
    });
  }, [summaryTest, reviewDoc]);

  const visibleItems = useMemo(() => {
    if (!reviewDoc) return [];
    const byStatus = filterExamReviewItems(reviewDoc.items, filter);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((it) => {
      const temaStr = it.tema !== null ? `tema ${it.tema} t${it.tema}` : it.bloque.toLowerCase();
      return (
        it.enunciado.toLowerCase().includes(q) ||
        it.optA.toLowerCase().includes(q) ||
        it.optB.toLowerCase().includes(q) ||
        it.optC.toLowerCase().includes(q) ||
        it.retro.toLowerCase().includes(q) ||
        temaStr.includes(q)
      );
    });
  }, [reviewDoc, filter, searchQuery]);

  if (!open || !summaryTest) return null;

  const title = reviewDoc?.label || summaryTest.label;
  const dateStr = formatShortDate(reviewDoc?.date || summaryTest.date);
  const score = reviewDoc?.score ?? summaryTest.score;
  const scoreNoDudas = reviewDoc?.scoreNoDudas ?? summaryTest.scoreNoDudas;
  const correct = reviewDoc?.correct ?? summaryTest.correct;
  const wrong = reviewDoc?.wrong ?? summaryTest.wrong ?? Math.max(0, summaryTest.total - summaryTest.correct);
  const blank = reviewDoc?.blank ?? summaryTest.blank ?? 0;
  const dudaCount = reviewDoc?.dudaCount ?? summaryTest.dudaCount ?? 0;
  const dudaRight = reviewDoc?.dudaRight ?? summaryTest.dudaRight ?? 0;
  const dudaWrong = reviewDoc?.dudaWrong ?? summaryTest.dudaWrong ?? 0;
  const timeSpent = reviewDoc?.timeSpent ?? summaryTest.timeSpent ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Revisión de ${title}`}
      data-testid="coach-exam-review-modal"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-[#0d1421] border border-[#223047] flex flex-col overflow-hidden shadow-2xl">
        {/* Sticky Header */}
        <header className="px-4 sm:px-6 py-4 border-b border-[#223047] bg-[#111927] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-sky-400">
              <span>{summaryTest.examType === 'SIMULACRO_100' ? 'Simulacro 100 preguntas' : 'Test por temas'}</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-num text-slate-400">{dateStr}</span>
              {timeSpent > 0 && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="font-mono-num text-slate-400 inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    {formatClock(timeSpent)}
                  </span>
                </>
              )}
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white mt-0.5 break-words">
              {title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            data-testid="close-coach-exam-review-btn"
            aria-label="Cerrar revisión de examen"
            className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] hover:border-slate-500 text-slate-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Summary KPI Strip */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#223047] bg-[#0b111d] grid grid-cols-2 sm:grid-cols-5 gap-3 shrink-0">
          <div>
            <div className="text-[11px] text-slate-400">Nota final</div>
            <div
              className={`font-mono-num text-xl font-bold ${
                score >= 5 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {score.toFixed(2)} <span className="text-xs font-normal text-slate-400">/ 10</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Sin dudas</div>
            <div className="font-mono-num text-xl font-bold text-sky-300">
              {typeof scoreNoDudas === 'number' ? scoreNoDudas.toFixed(2) : '—'}
              <span className="text-xs font-normal text-slate-400"> / 10</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Aciertos / Fallos</div>
            <div className="font-mono-num text-base font-bold mt-0.5">
              <span className="text-emerald-400">{correct}</span>
              <span className="text-slate-500"> / </span>
              <span className="text-rose-400">{wrong}</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">En blanco</div>
            <div className="font-mono-num text-base font-bold text-slate-200 mt-0.5">{blank}</div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-[11px] text-slate-400">Dudas marcadas</div>
            <div className="font-mono-num text-base font-bold text-amber-300 mt-0.5">
              {dudaCount}
              {dudaCount > 0 && (
                <span className="text-[11px] font-normal text-slate-400 ml-1">
                  ({dudaRight} bien · {dudaWrong} mal)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Filter Bar & Search (only when full per-question items exist) */}
        {reviewDoc && counts && (
          <div className="px-4 sm:px-6 py-3 border-b border-[#223047] bg-[#0d1421] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar preguntas del examen">
              {(
                [
                  { id: 'all', label: 'Todas', count: counts.all, activeCls: 'bg-sky-400 text-slate-950' },
                  { id: 'wrong', label: 'Fallos', count: counts.wrong, activeCls: 'bg-rose-400 text-slate-950' },
                  { id: 'duda', label: 'Dudas', count: counts.duda, activeCls: 'bg-amber-400 text-slate-950' },
                  { id: 'blank', label: 'En blanco', count: counts.blank, activeCls: 'bg-slate-200 text-slate-950' },
                  { id: 'correct', label: 'Aciertos', count: counts.correct, activeCls: 'bg-emerald-400 text-slate-950' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab.id}
                  data-testid={`exam-review-filter-${tab.id}`}
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold font-mono-num transition-colors cursor-pointer ${
                    filter === tab.id
                      ? tab.activeCls
                      : 'bg-[#111927] border border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar pregunta o tema..."
                aria-label="Buscar pregunta o tema"
                className="w-full min-h-[34px] pl-8 pr-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
              />
            </div>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3.5">
          {loading && (
            <div className="py-14 text-center space-y-2.5">
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
              <p className="text-sm text-slate-300">Cargando examen completo...</p>
            </div>
          )}

          {/* Clean Analytical Summary for Historical Tests (before per-question storage) */}
          {!loading && !reviewDoc && loadState === 'historical_summary' && summaryMetrics && (
            <div data-testid="coach-historical-summary-view" className="space-y-4">
              {/* Segmented Accuracy Bar */}
              <div className="rounded-xl bg-[#111927] border border-[#223047] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
                    Distribución del examen ({summaryMetrics.total} preguntas)
                  </div>
                  <span className="font-mono-num text-xs font-bold text-emerald-300 shrink-0 whitespace-nowrap">
                    {summaryMetrics.correctPct}% acierto
                  </span>
                </div>

                <div className="h-3 rounded-full bg-[#090e17] border border-[#223047] overflow-hidden flex">
                  {summaryMetrics.correctPct > 0 && (
                    <div
                      className="h-full bg-emerald-400"
                      style={{ width: `${summaryMetrics.correctPct}%` }}
                      title={`Aciertos: ${summaryMetrics.correct} (${summaryMetrics.correctPct}%)`}
                    />
                  )}
                  {summaryMetrics.wrongPct > 0 && (
                    <div
                      className="h-full bg-rose-400"
                      style={{ width: `${summaryMetrics.wrongPct}%` }}
                      title={`Fallos: ${summaryMetrics.wrong} (${summaryMetrics.wrongPct}%)`}
                    />
                  )}
                  {summaryMetrics.blankPct > 0 && (
                    <div
                      className="h-full bg-slate-500"
                      style={{ width: `${summaryMetrics.blankPct}%` }}
                      title={`En blanco: ${summaryMetrics.blank} (${summaryMetrics.blankPct}%)`}
                    />
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs font-mono-num">
                  <div className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2">
                    <div className="text-[10.5px] text-slate-400 font-sans">Aciertos</div>
                    <div className="font-bold text-emerald-400 mt-0.5">
                      {summaryMetrics.correct}{' '}
                      <span className="text-[11px] font-normal text-slate-400">
                        ({summaryMetrics.correctPct}%)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2">
                    <div className="text-[10.5px] text-slate-400 font-sans">Fallos</div>
                    <div className="font-bold text-rose-400 mt-0.5">
                      {summaryMetrics.wrong}{' '}
                      <span className="text-[11px] font-normal text-slate-400">
                        ({summaryMetrics.wrongPct}%)
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2">
                    <div className="text-[10.5px] text-slate-400 font-sans">En blanco</div>
                    <div className="font-bold text-slate-200 mt-0.5">
                      {summaryMetrics.blank}{' '}
                      <span className="text-[11px] font-normal text-slate-400">
                        ({summaryMetrics.blankPct}%)
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Dudas Impact + Pace & Answering Strategy */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#111927] border border-[#223047] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-200 inline-flex items-center gap-1.5">
                      <HelpCircle className="w-3.5 h-3.5 text-amber-300" />
                      Impacto de las dudas
                    </span>
                    {summaryMetrics.dudaDelta !== null && (
                      <span
                        className={`font-mono-num text-xs font-bold ${
                          summaryMetrics.dudaDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {summaryMetrics.dudaDelta >= 0 ? '+' : ''}
                        {summaryMetrics.dudaDelta.toFixed(2)} pts
                      </span>
                    )}
                  </div>
                  {dudaCount > 0 ? (
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Marcó <span className="font-mono-num font-bold text-white">{dudaCount}</span>{' '}
                      {dudaCount === 1 ? 'duda' : 'dudas'} ({dudaRight} bien · {dudaWrong} mal).{' '}
                      {summaryMetrics.dudaDelta !== null && summaryMetrics.dudaDelta < 0
                        ? `Arriesgar en ${dudaCount === 1 ? 'esa duda' : 'esas dudas'} restó ${Math.abs(summaryMetrics.dudaDelta).toFixed(2)} puntos frente a ${dudaCount === 1 ? 'dejarla' : 'dejarlas'} en blanco.`
                        : summaryMetrics.dudaDelta !== null && summaryMetrics.dudaDelta > 0
                          ? `Arriesgar en ${dudaCount === 1 ? 'esa duda' : 'esas dudas'} sumó +${summaryMetrics.dudaDelta.toFixed(2)} puntos a la nota final.`
                          : 'El balance de las dudas fue neutro en la nota final.'}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-400 leading-relaxed">
                      No se marcaron preguntas como duda en este examen.
                    </p>
                  )}
                </div>

                <div className="rounded-xl bg-[#111927] border border-[#223047] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-200 inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-sky-400" />
                      Ritmo y estrategia
                    </span>
                    <span className="font-mono-num text-xs font-bold text-sky-300">
                      {summaryMetrics.answeredPct}% respondido
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {summaryMetrics.avgSecPerQuestion !== null ? (
                      <>
                        Ritmo medio de{' '}
                        <span className="font-mono-num font-bold text-white">
                          {summaryMetrics.avgSecPerQuestion} s
                        </span>{' '}
                        por pregunta ({formatClock(timeSpent)} en total).
                      </>
                    ) : (
                      <>
                        Respondidas{' '}
                        <span className="font-mono-num font-bold text-white">
                          {summaryMetrics.correct + summaryMetrics.wrong}
                        </span>{' '}
                        de {summaryMetrics.total} preguntas.
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/* Optional Per-Block Breakdown (when blockStats present) */}
              {summaryMetrics.blocks.length > 0 && (
                <div className="rounded-xl bg-[#111927] border border-[#223047] p-4 space-y-3">
                  <div className="text-xs font-bold text-slate-200">Desglose por bloques</div>
                  <div className="space-y-2.5">
                    {summaryMetrics.blocks.map((b) => (
                      <div key={b.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-300 truncate">{b.label}</span>
                          <span className="font-mono-num text-slate-300 shrink-0">
                            <span className="text-emerald-400 font-bold">{b.correct}</span> ok ·{' '}
                            <span className="text-rose-400 font-bold">{b.wrong}</span> fallos
                            {b.blank > 0 ? ` · ${b.blank} bl.` : ''} ({b.accuracyPct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#090e17] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-sky-400"
                            style={{ width: `${b.accuracyPct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Discreet Neutral Info Footer (never a scary error box) */}
              <div className="rounded-xl bg-[#0b111d] border border-[#223047] px-4 py-3 flex items-start gap-2.5 text-xs text-slate-400">
                <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed">
                  Test guardado antes de activar el registro pregunta a pregunta, por lo que solo conserva este resumen analítico. Los exámenes nuevos ya muestran todas las preguntas, opciones elegidas, fallos y dudas automáticamente.
                </p>
              </div>
            </div>
          )}

          {/* Genuine Retryable Sync / Network State (only when full review was expected) */}
          {!loading && !reviewDoc && (loadState === 'pending_sync' || loadState === 'network_error') && (
            <div
              data-testid="coach-exam-review-retry-panel"
              className="rounded-xl bg-[#111927] border border-[#223047] p-6 text-center space-y-3"
            >
              <AlertCircle className="w-6 h-6 text-sky-400 mx-auto" />
              <p className="text-sm font-semibold text-white">
                {loadState === 'network_error'
                  ? 'No se pudo descargar el examen completo en este momento.'
                  : 'El detalle pregunta a pregunta de este examen aún se está subiendo a la nube.'}
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {loadState === 'network_error'
                  ? 'Comprueba tu conexión a internet y vuelve a intentarlo.'
                  : 'Espera unos segundos y pulsa Reintentar para cargar todas las preguntas, fallos y dudas.'}
              </p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  data-testid="retry-coach-exam-review-btn"
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reintentar
                </button>
              )}
            </div>
          )}

          {/* Hoja A9 Photo + Top Failed Topics + Notes (when available on reviewDoc) */}
          {!loading && reviewDoc && (reviewDoc.answerSheetImage || derivedErrorsByTopic.length > 0 || reviewDoc.notes) && (
            <div className="space-y-3">
              {reviewDoc.answerSheetImage && (
                <div
                  data-testid="coach-modal-hoja-a9-block"
                  className="rounded-xl bg-[#111927] border border-sky-500/35 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300">
                      <ScanLine className="w-3.5 h-3.5 shrink-0" />
                      Foto de la Hoja A9 entregada
                    </span>
                    <span className="text-[11px] text-slate-400">Toca para ampliar</span>
                  </div>
                  <button
                    type="button"
                    data-testid="coach-modal-hoja-a9-thumb"
                    onClick={() => {
                      setA9LightboxOpen(true);
                      setA9LightboxZoomed(false);
                    }}
                    className="group relative inline-block overflow-hidden rounded-lg border border-[#2a3c58] bg-[#090e17] hover:border-sky-400 transition-colors cursor-pointer"
                  >
                    <img
                      src={reviewDoc.answerSheetImage}
                      alt="Foto de la Hoja A9 entregada"
                      className="max-h-48 w-auto object-contain"
                    />
                    <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/80 px-2 py-1 text-[11px] font-semibold text-white">
                      <ZoomIn className="w-3 h-3 text-sky-400" />
                      Ampliar
                    </span>
                  </button>
                </div>
              )}

              {derivedErrorsByTopic.length > 0 && (
                <div
                  data-testid="coach-modal-errors-by-topic"
                  className="rounded-xl bg-[#111927] border border-[#223047] p-3.5 space-y-2"
                >
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-300">
                    <FileWarning className="w-3.5 h-3.5 shrink-0" />
                    Temas con más fallos
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {derivedErrorsByTopic.map((topic) => (
                      <span
                        key={String(topic.tema ?? 'none')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px]"
                      >
                        <span className="font-semibold text-rose-100">{topic.label}</span>
                        <span className="font-mono-num font-bold text-rose-300">
                          {topic.count} {topic.count === 1 ? 'fallo' : 'fallos'}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {reviewDoc.notes && (
                <div className="rounded-xl bg-[#111927] border border-[#223047] p-3.5 space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300">
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    Observaciones del opositor
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {reviewDoc.notes}
                  </p>
                </div>
              )}
            </div>
          )}

          {!loading && reviewDoc && visibleItems.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#223047] py-10 px-4 text-center text-sm text-slate-400">
              No hay preguntas que coincidan con este filtro.
            </div>
          )}

          {!loading &&
            reviewDoc &&
            visibleItems.map((item) => {
              const status = getExamReviewItemStatus(item);
              const options = [item.optA, item.optB, item.optC];
              const borderTone =
                status === 'wrong'
                  ? 'border-rose-500/40'
                  : status === 'correct'
                    ? 'border-emerald-500/30'
                    : 'border-[#223047]';

              return (
                <article
                  key={`q_${item.n}`}
                  data-testid={`exam-review-question-${item.n}`}
                  className={`rounded-xl bg-[#111927] border p-4 space-y-3 ${borderTone}`}
                >
                  {/* Question Meta Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num font-bold text-slate-200">#{item.n}</span>
                      <span className="text-slate-400">
                        {item.tema !== null ? `Tema ${item.tema}` : item.bloque}
                      </span>
                      {item.isDuda && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                          <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          Duda
                        </span>
                      )}
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                        status === 'correct'
                          ? 'text-emerald-300'
                          : status === 'wrong'
                            ? 'text-rose-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {status === 'correct' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Acierto
                        </>
                      ) : status === 'wrong' ? (
                        <>
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" /> Fallo
                        </>
                      ) : (
                        <>
                          <MinusCircle className="w-3.5 h-3.5" aria-hidden="true" /> En blanco
                        </>
                      )}
                    </span>
                  </div>

                  {/* Stem */}
                  <p className="text-sm text-white leading-relaxed font-medium">{item.enunciado}</p>

                  {/* 3 Options */}
                  <div className="space-y-1.5">
                    {options.map((text, idx) => {
                      const isCorrect = idx === item.correctIdx;
                      const isChosen = idx === item.selectedIdx;
                      let rowCls = 'bg-[#090e17] border-[#223047] text-slate-300';
                      let tag: string | null = null;
                      let tagCls = '';

                      if (isCorrect && isChosen) {
                        rowCls = 'bg-emerald-500/15 border-emerald-400/55 text-emerald-100';
                        tag = 'Elegida · Correcta';
                        tagCls = 'text-emerald-300';
                      } else if (isCorrect) {
                        rowCls = 'bg-emerald-500/10 border-emerald-400/40 text-emerald-100';
                        tag = 'Correcta';
                        tagCls = 'text-emerald-300';
                      } else if (isChosen) {
                        rowCls = 'bg-rose-500/15 border-rose-400/55 text-rose-100';
                        tag = 'Elegida (fallo)';
                        tagCls = 'text-rose-300';
                      }

                      return (
                        <div
                          key={idx}
                          className={`rounded-lg border px-3 py-2 text-xs flex items-start justify-between gap-2 ${rowCls}`}
                        >
                          <div className="min-w-0 leading-relaxed">
                            <span className="font-mono-num font-bold mr-1.5">
                              {OPTION_LETTERS[idx]})
                            </span>
                            <span>{text}</span>
                          </div>
                          {tag && (
                            <span className={`text-[10.5px] font-bold shrink-0 whitespace-nowrap ${tagCls}`}>
                              {tag}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Retroalimentación */}
                  {item.retro && (
                    <div className="pt-2 border-t border-[#1e293b] text-xs text-slate-300 leading-relaxed">
                      <span className="font-semibold text-sky-300">Explicación: </span>
                      {item.retro}
                    </div>
                  )}
                </article>
              );
            })}
        </div>
      </div>

      {/* Fullscreen Lightbox for Hoja A9 */}
      {a9LightboxOpen && reviewDoc?.answerSheetImage && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-black/95 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Hoja A9 ampliada"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setA9LightboxOpen(false);
              setA9LightboxZoomed(false);
            }
          }}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">
              Foto de la Hoja A9 entregada · {title}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setA9LightboxZoomed((z) => !z)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 cursor-pointer"
              >
                {a9LightboxZoomed ? (
                  <ZoomOut className="h-3.5 w-3.5" />
                ) : (
                  <ZoomIn className="h-3.5 w-3.5" />
                )}
                {a9LightboxZoomed ? 'Ajustar' : 'Ampliar 2x'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setA9LightboxOpen(false);
                  setA9LightboxZoomed(false);
                }}
                aria-label="Cerrar Hoja A9"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-auto">
            <img
              src={reviewDoc.answerSheetImage}
              alt="Hoja A9 ampliada"
              onClick={() => setA9LightboxZoomed((z) => !z)}
              className={`rounded-lg transition-transform duration-200 cursor-zoom-in ${
                a9LightboxZoomed
                  ? 'max-h-none w-auto scale-125 sm:scale-150 cursor-zoom-out'
                  : 'max-h-[82vh] max-w-full object-contain'
              }`}
            />
          </div>
        </div>
      )}
    </div>
  );
};
