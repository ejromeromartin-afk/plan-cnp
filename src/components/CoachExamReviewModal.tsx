import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  MinusCircle,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import type { CoachSnapshotTest } from '../hooks/useCoachSync';
import {
  computeExamReviewCounts,
  filterExamReviewItems,
  getExamReviewItemStatus,
  type CoachExamReviewDoc,
  type ExamReviewFilter,
} from '../utils/examReviewSnapshot';
import { formatClock } from '../utils/trainingMath';

interface CoachExamReviewModalProps {
  open: boolean;
  summaryTest: CoachSnapshotTest | null;
  reviewDoc: CoachExamReviewDoc | null;
  loading: boolean;
  error: string | null;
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
  error,
  onClose,
}) => {
  const [filter, setFilter] = useState<ExamReviewFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setFilter('all');
    setSearchQuery('');
  }, [open, summaryTest?.id, summaryTest?.date]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const counts = useMemo(
    () => (reviewDoc ? computeExamReviewCounts(reviewDoc.items) : null),
    [reviewDoc]
  );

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
      aria-label={`Revisión completa de ${title}`}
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

        {/* Filter Bar & Search (only when items exist) */}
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

        {/* Scrollable Question List */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3.5">
          {loading && (
            <div className="py-14 text-center space-y-2.5">
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
              <p className="text-sm text-slate-300">Cargando examen completo...</p>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 p-5 text-center space-y-2">
              <AlertCircle className="w-6 h-6 text-amber-300 mx-auto" />
              <p className="text-sm font-semibold text-amber-100">{error}</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Los exámenes nuevos que realice el opositor a partir de ahora se guardan completos pregunta a pregunta con respuestas, fallos y dudas.
              </p>
            </div>
          )}

          {!loading && !error && reviewDoc && visibleItems.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#223047] py-10 px-4 text-center text-sm text-slate-400">
              No hay preguntas que coincidan con este filtro.
            </div>
          )}

          {!loading &&
            !error &&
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
    </div>
  );
};
