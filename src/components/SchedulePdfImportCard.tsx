import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  extractTextFromPdfFile,
  preparePdfForMultimodalAi,
} from '../lib/pdfTextExtractor';
import { extractScheduleGridFromPdfFile } from '../lib/pdfScheduleGridExtractor';
import {
  clearTabPdf,
  loadTabPdf,
  saveTabPdf,
  type StoredTabPdf,
} from '../lib/tabPdfStorage';
import type { ScheduleBlock } from '../types/schedule';
import type { DayKey, WeeklyTrainingPlan } from '../types/training';
import { normalizeParsedColumnSchedule } from '../utils/scheduleColumnParser';
import { DAY_LABELS_ES } from '../utils/scheduleUtils';
import { normalizeParsedWeeklyTrainingPlan } from '../utils/weeklyTrainingPlan';
import { PdfCanvasViewer } from './PdfCanvasViewer';

export interface ParsedWeeklyScheduleApplyPayload {
  days: Record<DayKey, ScheduleBlock[]>;
  totalBlocks: number;
  activeDays: DayKey[];
  dailyTopics: Partial<Record<DayKey, number>>;
  planEntrenoSemanal?: WeeklyTrainingPlan;
  hasTrainingPlanDetail?: boolean;
  activeTrainingDaysCount?: number;
  totalExercisesCount?: number;
  sourceLabel: string;
  usedVisualOcr: boolean;
}

interface SchedulePdfImportCardProps {
  onApplyParsedWeeklySchedule: (
    payload: ParsedWeeklyScheduleApplyPayload
  ) => Promise<{ highlights: string[] }>;
  onToast: (msg: string) => void;
}

function formatFileSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const SchedulePdfImportCard: React.FC<SchedulePdfImportCardProps> = ({
  onApplyParsedWeeklySchedule,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedPdf, setSavedPdf] = useState<StoredTabPdf | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [appliedHighlights, setAppliedHighlights] = useState<string[] | null>(null);
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    void loadTabPdf('horarios').then((rec) => {
      if (rec) setSavedPdf(rec);
    });
  }, []);

  const analyzeAndApplyStored = async (stored: StoredTabPdf) => {
    setAnalyzing(true);
    setError(null);
    setAppliedHighlights(null);
    setLoadingStatus('Leyendo cuadrícula exacta y celdas combinadas del PDF...');

    try {
      // 1. Attempt exact 2D geometric table extraction locally via pdfjs-dist first
      // This reads true cell rectangles (handling merged vertical rowspans like 17:00-21:00 with 0 drift).
      let exactGrid: Awaited<ReturnType<typeof extractScheduleGridFromPdfFile>> | null = null;
      try {
        exactGrid = await extractScheduleGridFromPdfFile(stored.blob);
      } catch {
        exactGrid = null;
      }

      const hasExactGrid = exactGrid?.confidence === 'exact_grid';

      // Fast deterministic path: single-page vector schedule PDF with exact 7-column cell geometry
      // (and parsed linear training footer if present) -> apply directly at 0 € with 100% exact hours!
      if (hasExactGrid && exactGrid && exactGrid.numPages === 1) {
        const sched = exactGrid.scheduleResult;
        const localTraining = exactGrid.trainingResult;
        const hasLocalTraining = Boolean(localTraining?.hasTrainingPlanDetail);

        const applied = await onApplyParsedWeeklySchedule({
          days: sched.days,
          totalBlocks: sched.totalBlocks,
          activeDays: sched.activeDays,
          dailyTopics: sched.dailyTopics,
          planEntrenoSemanal: localTraining?.plan,
          hasTrainingPlanDetail: hasLocalTraining,
          activeTrainingDaysCount: localTraining?.activeTrainingDaysCount,
          totalExercisesCount: localTraining?.totalExercisesCount,
          sourceLabel: stored.name,
          usedVisualOcr: false,
        });

        const dayListLabel = sched.activeDays
          .map((dk) => DAY_LABELS_ES[dk].slice(0, 3))
          .join(', ');
        setAppliedHighlights(
          applied.highlights.length > 0
            ? applied.highlights
            : [
                `Horario semanal exacto por cuadrícula (${sched.totalBlocks} bloques en ${dayListLabel})`,
              ]
        );
        onToast(
          hasLocalTraining
            ? `Horario y plan de entreno sincronizados con precisión exacta (${sched.totalBlocks} bloques · 7 días)`
            : `Horario semanal importado con precisión exacta (${sched.totalBlocks} bloques en ${sched.activeDays.length} días)`
        );
        return;
      }

      // 2. For multi-page PDFs (detailed training sheets on pages 2+) or scanned PDFs without vector boxes,
      // call Gemini multimodal while preserving exactGridSchedule when available (never sending scrambled multi-column OCR).
      let needsVisualOcr = !hasExactGrid;
      if (!hasExactGrid) {
        try {
          const localExtraction = await extractTextFromPdfFile(stored.blob, 20);
          needsVisualOcr = localExtraction.needsVisualOcr;
        } catch {
          needsVisualOcr = true;
        }
      }

      setLoadingStatus('Analizando todas las páginas del PDF con IA (horario + entreno)...');
      const multimodal = await preparePdfForMultimodalAi(stored.blob, {
        maxPdfBytes: 3 * 1024 * 1024,
        maxPages: 12,
      });

      if (multimodal.mode === 'images' && multimodal.pageImages.length === 0) {
        setError('No se encontraron páginas con contenido visible en este PDF.');
        return;
      }

      type ParseApiResponse = {
        ok?: boolean;
        error?: string;
        errorCode?: string;
        data?: {
          schedule?: unknown;
          days?: Record<DayKey, ScheduleBlock[]>;
          totalBlocks?: number;
          activeDays?: DayKey[];
          dailyTopics?: Partial<Record<DayKey, number>>;
          planEntrenoSemanal?: unknown;
          hasTrainingPlanDetail?: boolean;
          activeTrainingDaysCount?: number;
          totalExercisesCount?: number;
        };
      };

      const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

      const callParseEndpoint = async (
        payload:
          | { pdfBase64: string; pageImages?: undefined }
          | { pdfBase64?: undefined; pageImages: string[] }
      ): Promise<{ resp: Response; json: ParseApiResponse }> => {
        const resp = await fetch('/api/parse-schedule-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            fileName: stored.name,
            // Only send clean column-structured summary text (never scrambled row-merged OCR that confuses rowspans)
            extractedTextHint: hasExactGrid && exactGrid ? exactGrid.columnSummaryText.slice(0, 14000) : '',
            exactGridSchedule: hasExactGrid && exactGrid ? exactGrid.scheduleResult.schedule : undefined,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as ParseApiResponse;
        return { resp, json };
      };

      const callWithTransientRetry = async (
        payload:
          | { pdfBase64: string; pageImages?: undefined }
          | { pdfBase64?: undefined; pageImages: string[] },
        maxAttempts = 3
      ): Promise<{ resp: Response; json: ParseApiResponse }> => {
        let last = await callParseEndpoint(payload);
        for (let attempt = 2; attempt <= maxAttempts; attempt += 1) {
          const isMissingKey = last.json.errorCode === 'MISSING_GEMINI_API_KEY';
          const isTransientHttp =
            !last.resp.ok &&
            !isMissingKey &&
            (last.resp.status === 503 || last.resp.status === 502 || last.resp.status === 504);
          if (!isTransientHttp) {
            return last;
          }
          setLoadingStatus(
            `Servidores de Gemini con alta demanda · Reintentando automáticamente (${attempt}/${maxAttempts})...`
          );
          await waitMs(2200 * (attempt - 1));
          last = await callParseEndpoint(payload);
        }
        return last;
      };

      let { resp, json } = await callWithTransientRetry(
        multimodal.mode === 'pdf'
          ? { pdfBase64: multimodal.pdfBase64 }
          : { pageImages: multimodal.pageImages }
      );

      // Automatic fallback: if raw PDF upload failed (e.g. non-standard PDF structure or 413 payload limit),
      // render non-blank pages to JPEG images locally and retry once seamlessly.
      const shouldRetryAsImages =
        multimodal.mode === 'pdf' &&
        (!resp.ok || !json.ok || !json.data) &&
        json.errorCode !== 'MISSING_GEMINI_API_KEY' &&
        resp.status !== 401 &&
        resp.status !== 402 &&
        resp.status !== 403 &&
        resp.status !== 404 &&
        resp.status !== 429 &&
        resp.status !== 503;

      if (shouldRetryAsImages) {
        try {
          setLoadingStatus('Reintentando lectura visual página a página...');
          const imgMultimodal = await preparePdfForMultimodalAi(stored.blob, {
            preferImages: true,
            maxPages: 10,
          });
          if (imgMultimodal.mode === 'images' && imgMultimodal.pageImages.length > 0) {
            const retryRes = await callWithTransientRetry(
              { pageImages: imgMultimodal.pageImages },
              2
            );
            resp = retryRes.resp;
            json = retryRes.json;
          }
        } catch {
          // Keep original response error if image rendering fails
        }
      }

      if (!resp.ok || !json.ok || !json.data) {
        // Graceful offline/quota fallback: if we already extracted the exact 2D schedule locally, apply it instead of failing!
        if (hasExactGrid && exactGrid) {
          const sched = exactGrid.scheduleResult;
          const localTraining = exactGrid.trainingResult;
          const applied = await onApplyParsedWeeklySchedule({
            days: sched.days,
            totalBlocks: sched.totalBlocks,
            activeDays: sched.activeDays,
            dailyTopics: sched.dailyTopics,
            planEntrenoSemanal: localTraining?.plan,
            hasTrainingPlanDetail: Boolean(localTraining?.hasTrainingPlanDetail),
            activeTrainingDaysCount: localTraining?.activeTrainingDaysCount,
            totalExercisesCount: localTraining?.totalExercisesCount,
            sourceLabel: stored.name,
            usedVisualOcr: false,
          });
          setAppliedHighlights(applied.highlights);
          onToast(
            `Horario semanal aplicado por cuadrícula local (${sched.totalBlocks} bloques en ${sched.activeDays.length} días)`
          );
          return;
        }

        const fallbackMsg =
          resp.status === 404
            ? 'No se encontró el endpoint /api/parse-schedule-pdf en el servidor (HTTP 404). Espera a que termine el despliegue y recarga la app.'
            : resp.status === 413
            ? 'El archivo PDF supera el tamaño máximo admitido por el servidor (HTTP 413). Prueba a comprimirlo o subir solo las páginas del horario.'
            : resp.status === 504 || resp.status === 502
            ? `El análisis con IA tardó más de lo previsto (HTTP ${resp.status}). Pulsa «Re-sincronizar» para reintentarlo.`
            : `No se pudo analizar visualmente el horario PDF con IA (HTTP ${resp.status}).`;
        throw new Error(json.error || fallbackMsg);
      }

      // Always prefer our mathematically exact 2D grid for the schedule when available
      const normalized =
        hasExactGrid && exactGrid
          ? exactGrid.scheduleResult
          : json.data.schedule
          ? normalizeParsedColumnSchedule(json.data.schedule)
          : {
              days: json.data.days!,
              totalBlocks: json.data.totalBlocks ?? 0,
              activeDays: json.data.activeDays ?? [],
              dailyTopics: json.data.dailyTopics ?? {},
            };

      if (normalized.totalBlocks === 0) {
        setError(
          'No se detectaron bloques horarios en las columnas de lunes a domingo de este PDF.'
        );
        return;
      }

      const aiTraining = json.data.planEntrenoSemanal
        ? normalizeParsedWeeklyTrainingPlan(json.data.planEntrenoSemanal, normalized.days)
        : null;
      const localTraining = exactGrid?.trainingResult ?? null;
      const useAiTraining = Boolean(
        aiTraining && (aiTraining.totalExercisesCount > 0 || aiTraining.hasTrainingPlanDetail)
      );
      const chosenTraining = useAiTraining ? aiTraining : localTraining;

      const hasTrainingPlanDetail = Boolean(
        chosenTraining &&
          (useAiTraining
            ? json.data.hasTrainingPlanDetail ?? chosenTraining.hasTrainingPlanDetail
            : chosenTraining.hasTrainingPlanDetail)
      );

      const applied = await onApplyParsedWeeklySchedule({
        days: normalized.days,
        totalBlocks: normalized.totalBlocks,
        activeDays: normalized.activeDays,
        dailyTopics: normalized.dailyTopics,
        planEntrenoSemanal: chosenTraining?.plan,
        hasTrainingPlanDetail,
        activeTrainingDaysCount: useAiTraining
          ? json.data.activeTrainingDaysCount ?? chosenTraining?.activeTrainingDaysCount
          : chosenTraining?.activeTrainingDaysCount,
        totalExercisesCount: useAiTraining
          ? json.data.totalExercisesCount ?? chosenTraining?.totalExercisesCount
          : chosenTraining?.totalExercisesCount,
        sourceLabel: stored.name,
        usedVisualOcr: needsVisualOcr,
      });

      const dayListLabel = normalized.activeDays
        .map((dk) => DAY_LABELS_ES[dk].slice(0, 3))
        .join(', ');
      setAppliedHighlights(
        applied.highlights.length > 0
          ? applied.highlights
          : [
              `Horario semanal reemplazado por columnas (${normalized.totalBlocks} bloques en ${dayListLabel})`,
            ]
      );
      onToast(
        hasTrainingPlanDetail
          ? `Horario y plan de entreno sincronizados (${normalized.totalBlocks} bloques · 7 días)`
          : `Horario semanal importado por columnas (${normalized.totalBlocks} bloques en ${normalized.activeDays.length} días)`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error analizando el PDF de horario semanal.'
      );
    } finally {
      setAnalyzing(false);
      setLoadingStatus('');
    }
  };

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setAppliedHighlights(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Selecciona un archivo en formato PDF (.pdf).');
      return;
    }
    if (file.size > 24 * 1024 * 1024) {
      setError('El PDF supera los 24 MB máximos permitidos.');
      return;
    }

    const stored = await saveTabPdf('horarios', file);
    setSavedPdf(stored);
    await analyzeAndApplyStored(stored);
  };

  const handleOpenViewer = async () => {
    if (!savedPdf) return;
    try {
      const buf = await savedPdf.blob.arrayBuffer();
      setViewerBytes(new Uint8Array(buf));
    } catch {
      setError('No se pudo abrir la vista previa de este PDF.');
    }
  };

  const handleRemovePdf = async () => {
    await clearTabPdf('horarios');
    setSavedPdf(null);
    setAppliedHighlights(null);
    setViewerBytes(null);
    setError(null);
    onToast('PDF de horario semanal eliminado');
  };

  return (
    <section
      aria-label="Cargar horario semanal desde PDF"
      data-testid="schedule-pdf-import-card"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
          <FileText className="w-5 h-5 text-sky-400" />
        </div>
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            PDF Maestro · Horario semanal o mensual (Temario + Deporte)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
            Sube aquí tu horario semanal o mensual en PDF: la app lee las horas, el temario diario y el plan deportivo, y actualiza automáticamente <strong className="text-slate-200">Horarios, Hoy, Estudio (temas) y Entrenamiento</strong>. (La dieta se sube solo en Nutrición).
          </p>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={(e) => {
          void handleFilePicked(e.target.files?.[0]);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Seleccionar PDF de horario semanal o mensual"
      />

      {!savedPdf ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFilePicked(e.dataTransfer.files?.[0]);
          }}
          className={`rounded-xl border border-dashed p-5 transition-colors flex flex-col sm:flex-row items-center justify-between gap-4 ${
            dragging
              ? 'border-sky-400 bg-sky-500/10'
              : 'border-[#304363] bg-[#090e17] hover:border-sky-400/60'
          }`}
        >
          <div className="flex items-center gap-3 text-center sm:text-left">
            <Upload className="w-5 h-5 text-sky-400 shrink-0 hidden sm:block" />
            <div>
              <p className="text-sm font-semibold text-white">
                Arrastra tu horario semanal o mensual en PDF para actualizar toda la app
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Lectura visual por 7 columnas independientes (L–D) · Soporta PDFs escaneados o en curvas
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={analyzing}
            className="min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-bold text-xs inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> {loadingStatus || 'Analizando PDF visualmente con IA...'}
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" /> Subir horario PDF
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-sky-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{savedPdf.name}</p>
              <p className="text-[11px] text-slate-400">
                {formatFileSizeKb(savedPdf.size)} · Horario semanal por columnas · Auto-aplicado
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleOpenViewer()}
              className="min-h-[38px] px-3.5 rounded-lg bg-emerald-500/15 border border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" /> Ver PDF
            </button>
            <button
              type="button"
              onClick={() => void analyzeAndApplyStored(savedPdf)}
              disabled={analyzing}
              className="min-h-[38px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> {loadingStatus || 'Analizando PDF visualmente con IA...'}
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" /> Re-sincronizar
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={analyzing}
              className="min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-50 text-xs font-semibold cursor-pointer"
            >
              Cambiar PDF
            </button>
            <button
              type="button"
              onClick={() => void handleRemovePdf()}
              aria-label="Eliminar PDF de horario semanal"
              className="min-h-[38px] w-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {analyzing && (
        <div
          role="status"
          data-testid="schedule-pdf-loading-status"
          className="rounded-xl bg-sky-500/10 border border-sky-400/40 px-3.5 py-2.5 text-xs text-sky-200 flex items-center gap-2.5 font-medium"
        >
          <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
          <span>{loadingStatus || 'Analizando PDF visualmente con IA...'}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <span>{error}</span>
          {savedPdf && !analyzing && (
            <button
              type="button"
              onClick={() => void analyzeAndApplyStored(savedPdf)}
              className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reintentar
            </button>
          )}
        </div>
      )}

      {appliedHighlights && appliedHighlights.length > 0 && (
        <div
          role="status"
          data-testid="schedule-pdf-applied-summary"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Horario semanal reemplazado y sincronizado en toda la app</span>
            </div>
            <button
              type="button"
              onClick={() => setAppliedHighlights(null)}
              aria-label="Ocultar resumen de sincronización"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <ul className="space-y-1 text-xs text-slate-200">
            {appliedHighlights.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="text-emerald-400 font-bold">·</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {viewerBytes && savedPdf && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Visor PDF ${savedPdf.name}`}
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-6xl h-dvh sm:h-[94vh] sm:rounded-2xl bg-[#111927] border border-[#223047] flex flex-col overflow-hidden shadow-2xl">
            <div className="pt-safe px-4 py-3 border-b border-[#223047] flex items-center justify-between gap-2 bg-[#090e17] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">{savedPdf.name}</h2>
                  <p className="text-[11px] text-slate-400">Horario semanal · PDF local</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerBytes(null)}
                aria-label="Cerrar visor PDF de horarios"
                className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">
              <PdfCanvasViewer pdfBytes={viewerBytes} fileName={savedPdf.name} isFullscreen />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
