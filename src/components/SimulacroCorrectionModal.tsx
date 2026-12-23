import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MessageCircle,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  compressExamPhotoFile,
  dataUrlToJpegFile,
  ensurePhotosFitFirestoreBudget,
  type CompressedExamPhoto,
} from '../utils/examPhotoCompressor';
import {
  buildMailtoReportUrl,
  buildWhatsAppDirectUrl,
  formatShortSpanishDate,
  loadLocalSimulacroReport,
  MAX_SIMULACRO_REPORT_PHOTOS,
  reconstructPaperSimulacroPack,
  validateAndComputeSimulacroCorrection,
  type OfficialPdfSimulacroRecord,
  type SimulacroCoachPrefs,
} from '../utils/officialPdfSimulacros';
import {
  gradeA9AgainstSimulacro,
  type A9GradingSummary,
  type AnswerChoice,
} from '../utils/answerSheetA9';
import type {
  SaveSimulacroCorrectionInput,
  SaveSimulacroCorrectionResult,
} from '../hooks/useOfficialPdfSimulacros';
import { AnswerSheetA9Editor } from './AnswerSheetA9Editor';

interface SimulacroCorrectionModalProps {
  open: boolean;
  simulacros: OfficialPdfSimulacroRecord[];
  initialTargetId: string | null;
  initialStartWithA9?: boolean;
  prefs: SimulacroCoachPrefs;
  onClose: (dismissForToday?: boolean) => void;
  onSaveCorrection: (input: SaveSimulacroCorrectionInput) => Promise<SaveSimulacroCorrectionResult>;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Math.round((b64.length * 3) / 4);
}

