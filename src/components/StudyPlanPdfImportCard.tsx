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
import { extractTextFromPdfFile } from '../lib/pdfTextExtractor';
import {
  clearTabPdf,
  loadTabPdf,
  saveTabPdf,
  type StoredTabPdf,
} from '../lib/tabPdfStorage';
import type { MasterWeeklyPdfDistribution } from '../utils/weeklyPlanPdfParser';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface StudyPlanPdfImportCardProps {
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

export const StudyPlanPdfImportCard: React.FC<StudyPlanPdfImportCardProps> = ({
  onDistributeWeeklyPdfText,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedPdf, setSavedPdf] = useState<StoredTabPdf | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appliedSummary, setAppliedSummary] = useState<MasterWeeklyPdfDistribution | null>(null);
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    void loadTabPdf('estudio').then((rec) => {
      if (rec) setSavedPdf(rec);
    });
  }, []);

  const analyzeAndApplyStored = async (stored: StoredTabPdf) => {
    setAnalyzing(true);
    setError(null);
    setAppliedSummary(null);

    try {
      const { text } = await extractTextFromPdfFile(stored.blob, 40);
      if (text.trim().length < 12) {
        setError(
          'Este PDF no contiene texto seleccionable (parece escaneado). Puedes seguir consultándolo con «Ver PDF».'
        );
        return;
      }

      const dist = await onDistributeWeeklyPdfText(text, stored.name);
      if (!dist.hasAnyUpdate) {
        setError(
          'No se detectaron temas BOE (ej. Tema 4, T14), horarios ni nota de corte en el texto del PDF.'
        );
        return;
      }

      setAppliedSummary(dist);
      onToast(
        `Planning semanal aplicado automáticamente (${dist.highlights.length} módulo${
          dist.highlights.length > 1 ? 's' : ''
        } actualizados)`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo el PDF de estudio semanal.');
    } finally {
      setAnalyzing(false);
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
    if (file.size > 16 * 1024 * 1024) {
      setError('El PDF supera los 16 MB máximos permitidos.');
      return;
    }

    const stored = await saveTabPdf('estudio', file);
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
    await clearTabPdf('estudio');
    setSavedPdf(null);
    setAppliedSummary(null);
    setViewerBytes(null);
    setError(null);
    onToast('PDF de planificación de estudio eliminado');
  };

  return (
    <section
      aria-label="Cargar planificación semanal de estudio desde PDF"
      data-testid="study-plan-pdf-import-card"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
          <FileText className="w-5 h-5 text-sky-400" />
        </div>
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            Subir horario o planning semanal en PDF (automático)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
            Sube el PDF de la semana (temas por día y horas): la app lo reparte automáticamente entre <strong className="text-slate-200">Estudio, Curva del Olvido, Hoy y Horarios</strong> al instante.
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
        aria-label="Seleccionar PDF de planificación de estudio"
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
                Arrastra tu PDF de estudio/horario semanal para sincronizar la app al instante
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Automático en 1 paso · Detecta temas BOE, horas por día, Curva del Olvido y nota de corte en local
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
                <Loader2 className="w-4 h-4 animate-spin" /> Aplicando PDF...
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" /> Subir PDF semanal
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
              className="min-h-[38px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Sincronizando...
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
              className="min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
            >
              Subir nueva semana
            </button>
            <button
              type="button"
              onClick={() => void handleRemovePdf()}
              aria-label="Eliminar PDF de planificación de estudio"
              className="min-h-[38px] w-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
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
          data-testid="study-pdf-applied-summary"
          className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Planning aplicado automáticamente en toda la app</span>
            </div>
            <button
              type="button"
              onClick={() => setAppliedSummary(null)}
              aria-label="Ocultar resumen de sincronización"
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
                <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">{savedPdf.name}</h2>
                  <p className="text-[11px] text-slate-400">Planning semanal · PDF local</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerBytes(null)}
                aria-label="Cerrar visor PDF de estudio"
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
