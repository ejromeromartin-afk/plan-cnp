import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eye,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { blobToBase64 } from '../lib/localPdfLibrary';
import { extractTextFromPdfFile } from '../lib/pdfTextExtractor';
import {
  clearTrainingPdf,
  loadTrainingPdf,
  saveTrainingPdf,
  type StoredTrainingPdf,
} from '../lib/trainingPdfStorage';
import type {
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthWorkoutPlan,
} from '../types/training';
import {
  sanitizeParsedTrainingPdf,
  type ParsedTrainingPdfResult,
} from '../utils/planUtils';
import {
  parseWeeklyTrainingPdfText,
  type MasterWeeklyPdfDistribution,
} from '../utils/weeklyPlanPdfParser';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface TrainingPdfImportCardProps {
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  onSaveRunPlan: (day: RunDayId, plan: RunWorkoutPlan) => Promise<void>;
  onSaveStrengthPlan: (day: StrengthDayId, plan: StrengthWorkoutPlan) => Promise<void>;
  onDistributeWeeklyPdfText?: (
    text: string,
    sourceLabel: string
  ) => Promise<MasterWeeklyPdfDistribution>;
  onToast: (msg: string) => void;
}

const RUN_DAY_LABELS: Record<RunDayId, string> = {
  lunes: 'Lunes · Carrera',
  miercoles: 'Miércoles · Series',
  viernes: 'Viernes · Carrera',
};

const STRENGTH_DAY_LABELS: Record<StrengthDayId, string> = {
  martes: 'Martes · Fuerza A',
  jueves: 'Jueves · Fuerza B',
};

function formatFileSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const TrainingPdfImportCard: React.FC<TrainingPdfImportCardProps> = ({
  runPlans,
  strengthPlans,
  onSaveRunPlan,
  onSaveStrengthPlan,
  onDistributeWeeklyPdfText,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedPdf, setSavedPdf] = useState<StoredTrainingPdf | null>(null);
  const [note, setNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedTrainingPdfResult | null>(null);
  const [viewerBytes, setViewerBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    void loadTrainingPdf().then((rec) => {
      if (rec) setSavedPdf(rec);
    });
  }, []);

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setParsedResult(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Selecciona un archivo en formato PDF (.pdf).');
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setError('El PDF supera los 16 MB máximos permitidos.');
      return;
    }

    const stored = await saveTrainingPdf(file);
    setSavedPdf(stored);

    // Automatically extract and apply local training + any cross-tab weekly plan immediately
    setAnalyzing(true);
    try {
      const { text } = await extractTextFromPdfFile(stored.blob, 40);
      if (text.trim().length >= 25) {
        if (onDistributeWeeklyPdfText) {
          const dist = await onDistributeWeeklyPdfText(text, stored.name);
          if (dist.hasAnyUpdate) {
            onToast(
              `PDF "${stored.name}" aplicado automáticamente (${dist.highlights.join(' · ')})`
            );
            return;
          }
        } else {
          const localParsed = parseWeeklyTrainingPdfText(text, runPlans, strengthPlans);
          const runEntries = Object.entries(localParsed.runPlans) as Array<[RunDayId, RunWorkoutPlan]>;
          const strengthEntries = Object.entries(localParsed.strengthPlans) as Array<
            [StrengthDayId, StrengthWorkoutPlan]
          >;
          if (runEntries.length + strengthEntries.length > 0) {
            for (const [dayId, plan] of runEntries) await onSaveRunPlan(dayId, plan);
            for (const [dayId, plan] of strengthEntries) await onSaveStrengthPlan(dayId, plan);
            onToast(
              `Rutina actualizada automáticamente (${runEntries.length + strengthEntries.length} sesiones)`
            );
            return;
          }
        }
      }
      onToast(`PDF "${stored.name}" guardado · Pulsa «Extraer sesiones» si es escaneado`);
    } catch {
      onToast(`PDF "${stored.name}" cargado en Entrenamiento`);
    } finally {
      setAnalyzing(false);
    }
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

  const handleAnalyzePdfWithAi = async () => {
    if (!savedPdf || analyzing) return;
    setAnalyzing(true);
    setError(null);
    setParsedResult(null);

    try {
      // 1. Try 100% free local PDF text extraction & parser first (zero AI credits, works offline)
      try {
        const { text } = await extractTextFromPdfFile(savedPdf.blob, 40);
        if (text.trim().length >= 30) {
          const localParsed = parseWeeklyTrainingPdfText(text, runPlans, strengthPlans);
          const localCount =
            Object.keys(localParsed.runPlans).length +
            Object.keys(localParsed.strengthPlans).length;
          if (localCount > 0) {
            setParsedResult(localParsed);
            onToast(`${localCount} sesión(es) detectadas localmente sin gastar IA`);
            return;
          }
        }
      } catch {
        // Fall through to server AI extraction for scanned/complex PDFs
      }

      // 2. Fallback to Gemini AI only if PDF is scanned or has non-standard layout
      const pdfBase64 = await blobToBase64(savedPdf.blob);
      const res = await fetch('/api/parse-training-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfBase64,
          fileName: savedPdf.name,
          note: note.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: {
          summary?: string;
          runSessions?: unknown[];
          strengthSessions?: unknown[];
        };
        error?: string;
      };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudo interpretar el PDF de entrenamiento.');
      }

      const sanitized = sanitizeParsedTrainingPdf(
        json.data as Parameters<typeof sanitizeParsedTrainingPdf>[0],
        runPlans,
        strengthPlans
      );

      const detectedCount =
        Object.keys(sanitized.runPlans).length + Object.keys(sanitized.strengthPlans).length;
      if (detectedCount === 0) {
        setError(
          'No se detectaron sesiones claras de Lunes/Miércoles/Viernes (carrera) ni Martes/Jueves (fuerza). Puedes seguir consultándolo con «Ver PDF».'
        );
        return;
      }

      setParsedResult(sanitized);
      onToast(`${detectedCount} sesiones detectadas en el PDF`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error analizando el PDF.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleApplyParsedPlan = async () => {
    if (!parsedResult || applying) return;
    setApplying(true);
    try {
      const runEntries = Object.entries(parsedResult.runPlans) as Array<[RunDayId, RunWorkoutPlan]>;
      const strengthEntries = Object.entries(parsedResult.strengthPlans) as Array<
        [StrengthDayId, StrengthWorkoutPlan]
      >;

      for (const [dayId, plan] of runEntries) {
        await onSaveRunPlan(dayId, plan);
      }
      for (const [dayId, plan] of strengthEntries) {
        await onSaveStrengthPlan(dayId, plan);
      }

      const totalApplied = runEntries.length + strengthEntries.length;
      setParsedResult(null);
      onToast(`Plan actualizado con ${totalApplied} sesiones del PDF`);
    } finally {
      setApplying(false);
    }
  };

  const handleRemovePdf = async () => {
    await clearTrainingPdf();
    setSavedPdf(null);
    setParsedResult(null);
    setViewerBytes(null);
    setError(null);
    onToast('PDF de entrenamiento eliminado');
  };

  const parsedRunEntries = parsedResult
    ? (Object.entries(parsedResult.runPlans) as Array<[RunDayId, RunWorkoutPlan]>)
    : [];
  const parsedStrengthEntries = parsedResult
    ? (Object.entries(parsedResult.strengthPlans) as Array<[StrengthDayId, StrengthWorkoutPlan]>)
    : [];

  return (
    <section
      aria-label="Cargar entrenamiento desde PDF"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5 text-sky-400" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              Cargar entrenamiento desde PDF
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Sube el PDF de tu preparador físico para tenerlo siempre a mano en la app o cargarlo automáticamente en tus sesiones de Carrera y Fuerza.
            </p>
          </div>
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
        aria-label="Seleccionar PDF de entrenamiento"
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
                Arrastra aquí tu planificación en PDF o selecciónala desde tu dispositivo
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Formato PDF (máx. 16 MB) · Se guarda localmente para abrirlo offline y extraer rutinas con IA
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Subir PDF de entrenamiento
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{savedPdf.name}</p>
                <p className="text-[11px] text-slate-400">
                  {formatFileSizeKb(savedPdf.size)} · Guardado offline en Entrenamiento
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
                onClick={() => void handleAnalyzePdfWithAi()}
                disabled={analyzing}
                className="min-h-[38px] px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Leyendo PDF...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" /> Extraer y aplicar rutina
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
              >
                Cambiar PDF
              </button>
              <button
                type="button"
                onClick={() => void handleRemovePdf()}
                aria-label="Eliminar PDF de entrenamiento"
                className="min-h-[38px] w-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <label htmlFor="training-pdf-note" className="sr-only">
              Nota opcional para la IA al leer el PDF
            </label>
            <input
              id="training-pdf-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Indicación opcional para la IA (ej. «Aplica la Semana 2», «Series en pistas Burjassot»...)"
              className="flex-1 min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
            />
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

      {parsedResult && (
        <div className="rounded-xl bg-[#090e17] border border-emerald-500/40 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-emerald-300">
                Sesiones detectadas en el PDF · Revisa antes de aplicar
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">{parsedResult.summary}</p>
            </div>
            <button
              type="button"
              onClick={() => setParsedResult(null)}
              aria-label="Descartar vista previa del PDF"
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {parsedRunEntries.map(([dayId, p]) => (
              <div
                key={dayId}
                className="rounded-lg bg-[#111927] border border-[#223047] p-3 space-y-1"
              >
                <div className="text-[11px] font-bold text-emerald-400">
                  {RUN_DAY_LABELS[dayId]}
                </div>
                <div className="text-xs font-bold text-white">{p.title}</div>
                <div className="text-[11px] text-slate-400">
                  {p.location} · {p.targetDistanceKm} km · {p.targetPaceLabel}
                </div>
              </div>
            ))}
            {parsedStrengthEntries.map(([dayId, p]) => (
              <div
                key={dayId}
                className="rounded-lg bg-[#111927] border border-[#223047] p-3 space-y-1"
              >
                <div className="text-[11px] font-bold text-sky-400">
                  {STRENGTH_DAY_LABELS[dayId]}
                </div>
                <div className="text-xs font-bold text-white">{p.name}</div>
                <div className="text-[11px] text-slate-400">
                  {p.steps.length} ejercicios · {p.location}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleApplyParsedPlan()}
            disabled={applying}
            className="w-full min-h-[44px] rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {applying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Guardando sesiones...
              </>
            ) : (
              <>
                <Check className="w-4 h-4" /> Aplicar al plan de Entrenamiento
              </>
            )}
          </button>
        </div>
      )}

      {/* Embedded PDF.js Canvas Preview Modal for the Training PDF */}
      {viewerBytes && savedPdf && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Visor PDF ${savedPdf.name}`}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
        >
          <div className="w-full max-w-5xl h-[92vh] rounded-2xl bg-[#111927] border border-[#223047] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#223047] flex items-center justify-between gap-2 bg-[#090e17] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">{savedPdf.name}</h2>
                  <p className="text-[11px] text-slate-400">Plan de entrenamiento · PDF local</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerBytes(null)}
                aria-label="Cerrar visor PDF de entrenamiento"
                className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">
              <PdfCanvasViewer pdfBytes={viewerBytes} fileName={savedPdf.name} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