export const SimulacroCorrectionModal: React.FC<SimulacroCorrectionModalProps> = ({
  open,
  simulacros,
  initialTargetId,
  initialStartWithA9 = false,
  prefs,
  onClose,
  onSaveCorrection,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const defaultSelectedId = useMemo(() => {
    if (initialTargetId && simulacros.some((s) => s.id === initialTargetId)) {
      return initialTargetId;
    }
    const latestPending = simulacros.find((s) => s.status === 'pendiente');
    if (latestPending) return latestPending.id;
    if (simulacros.length > 0) return simulacros[0].id;
    return 'paper';
  }, [initialTargetId, simulacros]);

  const [selectedId, setSelectedId] = useState<string>(defaultSelectedId);
  const [customTitle, setCustomTitle] = useState<string>('Simulacro Oficial en papel');
  const [paperTotal, setPaperTotal] = useState<number>(100);
  const [aciertosStr, setAciertosStr] = useState<string>('');
  const [fallosStr, setFallosStr] = useState<string>('');
  const [blancasStr, setBlancasStr] = useState<string>('100');
  const [notes, setNotes] = useState<string>('');
  const [photos, setPhotos] = useState<CompressedExamPhoto[]>([]);
  const [a9Answers, setA9Answers] = useState<AnswerChoice[] | null>(null);
  const [a9Summary, setA9Summary] = useState<A9GradingSummary | null>(null);
  const [a9Image, setA9Image] = useState<string | null>(null);
  const [a9DoubtfulNumbers, setA9DoubtfulNumbers] = useState<number[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<SaveSimulacroCorrectionResult | null>(null);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const selectedRecord = useMemo(
    () => (selectedId !== 'paper' ? simulacros.find((s) => s.id === selectedId) || null : null),
    [selectedId, simulacros]
  );

  const selectedPack = useMemo(
    () => (selectedRecord ? reconstructPaperSimulacroPack(selectedRecord) : null),
    [selectedRecord]
  );

  const totalQuestions = selectedRecord ? selectedRecord.totalQuestions : Math.max(1, Math.min(150, paperTotal || 100));

  // Hydrate form whenever modal opens or selected simulacro changes
  useEffect(() => {
    if (!open) return;
    setSelectedId(defaultSelectedId);
    setSavedResult(null);
    setErrorMsg(null);
    setShareFeedback(null);
    setCopiedMessage(false);
  }, [open, defaultSelectedId]);

  useEffect(() => {
    if (!open) return;
    setSavedResult(null);
    setErrorMsg(null);
    setShareFeedback(null);
    setA9Answers(null);
    setA9Summary(null);
    setA9DoubtfulNumbers([]);

    if (selectedRecord) {
      const total = selectedRecord.totalQuestions || 100;
      const cachedReport = selectedRecord.reportId
        ? loadLocalSimulacroReport(selectedRecord.reportId)
        : null;
      setA9Image(selectedRecord.answerSheetImage || cachedReport?.answerSheetImage || null);

      if (selectedRecord.status === 'corregido' && typeof selectedRecord.aciertos === 'number') {
        const a = selectedRecord.aciertos;
        const f = selectedRecord.fallos ?? 0;
        const b = selectedRecord.blancas ?? Math.max(0, total - a - f);
        setAciertosStr(String(a));
        setFallosStr(String(f));
        setBlancasStr(String(b));
        setNotes(selectedRecord.notes || '');
        if (cachedReport && cachedReport.photos.length > 0) {
          setPhotos(
            cachedReport.photos.map((dataUrl, i) => ({
              id: `cached_${i}`,
              name: `examen_${i + 1}.jpg`,
              dataUrl,
              width: 0,
              height: 0,
              sizeBytes: estimateDataUrlBytes(dataUrl),
            }))
          );
        } else {
          setPhotos([]);
        }
      } else {
        setAciertosStr('');
        setFallosStr('');
        setBlancasStr(String(total));
        setNotes('');
        setPhotos([]);
      }
    } else {
      setA9Image(null);
      setAciertosStr('');
      setFallosStr('');
      setBlancasStr(String(Math.max(1, Math.min(150, paperTotal || 100))));
      setNotes('');
      setPhotos([]);
    }
  }, [open, selectedRecord]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const parsedAciertos = aciertosStr.trim() === '' ? 0 : Number(aciertosStr);
  const parsedFallos = fallosStr.trim() === '' ? 0 : Number(fallosStr);
  const parsedBlancas = blancasStr.trim() === '' ? 0 : Number(blancasStr);

  const liveValidation = useMemo(
    () =>
      validateAndComputeSimulacroCorrection({
        aciertos: parsedAciertos,
        fallos: parsedFallos,
        blancas: parsedBlancas,
        totalQuestions,
      }),
    [parsedAciertos, parsedFallos, parsedBlancas, totalQuestions]
  );

  if (!open) return null;

  const handleAciertosChange = (raw: string) => {
    const clean = raw.replace(/[^\d]/g, '').slice(0, 3);
    setAciertosStr(clean);
    const a = clean === '' ? 0 : Number(clean);
    const f = fallosStr.trim() === '' ? 0 : Number(fallosStr);
    const nextB = Math.max(0, totalQuestions - a - f);
    setBlancasStr(String(nextB));
    setErrorMsg(null);
  };

  const handleFallosChange = (raw: string) => {
    const clean = raw.replace(/[^\d]/g, '').slice(0, 3);
    setFallosStr(clean);
    const a = aciertosStr.trim() === '' ? 0 : Number(aciertosStr);
    const f = clean === '' ? 0 : Number(clean);
    const nextB = Math.max(0, totalQuestions - a - f);
    setBlancasStr(String(nextB));
    setErrorMsg(null);
  };

  const handleBlancasChange = (raw: string) => {
    const clean = raw.replace(/[^\d]/g, '').slice(0, 3);
    setBlancasStr(clean);
    setErrorMsg(null);
  };

  const handlePaperTotalChange = (raw: string) => {
    const num = Math.max(1, Math.min(150, Number(raw.replace(/[^\d]/g, '')) || 100));
    setPaperTotal(num);
    const a = aciertosStr.trim() === '' ? 0 : Number(aciertosStr);
    const f = fallosStr.trim() === '' ? 0 : Number(fallosStr);
    setBlancasStr(String(Math.max(0, num - a - f)));
  };

  const handlePhotoFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = MAX_SIMULACRO_REPORT_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Máximo ${MAX_SIMULACRO_REPORT_PHOTOS} fotos por simulacro.`);
      return;
    }

    setCompressing(true);
    setErrorMsg(null);
    try {
      const toProcess = files.slice(0, remainingSlots);
      const compressedList: CompressedExamPhoto[] = [];
      for (const file of toProcess) {
        if (!file.type.startsWith('image/')) continue;
        const compressed = await compressExamPhotoFile(file);
        compressedList.push(compressed);
      }

      const combined = [...photos, ...compressedList].slice(0, MAX_SIMULACRO_REPORT_PHOTOS);
      const budgetedPhotos = await ensurePhotosFitFirestoreBudget(combined);
      setPhotos(budgetedPhotos);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo procesar alguna de las fotos seleccionadas.'
      );
    } finally {
      setCompressing(false);
    }
  };

  const removePhotoAt = (idx: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
    setErrorMsg(null);
  };

  const handleA9AnswersChange = (
    nextAnswers: AnswerChoice[] | null,
    nextSummary: A9GradingSummary | null
  ) => {
    setA9Answers(nextAnswers);
    const resolvedSummary =
      nextSummary ?? (nextAnswers && selectedPack ? gradeA9AgainstSimulacro(nextAnswers, selectedPack) : null);
    setA9Summary(resolvedSummary);
    if (resolvedSummary) {
      setAciertosStr(String(resolvedSummary.aciertos));
      setFallosStr(String(resolvedSummary.fallos));
      setBlancasStr(String(resolvedSummary.blancas));
      setErrorMsg(null);
    }
  };

  const tryNativeShare = async (result: SaveSimulacroCorrectionResult): Promise<boolean> => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return false;
    }
    try {
      const files: File[] = [];
      if (result.report.answerSheetImage) {
        const a9File = dataUrlToJpegFile(result.report.answerSheetImage, 'hoja_a9_cnp.jpg');
        if (a9File) files.push(a9File);
      }
      result.report.photos.forEach((dataUrl, i) => {
        const f = dataUrlToJpegFile(dataUrl, `simulacro_foto_${i + 1}.jpg`);
        if (f) files.push(f);
      });
      if (files.length > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files })) {
        await navigator.share({
          title: result.report.title,
          text: result.message,
          files,
        });
        setShareFeedback('Compartido con la Hoja A9 y fotos adjuntas desde el menú del dispositivo.');
        return true;
      }
      return false;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setShareFeedback('Envío cancelado. Puedes enviarlo ahora por WhatsApp o correo.');
      }
      return false;
    }
  };

  const handleSubmit = async (sendToRaul: boolean) => {
    if (!liveValidation.valid) {
      setErrorMsg(liveValidation.error || 'Revisa los números introducidos.');
      return;
    }
    if (aciertosStr.trim() === '' && fallosStr.trim() === '' && !a9Summary) {
      setErrorMsg('Introduce al menos los aciertos o fallos del simulacro, o sube tu Hoja A9.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setShareFeedback(null);
    try {
      const result = await onSaveCorrection({
        simulacroId: selectedId === 'paper' ? 'paper' : selectedId,
        customTitle: selectedId === 'paper' ? customTitle : undefined,
        totalQuestions,
        aciertos: liveValidation.aciertos,
        fallos: liveValidation.fallos,
        blancas: liveValidation.blancas,
        notes,
        photos: photos.map((p) => p.dataUrl),
        markSentToCoach: sendToRaul,
        ...(a9Image ? { answerSheetImage: a9Image } : {}),
        ...(a9Summary
          ? {
              failedQuestions: a9Summary.failedQuestions,
              blankQuestions: a9Summary.blankQuestions,
              errorsByTopic: a9Summary.errorsByTopic,
              blockStats: a9Summary.blockStats,
            }
          : {}),
        ...(a9Answers ? { gradedAnswers: a9Answers } : {}),
      });

      setSavedResult(result);

      if (sendToRaul) {
        const sharedNatively = await tryNativeShare(result);
        if (!sharedNatively && typeof document !== 'undefined') {
          const waHref = buildWhatsAppDirectUrl(prefs.raulPhone, result.message);
          const link = document.createElement('a');
          link.href = waHref;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          document.body.appendChild(link);
          link.click();
          link.remove();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar la corrección.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyMessage = async () => {
    if (!savedResult) return;
    try {
      await navigator.clipboard.writeText(savedResult.message);
      setCopiedMessage(true);
      window.setTimeout(() => setCopiedMessage(false), 2200);
    } catch {
      setShareFeedback('No se pudo copiar automáticamente. Selecciona el texto manualmente.');
    }
  };

  const canNativeShareFiles =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  const whatsappUrl = savedResult
    ? buildWhatsAppDirectUrl(prefs.raulPhone, savedResult.message)
    : '';
  const mailtoUrl = savedResult
    ? buildMailtoReportUrl(prefs.raulEmail, savedResult.report.title, savedResult.message)
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Registro de corrección del simulacro"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(false);
      }}
    >
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#223047] bg-[#0d1421] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#1d2a3f] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-400">
              Simulacro Oficial CNP
            </p>
            <h2 className="mt-0.5 text-lg font-bold tracking-tight text-white">
              Registro de corrección del simulacro
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onClose(false)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#24344d] bg-[#131d2e] text-slate-400 transition-colors hover:border-slate-500 hover:text-white"
            aria-label="Cerrar ventana"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {savedResult ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-emerald-200">
                    Corrección guardada en tu historial y sincronizada para Raúl
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    {savedResult.report.title} ·{' '}
                    <span className="font-semibold text-white tabular-nums">
                      {savedResult.report.nota.toFixed(2)} / 10
                    </span>{' '}
                    ({savedResult.report.aciertos} aciertos · {savedResult.report.fallos} fallos ·{' '}
                    {savedResult.report.blancas} blancas)
                  </p>
                  {shareFeedback && (
                    <p className="mt-1.5 text-xs text-blue-300">{shareFeedback}</p>
                  )}
                </div>
              </div>

              {/* Message Preview */}
              <div className="rounded-xl border border-[#223047] bg-[#090e17] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Resumen preparado para Raúl
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {savedResult.report.photos.length} foto
                    {savedResult.report.photos.length === 1 ? '' : 's'} adjunta
                    {savedResult.report.photos.length === 1 ? '' : 's'}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-200">
                  {savedResult.message}
                </pre>
              </div>

              {/* Quick Send Buttons */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
                >
                  <MessageCircle className="h-4 w-4 shrink-0" />
                  Abrir WhatsApp
                </a>

                <a
                  href={mailtoUrl}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#2a3b57] bg-[#131d2e] px-4 py-2.5 text-sm font-semibold text-slate-100 transition-colors hover:border-blue-500/60 hover:bg-[#19263c] whitespace-nowrap"
                >
                  <Mail className="h-4 w-4 shrink-0 text-blue-400" />
                  Enviar por correo
                </a>

                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#2a3b57] bg-[#131d2e] px-4 py-2.5 text-sm font-semibold text-slate-100 transition-colors hover:border-slate-500 hover:bg-[#19263c] whitespace-nowrap"
                >
                  {copiedMessage ? (
                    <>
                      <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                      Copiado al portapapeles
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4 shrink-0 text-slate-400" />
                      Copiar mensaje + enlace
                    </>
                  )}
                </button>

                <a
                  href={savedResult.reportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#2a3b57] bg-[#131d2e] px-4 py-2.5 text-sm font-semibold text-slate-100 transition-colors hover:border-blue-500/60 hover:bg-[#19263c] whitespace-nowrap"
                >
                  <ExternalLink className="h-4 w-4 shrink-0 text-blue-400" />
                  Ver reporte online
                </a>
              </div>

              {canNativeShareFiles && (savedResult.report.photos.length > 0 || Boolean(savedResult.report.answerSheetImage)) && (
                <button
                  type="button"
                  onClick={() => void tryNativeShare(savedResult)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/10 px-4 py-2.5 text-xs font-semibold text-blue-200 transition-colors hover:bg-blue-500/20"
                >
                  <Share2 className="h-4 w-4 shrink-0" />
                  Adjuntar Hoja A9 y fotos vía menú compartir móvil
                </button>
              )}

              {!prefs.raulPhone && (
                <p className="text-xs text-slate-400">
                  Consejo: guarda el número de WhatsApp de Raúl en la sección de simulacros para que se abra su chat directo sin tener que elegir contacto.
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Simulacro selector */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-300" htmlFor="sim-correction-select">
                  Simulacro a corregir
                </label>
                <select
                  id="sim-correction-select"
                  value={selectedId}
                  onChange={(e) => setSelectedId(e.target.value)}
                  className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3.5 py-2.5 text-sm text-white outline-none transition-colors focus:border-blue-500"
                >
                  {simulacros.map((sim) => {
                    const statusLabel =
                      sim.status === 'corregido' && typeof sim.nota === 'number'
                        ? `Corregido · ${sim.nota.toFixed(2)}/10`
                        : 'Pendiente';
                    return (
                      <option key={sim.id} value={sim.id}>
                        {sim.title} · Modelo {sim.model} · {formatShortSpanishDate(sim.createdAt)} ({statusLabel})
                      </option>
                    );
                  })}
                  <option value="paper">Simulacro en papel (externo)</option>
                </select>

                {selectedId === 'paper' && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_130px]">
                    <input
                      type="text"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      maxLength={120}
                      placeholder="Nombre del simulacro en papel"
                      className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3.5 py-2 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
                    />
                    <div className="relative">
                      <input
                        type="number"
                        min={1}
                        max={150}
                        value={paperTotal}
                        onChange={(e) => handlePaperTotalChange(e.target.value)}
                        aria-label="Total de preguntas"
                        className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3 py-2 pr-14 text-sm text-white tabular-nums outline-none focus:border-blue-500"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">
                        preg.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Hoja A9 OCR + Quick Editable 1-100 Grid */}
              <AnswerSheetA9Editor
                pack={selectedPack}
                answers={a9Answers}
                answerSheetImage={a9Image}
                doubtfulNumbers={a9DoubtfulNumbers}
                defaultExpanded={initialStartWithA9}
                onAnswersChange={handleA9AnswersChange}
                onAnswerSheetImageChange={setA9Image}
                onDoubtfulNumbersChange={setA9DoubtfulNumbers}
              />

              {/* Numeric inputs + live score */}
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#1f2d44] bg-[#0a101b] p-4 sm:grid-cols-[1fr_160px] sm:items-center">
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="sim-aciertos-input"
                      className="mb-1 block text-xs font-semibold text-emerald-400"
                    >
                      Aciertos
                    </label>
                    <input
                      id="sim-aciertos-input"
                      type="text"
                      inputMode="numeric"
                      value={aciertosStr}
                      onChange={(e) => handleAciertosChange(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3 py-2.5 text-center text-lg font-bold text-white tabular-nums outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sim-fallos-input"
                      className="mb-1 block text-xs font-semibold text-rose-400"
                    >
                      Fallos
                    </label>
                    <input
                      id="sim-fallos-input"
                      type="text"
                      inputMode="numeric"
                      value={fallosStr}
                      onChange={(e) => handleFallosChange(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3 py-2.5 text-center text-lg font-bold text-white tabular-nums outline-none focus:border-rose-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sim-blancas-input"
                      className="mb-1 block text-xs font-semibold text-slate-400"
                    >
                      Blancas
                    </label>
                    <input
                      id="sim-blancas-input"
                      type="text"
                      inputMode="numeric"
                      value={blancasStr}
                      onChange={(e) => handleBlancasChange(e.target.value)}
                      placeholder={String(totalQuestions)}
                      className="w-full rounded-xl border border-[#263650] bg-[#111927] px-3 py-2.5 text-center text-lg font-bold text-slate-200 tabular-nums outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Live score over 10 (NO nota de corte) */}
                <div className="flex flex-col items-center justify-center rounded-xl border border-[#24344d] bg-[#111927] px-4 py-3 text-center">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Nota sobre 10
                  </span>
                  <div className="mt-1 flex items-baseline justify-center gap-1 tabular-nums">
                    <span className="text-3xl font-extrabold tracking-tight text-white">
                      {liveValidation.valid ? liveValidation.nota.toFixed(2) : '—'}
                    </span>
                    <span className="text-xs font-semibold text-slate-400">/ 10</span>
                  </div>
                  <span className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                    {liveValidation.aciertos + liveValidation.fallos + liveValidation.blancas} /{' '}
                    {totalQuestions} preg.
                  </span>
                </div>
              </div>

              {!liveValidation.valid && liveValidation.error && (
                <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  {liveValidation.error}
                </p>
              )}

              {/* Optional observations */}
              <div className="space-y-1.5">
                <label htmlFor="sim-notes-input" className="block text-xs font-semibold text-slate-300">
                  Observaciones (opcional)
                </label>
                <textarea
                  id="sim-notes-input"
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. Fallos concentrados en Tema 10 y plazos de procedimiento administrativo..."
                  className="w-full resize-none rounded-xl border border-[#263650] bg-[#111927] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>

              {/* Multi-photo upload with client-side compression */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-300">
                      Fotos del examen (hoja de respuestas y fallos)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Compresión automática ligera (máx. {MAX_SIMULACRO_REPORT_PHOTOS} fotos · 0 €)
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={compressing || photos.length >= MAX_SIMULACRO_REPORT_PHOTOS}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#2a3c58] bg-[#131e30] px-3 py-2 text-xs font-semibold text-blue-200 transition-colors hover:border-blue-500/60 hover:bg-[#192740] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                  >
                    {compressing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    {compressing ? 'Comprimiendo...' : `Añadir fotos (${photos.length}/${MAX_SIMULACRO_REPORT_PHOTOS})`}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePhotoFilesSelected}
                    className="hidden"
                    data-testid="simulacro-photo-input"
                  />
                </div>

                {photos.length > 0 && (
                  <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
                    {photos.map((photo, idx) => (
                      <div
                        key={photo.id}
                        className="group relative aspect-square overflow-hidden rounded-xl border border-[#24344d] bg-[#090e17]"
                      >
                        <img
                          src={photo.dataUrl}
                          alt={`Foto del examen ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 tabular-nums">
                          {Math.max(1, Math.round(photo.sizeBytes / 1024))} KB
                        </span>
                        <button
                          type="button"
                          onClick={() => removePhotoAt(idx)}
                          aria-label={`Quitar foto ${idx + 1}`}
                          className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-lg bg-black/80 text-slate-200 transition-colors hover:bg-rose-600 hover:text-white"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  {errorMsg}
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#1d2a3f] bg-[#0a101b] px-5 py-3.5">
          {savedResult ? (
            <button
              type="button"
              onClick={() => onClose(false)}
              className="ml-auto inline-flex items-center justify-center rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
            >
              Finalizar
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onClose(true)}
                className="rounded-xl px-3 py-2 text-xs font-medium text-slate-400 transition-colors hover:bg-[#131d2e] hover:text-slate-200 whitespace-nowrap"
              >
                Más tarde
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving || compressing || !liveValidation.valid}
                  onClick={() => void handleSubmit(false)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#2a3b57] bg-[#131d2e] px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-slate-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  Solo guardar
                </button>
                <button
                  type="button"
                  disabled={saving || compressing || !liveValidation.valid}
                  onClick={() => void handleSubmit(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Guardar y enviar a Raúl
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
