import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileWarning,
  Image as ImageIcon,
  Loader2,
  MinusCircle,
  ScanLine,
  Shield,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  formatTopicShortLabel,
  sanitizeA9StoredDetails,
  type BlankQuestionDetail,
  type FailedQuestionDetail,
  type TopicErrorSummary,
} from '../utils/answerSheetA9';
import {
  formatShortSpanishDate,
  loadLocalSimulacroReport,
  MAX_SIMULACRO_REPORT_PHOTOS,
  type CoachSimulacroReportDoc,
} from '../utils/officialPdfSimulacros';

interface CoachSimulacroReportViewProps {
  reportId: string;
}

interface GalleryItem {
  src: string;
  label: string;
}

const OPTION_LETTERS = ['A', 'B', 'C'] as const;

export const CoachSimulacroReportView: React.FC<CoachSimulacroReportViewProps> = ({
  reportId,
}) => {
  const [report, setReport] = useState<CoachSimulacroReportDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [detailTab, setDetailTab] = useState<'failed' | 'blank'>('failed');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    const load = async () => {
      try {
        const snap = await getDoc(doc(db, 'coachSimulacroReports', reportId));
        if (!active) return;
        if (snap.exists()) {
          const d = snap.data() as Record<string, unknown>;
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
          setReport({
            reportId: String(d.reportId || reportId),
            ownerId: String(d.ownerId || ''),
            athleteName: String(d.athleteName || 'Opositor CNP'),
            title: String(d.title || 'Simulacro Oficial CNP'),
            date: String(d.date || ''),
            model: d.model === 'B' || d.model === 'PAPEL' ? d.model : 'A',
            totalQuestions: Math.max(1, Math.round(Number(d.totalQuestions) || 100)),
            aciertos: Math.max(0, Math.round(Number(d.aciertos) || 0)),
            fallos: Math.max(0, Math.round(Number(d.fallos) || 0)),
            blancas: Math.max(0, Math.round(Number(d.blancas) || 0)),
            nota: Math.max(0, Math.min(10, Number(d.nota) || 0)),
            notes: String(d.notes || ''),
            photos: Array.isArray(d.photos)
              ? d.photos
                  .filter((p): p is string => typeof p === 'string' && p.startsWith('data:image/'))
                  .slice(0, MAX_SIMULACRO_REPORT_PHOTOS)
              : [],
            ...(a9.answerSheetImage ? { answerSheetImage: a9.answerSheetImage } : {}),
            ...(a9.failedQuestions.length > 0 ? { failedQuestions: a9.failedQuestions } : {}),
            ...(a9.blankQuestions.length > 0 ? { blankQuestions: a9.blankQuestions } : {}),
            ...(a9.errorsByTopic.length > 0 ? { errorsByTopic: a9.errorsByTopic } : {}),
          });
          setLoading(false);
          return;
        }
      } catch {
        // Fallback to local mirror if offline or viewing local preview
      }

      if (!active) return;
      const localFallback = loadLocalSimulacroReport(reportId);
      if (localFallback) {
        setReport(localFallback);
      } else {
        setErrorMsg(
          'No se ha encontrado este reporte de simulacro. Verifica que el enlace esté completo.'
        );
      }
      setLoading(false);
    };

    void load();
    return () => {
      active = false;
    };
  }, [reportId]);

  const galleryItems = useMemo<GalleryItem[]>(() => {
    if (!report) return [];
    const list: GalleryItem[] = [];
    if (report.answerSheetImage) {
      list.push({ src: report.answerSheetImage, label: 'Hoja A9 entregada' });
    }
    report.photos.forEach((src, i) => {
      if (src !== report.answerSheetImage) {
        list.push({ src, label: `Foto del examen ${i + 1}` });
      }
    });
    return list;
  }, [report]);

  useEffect(() => {
    if (lightboxIdx === null || galleryItems.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIdx(null);
        setZoomed(false);
      } else if (e.key === 'ArrowRight') {
        setLightboxIdx((prev) =>
          prev === null ? null : (prev + 1) % galleryItems.length
        );
        setZoomed(false);
      } else if (e.key === 'ArrowLeft') {
        setLightboxIdx((prev) =>
          prev === null
            ? null
            : (prev - 1 + galleryItems.length) % galleryItems.length
        );
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIdx, galleryItems.length]);

  const total = report ? Math.max(1, report.totalQuestions) : 100;
  const pctAciertos = report ? Math.min(100, (report.aciertos / total) * 100) : 0;
  const pctFallos = report ? Math.min(100 - pctAciertos, (report.fallos / total) * 100) : 0;
  const pctBlancas = Math.max(0, 100 - pctAciertos - pctFallos);

  const failedQuestions = report?.failedQuestions ?? [];
  const blankQuestions = report?.blankQuestions ?? [];
  const errorsByTopic = report?.errorsByTopic ?? [];
  const extraPhotos = report
    ? report.photos.filter((p) => p !== report.answerSheetImage)
    : [];

  return (
    <div className="min-h-screen bg-[#090e17] text-slate-100">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
        {/* Top Brand Bar */}
        <header className="mb-6 flex items-center justify-between gap-3 border-b border-[#1b273b] pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-500/30 bg-blue-500/10 text-blue-400">
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-400 truncate">
                Plan CNP · Preparador
              </p>
              <h1 className="truncate text-base sm:text-lg font-bold text-white">
                Reporte de Simulacro
              </h1>
            </div>
          </div>
          {report && (
            <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0 tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-slate-500" />
              <span>{formatShortSpanishDate(report.date)}</span>
            </div>
          )}
        </header>

        {loading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-[#1d2a3f] bg-[#0f1726] py-16 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
            <p className="mt-3 text-sm text-slate-400">Cargando reporte del simulacro...</p>
          </div>
        ) : errorMsg || !report ? (
          <div className="rounded-2xl border border-rose-500/30 bg-[#121a28] p-6 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-rose-400" />
            <h2 className="mt-3 text-base font-semibold text-white">Reporte no disponible</h2>
            <p className="mt-1.5 text-sm text-slate-400">
              {errorMsg || 'No se pudo cargar este simulacro.'}
            </p>
          </div>
        ) : (
          <main className="space-y-6">
            {/* Summary Card (NO nota de corte) */}
            <section
              data-testid="coach-report-summary-card"
              className="rounded-2xl border border-[#223047] bg-[#111927] p-5 sm:p-6"
            >
              <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-medium text-slate-400">
                    Opositor:{' '}
                    <span className="font-semibold text-slate-200">{report.athleteName}</span>
                    {' · '}
                    {report.model === 'PAPEL' ? 'Examen en papel' : `Modelo ${report.model}`}
                    {' · '}
                    <span className="tabular-nums">{report.totalQuestions} preguntas</span>
                  </p>
                  <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                    {report.title}
                  </h2>
                </div>

                {/* Big Nota over 10 */}
                <div className="flex items-baseline gap-1.5 rounded-xl border border-[#273854] bg-[#0b1220] px-5 py-3 tabular-nums self-start sm:self-auto">
                  <span className="text-4xl font-black tracking-tight text-white">
                    {report.nota.toFixed(2)}
                  </span>
                  <span className="text-sm font-semibold text-slate-400">/ 10</span>
                </div>
              </div>

              {/* Counts Grid */}
              <div className="mt-6 grid grid-cols-3 gap-3 border-t border-[#1e2c42] pt-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    Aciertos
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-white tabular-nums">
                    {report.aciertos}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
                    Fallos
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-white tabular-nums">
                    {report.fallos}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Blancas
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-slate-200 tabular-nums">
                    {report.blancas}
                  </p>
                </div>
              </div>

              {/* Segmented distribution bar */}
              <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[#1a2436] flex">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${pctAciertos}%` }}
                  title={`Aciertos: ${report.aciertos}`}
                />
                <div
                  className="h-full bg-rose-500 transition-all"
                  style={{ width: `${pctFallos}%` }}
                  title={`Fallos: ${report.fallos}`}
                />
                <div
                  className="h-full bg-slate-600 transition-all"
                  style={{ width: `${pctBlancas}%` }}
                  title={`Blancas: ${report.blancas}`}
                />
              </div>

              {/* Observations */}
              {report.notes && (
                <div className="mt-5 rounded-xl border border-[#223047] bg-[#0b1220] p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-300">
                    <ClipboardCheck className="h-4 w-4 shrink-0" />
                    Observaciones del opositor
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-200">
                    {report.notes}
                  </p>
                </div>
              )}
            </section>

            {/* Foto de la Hoja A9 entregada */}
            {report.answerSheetImage && (
              <section
                data-testid="coach-report-hoja-a9-section"
                className="rounded-2xl border border-sky-500/35 bg-[#111927] p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ScanLine className="h-4 w-4 shrink-0 text-sky-400" />
                    <h3 className="text-sm font-bold text-white">
                      Foto de la Hoja A9 entregada
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    Toca para ampliar a pantalla completa
                  </span>
                </div>

                <button
                  type="button"
                  data-testid="coach-report-hoja-a9-thumb"
                  onClick={() => {
                    setLightboxIdx(0);
                    setZoomed(false);
                  }}
                  className="group relative block w-full max-w-md overflow-hidden rounded-xl border border-[#2a3c58] bg-[#090e17] text-left transition-colors hover:border-sky-400 cursor-pointer"
                >
                  <img
                    src={report.answerSheetImage}
                    alt={`Hoja A9 entregada de ${report.title}`}
                    className="max-h-72 w-full object-contain bg-[#090e17] transition-transform duration-200 group-hover:scale-[1.01]"
                  />
                  <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-lg bg-black/80 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                    <ZoomIn className="h-3.5 w-3.5 text-sky-400" />
                    Ampliar Hoja A9
                  </span>
                </button>
              </section>
            )}

            {/* Temas con más fallos */}
            {errorsByTopic.length > 0 && (
              <section
                data-testid="coach-report-errors-by-topic"
                className="rounded-2xl border border-[#223047] bg-[#111927] p-5 sm:p-6 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <FileWarning className="h-4 w-4 shrink-0 text-rose-400" />
                  <h3 className="text-sm font-bold text-white">Temas con más fallos</h3>
                </div>
                <div className="flex flex-wrap gap-2">
                  {errorsByTopic.map((topic) => (
                    <div
                      key={String(topic.tema ?? 'none')}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs"
                    >
                      <span className="font-semibold text-rose-100">
                        {topic.label || formatTopicShortLabel(topic.tema)}
                      </span>
                      <span className="font-mono-num font-extrabold text-rose-300">
                        {topic.count} {topic.count === 1 ? 'fallo' : 'fallos'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Preguntas falladas & En blanco */}
            {(failedQuestions.length > 0 || blankQuestions.length > 0) && (
              <section
                data-testid="coach-report-questions-detail"
                className="rounded-2xl border border-[#223047] bg-[#111927] p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-bold text-white">
                    Detalle de preguntas para revisión
                  </h3>
                  <div className="flex items-center gap-1.5" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={detailTab === 'failed'}
                      data-testid="report-tab-failed"
                      onClick={() => setDetailTab('failed')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold font-mono-num transition-colors cursor-pointer ${
                        detailTab === 'failed'
                          ? 'bg-rose-400 text-slate-950'
                          : 'bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white'
                      }`}
                    >
                      Preguntas falladas ({failedQuestions.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={detailTab === 'blank'}
                      data-testid="report-tab-blank"
                      onClick={() => setDetailTab('blank')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold font-mono-num transition-colors cursor-pointer ${
                        detailTab === 'blank'
                          ? 'bg-slate-200 text-slate-950'
                          : 'bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white'
                      }`}
                    >
                      En blanco ({blankQuestions.length})
                    </button>
                  </div>
                </div>

                {detailTab === 'failed' ? (
                  failedQuestions.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#24344d] bg-[#0b1220] px-4 py-6 text-center text-sm text-emerald-300">
                      Sin preguntas falladas en este simulacro.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {failedQuestions.map((fq) => (
                        <article
                          key={`failed_${fq.number}`}
                          data-testid={`report-failed-q-${fq.number}`}
                          className="rounded-xl border border-rose-500/35 bg-[#0b1220] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num font-extrabold text-white">
                                #{fq.number}
                              </span>
                              <span className="text-slate-400">
                                {formatTopicShortLabel(fq.tema)}
                              </span>
                            </div>
                            <span className="inline-flex items-center gap-1 font-bold text-rose-300">
                              <XCircle className="h-3.5 w-3.5" />
                              Marcó {fq.userAnswer} · Correcta {fq.correctAnswer}
                            </span>
                          </div>

                          <p className="text-sm font-medium leading-relaxed text-white">
                            {fq.stem}
                          </p>

                          <div className="space-y-1.5">
                            {OPTION_LETTERS.map((letter, idx) => {
                              const isUserWrong = letter === fq.userAnswer;
                              const isOfficialCorrect = letter === fq.correctAnswer;
                              const optText = fq.options[idx] || `Opción ${letter}`;
                              let cls = 'border-[#223047] bg-[#090e17] text-slate-300';
                              if (isUserWrong) {
                                cls = 'border-rose-400/60 bg-rose-500/15 text-rose-100';
                              } else if (isOfficialCorrect) {
                                cls = 'border-emerald-400/55 bg-emerald-500/15 text-emerald-100';
                              }

                              return (
                                <div
                                  key={letter}
                                  className={`rounded-lg border px-3 py-2 text-xs flex items-start justify-between gap-2 ${cls}`}
                                >
                                  <div className="min-w-0 leading-relaxed">
                                    <span className="font-mono-num font-bold mr-1.5">
                                      {letter})
                                    </span>
                                    <span>{optText}</span>
                                  </div>
                                  {isUserWrong && (
                                    <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-rose-300 shrink-0 whitespace-nowrap">
                                      <XCircle className="h-3 w-3" /> Marcada
                                    </span>
                                  )}
                                  {isOfficialCorrect && (
                                    <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-300 shrink-0 whitespace-nowrap">
                                      <CheckCircle2 className="h-3 w-3" /> Correcta
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </article>
                      ))}
                    </div>
                  )
                ) : blankQuestions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#24344d] bg-[#0b1220] px-4 py-6 text-center text-sm text-slate-400">
                    No se dejaron preguntas en blanco.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {blankQuestions.map((bq) => (
                      <article
                        key={`blank_${bq.number}`}
                        data-testid={`report-blank-q-${bq.number}`}
                        className="rounded-xl border border-[#24344d] bg-[#0b1220] p-3.5 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-mono-num font-bold text-white">
                              #{bq.number}
                            </span>
                            <span className="text-slate-400">
                              {formatTopicShortLabel(bq.tema)}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 text-slate-300 font-semibold">
                            <MinusCircle className="h-3.5 w-3.5 text-slate-400" />
                            En blanco · Oficial:{' '}
                            <strong className="text-emerald-300">{bq.correctAnswer}</strong>
                          </span>
                        </div>
                        {bq.stem && (
                          <p className="text-xs leading-relaxed text-slate-200">{bq.stem}</p>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Additional Exam Photos Gallery */}
            {(extraPhotos.length > 0 || !report.answerSheetImage) && (
              <section className="rounded-2xl border border-[#223047] bg-[#111927] p-5 sm:p-6">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ImageIcon className="h-4 w-4 shrink-0 text-blue-400" />
                    <h3 className="text-sm font-bold text-white whitespace-nowrap">
                      Fotos adicionales del examen ({extraPhotos.length})
                    </h3>
                  </div>
                  {extraPhotos.length > 0 && (
                    <span className="text-[11px] text-slate-400 whitespace-nowrap">
                      Toca para ampliar
                    </span>
                  )}
                </div>

                {extraPhotos.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#24344d] bg-[#0b1220] px-4 py-8 text-center text-sm text-slate-400">
                    No se adjuntaron fotos en esta entrega.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                    {extraPhotos.map((photoSrc, idx) => {
                      const galleryOffset = report.answerSheetImage ? idx + 1 : idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setLightboxIdx(galleryOffset);
                            setZoomed(false);
                          }}
                          className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-[#24344d] bg-[#090e17] text-left transition-colors hover:border-blue-500/70 cursor-pointer"
                        >
                          <img
                            src={photoSrc}
                            alt={`Foto ${idx + 1} de ${report.title}`}
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                            <ZoomIn className="h-3 w-3" />
                            Foto {idx + 1}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </main>
        )}
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxIdx !== null && report && galleryItems[lightboxIdx] && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/95 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Visor ampliado de foto del examen"
          data-testid="coach-report-lightbox"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setLightboxIdx(null);
              setZoomed(false);
            }
          }}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-300 tabular-nums">
              {galleryItems[lightboxIdx].label} ({lightboxIdx + 1}/{galleryItems.length}) ·{' '}
              {report.title}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 cursor-pointer"
              >
                {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
                {zoomed ? 'Ajustar' : 'Ampliar 2x'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLightboxIdx(null);
                  setZoomed(false);
                }}
                aria-label="Cerrar visor"
                data-testid="coach-report-lightbox-close"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center overflow-auto">
            {galleryItems.length > 1 && (
              <button
                type="button"
                aria-label="Foto anterior"
                onClick={() => {
                  setLightboxIdx((lightboxIdx - 1 + galleryItems.length) % galleryItems.length);
                  setZoomed(false);
                }}
                className="fixed left-3 sm:left-6 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-slate-700 bg-black/75 text-white hover:bg-slate-800 cursor-pointer"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            <img
              src={galleryItems[lightboxIdx].src}
              alt={galleryItems[lightboxIdx].label}
              onClick={() => setZoomed((z) => !z)}
              className={`rounded-lg transition-transform duration-200 cursor-zoom-in ${
                zoomed
                  ? 'max-h-none w-auto scale-125 sm:scale-150 cursor-zoom-out'
                  : 'max-h-[82vh] max-w-full object-contain'
              }`}
            />

            {galleryItems.length > 1 && (
              <button
                type="button"
                aria-label="Foto siguiente"
                onClick={() => {
                  setLightboxIdx((lightboxIdx + 1) % galleryItems.length);
                  setZoomed(false);
                }}
                className="fixed right-3 sm:right-6 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-slate-700 bg-black/75 text-white hover:bg-slate-800 cursor-pointer"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
