import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  extractTextFromPdfFile,
  preparePdfForMultimodalAi,
} from '../lib/pdfTextExtractor';
import {
  clearTabPdf,
  loadTabPdf,
  saveTabPdf,
  type StoredTabPdf,
} from '../lib/tabPdfStorage';
import type { MasterWeeklyPdfDistribution } from '../utils/weeklyPlanPdfParser';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface NutritionPdfImportCardProps {
  hasCustomMenu: boolean;
  onResetWeeklyMenu: () => void;
  onDistributeWeeklyPdfText: (
    text: string,
    sourceLabel: string
  ) => Promise<MasterWeeklyPdfDistribution>;
  onToast: (msg: string) => void;
}

function formatFileSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const NutritionPdfImportCard: React.FC<NutritionPdfImportCardProps> = ({
  hasCustomMenu,
  onResetWeeklyMenu,
  onDistributeWeeklyPdfText,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedPdf, setSavedPdf] = useState<StoredTabPdf | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [appliedSummary, setAppliedSummary] = useState<MasterWeeklyPdfDistribution | null>(null);
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    void loadTabPdf('nutricion').then((rec) => {
      if (rec) setSavedPdf(rec);
    });
  }, []);

  const runMultimodalOcrFallback = async (stored: StoredTabPdf): Promise<string> => {
    setLoadingStatus('Analizando PDF visualmente con IA...');
    const multimodal = await preparePdfForMultimodalAi(stored.blob, {
      maxPdfBytes: 10 * 1024 * 1024,
      maxPages: 10,
    });
    if (multimodal.mode === 'images' && multimodal.pageImages.length === 0) {
      throw new Error('No se detectaron páginas con contenido visible en este PDF.');
    }

    const resp = await fetch('/api/ocr-pdf-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pdfBase64: multimodal.pdfBase64,
        pageImages: multimodal.pageImages,
        fileName: stored.name,
        purpose: 'nutrition',
      }),
    });

    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      data?: { text?: string };
    };
    if (!resp.ok || !json.ok || !json.data?.text) {
      throw new Error(json.error || 'No se pudo transcribir visualmente el PDF de nutrición.');
    }
    return json.data.text;
  };

  const analyzeAndApplyStored = async (stored: StoredTabPdf) => {
    setAnalyzing(true);
    setError(null);
    setAppliedSummary(null);
    setLoadingStatus('Leyendo menú del PDF...');

    try {
      let text = '';
      let needsVisualOcr = true;
      try {
        const localExtraction = await extractTextFromPdfFile(stored.blob, 40);
        text = localExtraction.text;
        needsVisualOcr = localExtraction.needsVisualOcr;
      } catch {
        needsVisualOcr = true;
      }

      if (needsVisualOcr) {
        text = await runMultimodalOcrFallback(stored);
      }

      let dist = await onDistributeWeeklyPdfText(text, stored.name);
      if (!dist.hasAnyUpdate && !needsVisualOcr) {
        // Automatic visual OCR fallback if selectable text layout wasn't structured enough
        const ocrText = await runMultimodalOcrFallback(stored);
        dist = await onDistributeWeeklyPdfText(ocrText, stored.name);
      }

      if (!dist.hasAnyUpdate) {
        setError(
          'No se detectaron comidas (Desayuno, Comida, Merienda o Cena) por día en el PDF.'
        );
        return;
      }

      setAppliedSummary(dist);
      onToast(
        `Menú semanal aplicado automáticamente (${dist.highlights.length} módulo${
          dist.highlights.length > 1 ? 's' : ''
        } sincronizados)`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo el PDF del menú semanal.');
    } finally {
      setAnalyzing(false);
      setLoadingStatus('');
    }
  };

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setAppliedSummary(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Selecciona un archivo en formato PDF (.pdf).');
      return;
    }
    if (file.size > 24 * 1024 * 1024) {
      setError('El PDF supera los 24 MB máximos permitidos.');
      return;
    }

    const stored = await saveTabPdf('nutricion', file);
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
    await clearTabPdf('nutricion');
    setSavedPdf(null);
    setAppliedSummary(null);
    setViewerBytes(null);
    setError(null);
    onToast('PDF del menú semanal eliminado');
  };

  return (
    <section
      aria-label="Cargar menú semanal desde PDF"
      data-testid="nutrition-pdf-import-card"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              PDF Maestro · Dieta semanal en PDF
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Sube aquí el PDF de la dieta de esta semana y se actualizará automáticamente en <strong className="text-slate-200">Nutrición, Hoy, Progreso y Preparador</strong>. (El horario de temario y deporte se sube solo en Horarios).
            </p>
          </div>
        </div>

        {hasCustomMenu && (
          <button
            type="button"
            onClick={() => {
              onResetWeeklyMenu();
              onToast('Menú base de Plan CNP restaurado');
            }}
            className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Restaurar menú base
          </button>
        )}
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
        aria-label="Seleccionar PDF del menú semanal"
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
              ? 'border-emerald-400 bg-emerald-500/10'
              : 'border-[#304363] bg-[#090e17] hover:border-emerald-400/60'
          }`}
        >
          <div className="flex items-center gap-3 text-center sm:text-left">
            <Upload className="w-5 h-5 text-emerald-400 shrink-0 hidden sm:block" />
            <div>
              <p className="text-sm font-semibold text-white">
                Arrastra tu menú semanal en PDF para aplicarlo automáticamente
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Automático en 1 paso · Soporta PDFs con texto y PDFs escaneados o en curvas (OCR visual con IA)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={analyzing}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-bold text-xs inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> {loadingStatus || 'Analizando PDF visualmente con IA...'}
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" /> Subir PDF de menú
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{savedPdf.name}</p>
              <p className="text-[11px] text-slate-400">
                {formatFileSizeKb(savedPdf.size)} · Guardado offline · Auto-aplicado al subir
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
              className="min-h-[38px] px-3.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
              Subir nueva semana
            </button>
            <button
              type="button"
              onClick={() => void handleRemovePdf()}
              aria-label="Eliminar PDF del menú semanal"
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
          data-testid="nutrition-pdf-loading-status"
          className="rounded-xl bg-emerald-500/10 border border-emerald-400/40 px-3.5 py-2.5 text-xs text-emerald-200 flex items-center gap-2.5 font-medium"
        >
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
          <span>{loadingStatus || 'Analizando PDF visualmente con IA...'}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {appliedSummary && (
        <div
          role="status"
          data-testid="nutrition-pdf-applied-summary"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Menú semanal aplicado automáticamente</span>
            </div>
            <button
              type="button"
              onClick={() => setAppliedSummary(null)}
              aria-label="Ocultar resumen de menú"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <ul className="space-y-1 text-xs text-slate-200">
            {appliedSummary.highlights.map((item) => (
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
                <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">{savedPdf.name}</h2>
                  <p className="text-[11px] text-slate-400">Menú semanal · PDF local</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerBytes(null)}
                aria-label="Cerrar visor PDF de nutrición"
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
