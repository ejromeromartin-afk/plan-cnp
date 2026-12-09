import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileText,
  Loader2,
  Printer,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { StudyQuestion, StudySourceFilter, StudyStateData } from '../types/study';
import { isDriveSourceQuestion } from '../utils/driveAppsScriptBank';
import {
  finalizePaperSimulacroPack,
  isEligibleTeoriaQuestion,
  previewPaperSimulacroDistribution,
  selectPaperSimulacroCandidates,
  type PaperSimulacroScope,
} from '../utils/paperSimulacroBuilder';
import {
  applyAiVerificationVerdicts,
  type AiVerificationVerdict,
  type SimulacroVerificationReport,
} from '../utils/simulacroQualityFilter';
import {
  generatePaperSimulacroPdf,
  type GeneratedPaperSimulacroPdf,
} from '../lib/paperSimulacroPdf';
import { getCorrectOptionIndex } from '../utils/studyQuestionV2';
import {
  formatEdupolSimCode,
  getNextPrintableSimNumber,
  nextSimNumberToLastUsedCounter,
  PRINTABLE_SIM_AUTO_ALT_STORAGE_KEY,
  resolvePrintableModelLetter,
} from '../utils/printableSimCounter';
import {
  OfficialSimulacroCoverSheet,
  PrintableSimulacroDocument,
} from './PrintableSimulacroDocument';

interface StudyPaperSimulacroCardProps {
  allQuestions: StudyQuestion[];
  customQuestionsCount: number;
  studyState: StudyStateData;
  onConsumePrintableSimNumber: () => number;
  onSetPrintableSimCounter: (nextLastUsed: number) => void;
  onPreviewGeneratedPdf: (pdfBytes: Uint8Array, fileName: string, subtitle: string) => void;
  onToast: (msg: string) => void;
}

type GenerationPhase = 'idle' | 'verifying' | 'rendering';

function loadAutoAlternatePref(): boolean {
  try {
    return window.localStorage.getItem(PRINTABLE_SIM_AUTO_ALT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export const StudyPaperSimulacroCard: React.FC<StudyPaperSimulacroCardProps> = ({
  allQuestions,
  customQuestionsCount,
  studyState,
  onConsumePrintableSimNumber,
  onSetPrintableSimCounter,
  onPreviewGeneratedPdf,
  onToast,
}) => {
  const [scope, setScope] = useState<PaperSimulacroScope>('oficial');
  const [sourceFilter, setSourceFilter] = useState<StudySourceFilter>('all');
  const [modelo, setModelo] = useState<'A' | 'B'>('A');
  const [autoAlternateModel, setAutoAlternateModel] = useState<boolean>(loadAutoAlternatePref);
  const [phase, setPhase] = useState<GenerationPhase>('idle');
  const [lastPdf, setLastPdf] = useState<GeneratedPaperSimulacroPdf | null>(null);
  const [showReportDetails, setShowReportDetails] = useState(false);
  const [counterEditorOpen, setCounterEditorOpen] = useState(false);
  const [counterInput, setCounterInput] = useState('');
  const [coverPreviewOpen, setCoverPreviewOpen] = useState(false);

  const nextSimNumber = getNextPrintableSimNumber(studyState.printableSimCounter);
  const nextSimCode = formatEdupolSimCode(nextSimNumber);
  const effectiveUpcomingModel = resolvePrintableModelLetter(
    modelo,
    autoAlternateModel,
    nextSimNumber
  );

  const teoriaQuestions = useMemo(
    () => allQuestions.filter(isEligibleTeoriaQuestion),
    [allQuestions]
  );
  const driveTeoriaQuestions = useMemo(
    () => teoriaQuestions.filter((q) => isDriveSourceQuestion(q)),
    [teoriaQuestions]
  );
  const activeTeoriaPool = sourceFilter === 'drive' ? driveTeoriaQuestions : teoriaQuestions;
  const wrongCount = useMemo(
    () => activeTeoriaPool.filter((q) => Boolean(studyState.wrongMap[q.id])).length,
    [activeTeoriaPool, studyState.wrongMap]
  );
  const distributionPreview = useMemo(
    () =>
      allQuestions.length > 0
        ? previewPaperSimulacroDistribution(allQuestions, studyState, {
            count: 100,
            scope,
            sourceFilter,
            modelo: effectiveUpcomingModel,
          })
        : null,
    [allQuestions, studyState, scope, sourceFilter, effectiveUpcomingModel]
  );
  const generating = phase !== 'idle';

  const handleToggleAutoAlternate = () => {
    setAutoAlternateModel((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PRINTABLE_SIM_AUTO_ALT_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleOpenCounterEditor = () => {
    setCounterInput(String(nextSimNumber));
    setCounterEditorOpen((prev) => !prev);
  };

  const handleSaveManualCounter = (e: React.FormEvent) => {
    e.preventDefault();
    const desiredNext = Math.max(1, Math.min(100000, Math.floor(Number(counterInput)) || 1));
    onSetPrintableSimCounter(nextSimNumberToLastUsedCounter(desiredNext));
    setCounterEditorOpen(false);
    onToast(`Próximo simulacro ajustado a ${formatEdupolSimCode(desiredNext)}`);
  };

  const handleResetCounter = () => {
    onSetPrintableSimCounter(0);
    setCounterInput('1');
    setCounterEditorOpen(false);
    onToast('Contador reiniciado a Edupol sim-1');
  };

  const triggerDownload = (pdfBytes: Uint8Array, fileName: string) => {
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Keep blob URL alive 60s so Safari iOS / iPadOS / Android tablets finish downloading 8-10MB A9 PDFs
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const handleGenerate = async () => {
    if (activeTeoriaPool.length === 0) {
      onToast(
        sourceFilter === 'drive'
          ? 'No hay preguntas de Teoría sincronizadas desde Drive. Sincroniza el banco desde Drive o cambia el origen a "Todo el banco".'
          : 'No hay preguntas de Teoría (Temas 1–45) en el banco. Importa preguntas de Teoría antes de generar el PDF.'
      );
      return;
    }

    setPhase('verifying');
    setShowReportDetails(false);

    try {
      // Stage 1: Strict TEORIA filter, deterministic audit, deduplication & balanced 1-45 topic selection
      const selection = selectPaperSimulacroCandidates(allQuestions, studyState, {
        count: 100,
        scope,
        sourceFilter,
        modelo: effectiveUpcomingModel,
        cutoff: studyState.cutoff,
      });

      if (selection.allCleanQuestions.length === 0) {
        onToast(
          'No hay preguntas válidas de Teoría (Temas 1–45) tras el filtro de calidad. Revisa tu banco.'
        );
        return;
      }

      // Stage 2: Server-side legal & factual verification pass (BOE 2026) via Gemini
      let verifiedQuestions = selection.selected;
      let aiVerified = false;
      let aiFixedCount = 0;
      let aiRejectedCount = 0;
      let aiReplacedCount = 0;
      let aiWarning: string | undefined;
      const reportNotes: SimulacroVerificationReport['notes'] = [];

      try {
        const res = await fetch('/api/study/verify-simulacro', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            questions: selection.selected.map((q) => ({
              id: q.id,
              tema: q.tema ?? 1,
              enunciado: q.enunciado,
              opciones: q.opciones.map((o) => o.texto),
              correcta: getCorrectOptionIndex(q.opciones),
              ref: q.retroalimentacion.slice(0, 160),
            })),
          }),
        });

        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          data?: { verdicts?: AiVerificationVerdict[]; checkedCount?: number };
        } | null;

        if (res.ok && json?.ok && Array.isArray(json.data?.verdicts)) {
          aiVerified = true;
          const applied = applyAiVerificationVerdicts(
            selection.selected,
            json.data.verdicts,
            selection.reservePool
          );
          verifiedQuestions = applied.verifiedQuestions;
          aiFixedCount = applied.fixedCount;
          aiRejectedCount = applied.rejectedCount;
          aiReplacedCount = applied.replacedCount;
          reportNotes.push(...applied.notes);
        } else {
          aiWarning =
            json?.error ||
            'Verificación jurídica con IA no disponible ahora; se aplicó el filtro estructural y de duplicados.';
        }
      } catch {
        aiWarning =
          'Sin conexión con el servicio de verificación IA; se aplicó el filtro estructural y de duplicados.';
      }

      if (selection.filterResult.rejectedCount > 0) {
        reportNotes.push({
          questionId: 'filter_rejected',
          action: 'rejected',
          reason: `${selection.filterResult.rejectedCount} pregunta(s) con estructura incompleta, opciones duplicadas o texto corrupto excluidas antes de maquetar.`,
        });
      }
      if (selection.filterResult.duplicatesRemovedCount > 0) {
        reportNotes.push({
          questionId: 'filter_dups',
          action: 'rejected',
          reason: `${selection.filterResult.duplicatesRemovedCount} pregunta(s) duplicada(s) eliminadas del banco candidato.`,
        });
      }
      if (selection.filterResult.autoSanitizedCount > 0) {
        reportNotes.push({
          questionId: 'filter_sanitized',
          action: 'sanitized',
          reason: `${selection.filterResult.autoSanitizedCount} pregunta(s) limpiadas automáticamente de prefijos duplicados o cortes de OCR.`,
        });
      }

      const verificationReport: SimulacroVerificationReport = {
        checkedCount: selection.selected.length,
        deterministicRejectedCount: selection.filterResult.rejectedCount,
        deterministicSanitizedCount: selection.filterResult.autoSanitizedCount,
        duplicatesRemovedCount: selection.filterResult.duplicatesRemovedCount,
        aiVerified,
        aiFixedCount,
        aiRejectedCount,
        aiReplacedCount,
        aiWarning,
        notes: reportNotes,
      };

      setPhase('rendering');

      // Assign correlative Edupol sim-X number right before rendering the final booklet + A9 sheets
      const assignedSimNumber = onConsumePrintableSimNumber();
      const assignedModelo = resolvePrintableModelLetter(
        modelo,
        autoAlternateModel,
        assignedSimNumber
      );

      const pack = finalizePaperSimulacroPack(
        verifiedQuestions,
        selection.allCleanQuestions,
        studyState,
        {
          count: 100,
          scope,
          sourceFilter,
          modelo: assignedModelo,
          simNumber: assignedSimNumber,
          cutoff: studyState.cutoff,
          verificationReport,
        }
      );

      const generated = await generatePaperSimulacroPdf(pack);
      setLastPdf(generated);
      triggerDownload(generated.pdfBytes, generated.fileName);

      const auditBits: string[] = [];
      if (aiFixedCount > 0) auditBits.push(`${aiFixedCount} corregidas`);
      if (aiReplacedCount > 0) auditBits.push(`${aiReplacedCount} sustituidas`);
      else if (aiRejectedCount > 0) auditBits.push(`${aiRejectedCount} descartadas`);
      const auditSummary =
        auditBits.length > 0
          ? ` · Filtro: ${auditBits.join(', ')}`
          : aiVerified
          ? ' · 100% verificadas'
          : ' · Filtro estructural aplicado';

      onToast(
        `${generated.pack.examCode} listo (${generated.pageCount} págs.)${auditSummary}`
      );
    } catch (err) {
      onToast(
        err instanceof Error
          ? `Error generando el PDF: ${err.message}`
          : 'No se pudo generar el PDF del simulacro.'
      );
    } finally {
      setPhase('idle');
    }
  };

  const report = lastPdf?.pack.verificationReport;
  const totalAdjustments =
    (report?.aiFixedCount || 0) +
    (report?.aiRejectedCount || 0) +
    (report?.deterministicRejectedCount || 0) +
    (report?.duplicatesRemovedCount || 0);

  return (
    <section
      aria-label="Generador de simulacros oficiales en papel"
      data-testid="paper-simulacro-card"
      className="rounded-2xl bg-[#111927] border border-sky-400/35 p-5 space-y-4"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="inline-flex items-center gap-1.5 text-sky-400">
            <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-bold uppercase tracking-wider whitespace-nowrap">
              Simulacro en papel
            </span>
          </div>
          <span className="text-[11px] font-mono-num text-slate-400 whitespace-nowrap">
            Escala Básica · 100 preg.
          </span>
        </div>
        <h2 className="font-display text-2xl font-bold text-white leading-tight">
          Crear simulacro oficial PDF
        </h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          Portada oficial limpia <strong className="text-white">(44ª Promoción)</strong> con
          numeración correlativa, cuadernillo de 100 preguntas y una única{' '}
          <strong className="text-white">hoja A9 completa</strong> (soluciones).
        </p>
      </div>

      {/* Correlative Counter Strip (Edupol sim-X) + Discreet Adjust / Cover Preview */}
      <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Identificador correlativo
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span
                data-testid="next-sim-code"
                className="font-mono-num text-sm font-bold text-amber-300"
              >
                {nextSimCode}
              </span>
              <span className="text-[11px] text-slate-400">
                Modelo {effectiveUpcomingModel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setCoverPreviewOpen(true)}
              data-testid="preview-a4-cover-btn"
              title="Vista previa de la portada oficial A4"
              className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400/60 text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-sky-400" />
              <span>Portada</span>
            </button>
            <button
              type="button"
              onClick={handleOpenCounterEditor}
              data-testid="toggle-sim-counter-editor-btn"
              aria-expanded={counterEditorOpen}
              title="Ajustar o reiniciar numeración correlativa"
              className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                counterEditorOpen
                  ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                  : 'bg-[#111927] border-[#223047] text-slate-300 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Nº</span>
            </button>
          </div>
        </div>

        {counterEditorOpen && (
          <form
            onSubmit={handleSaveManualCounter}
            data-testid="sim-counter-editor-form"
            className="pt-2 border-t border-[#1d2a40] flex flex-wrap items-center gap-2"
          >
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 flex-1 min-w-[140px]">
              <span className="whitespace-nowrap">Próximo nº:</span>
              <input
                type="number"
                min={1}
                max={100000}
                value={counterInput}
                onChange={(e) => setCounterInput(e.target.value)}
                data-testid="sim-counter-input"
                className="w-20 min-h-[34px] px-2 rounded-lg bg-[#111927] border border-[#2a3b58] font-mono-num text-xs text-white outline-none focus:border-sky-400"
              />
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                data-testid="sim-counter-save-btn"
                className="min-h-[34px] px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold cursor-pointer"
              >
                Aplicar
              </button>
              <button
                type="button"
                onClick={handleResetCounter}
                data-testid="sim-counter-reset-btn"
                title="Reiniciar a Edupol sim-1"
                className="min-h-[34px] px-2 rounded-lg bg-[#111927] border border-[#2a3b58] text-slate-300 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>sim-1</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Question Selection + Official Model (A / B) */}
      <div className="space-y-2.5">
        <div>
          <label
            htmlFor="paper-simulacro-scope"
            className="block text-[11px] font-semibold text-slate-400 mb-1"
          >
            Selección de preguntas (solo Teoría T1–T45)
          </label>
          <select
            id="paper-simulacro-scope"
            value={scope}
            onChange={(e) => setScope(e.target.value as PaperSimulacroScope)}
            className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-sky-400 cursor-pointer"
          >
            <option value="oficial">Simulacro Oficial CNP (60/20/20 · T1–T45)</option>
            {customQuestionsCount > 0 && (
              <option value="custom">
                Banco completo aleatorio ({activeTeoriaPool.length} Teoría · sin cuotas 60/20/20)
              </option>
            )}
            {wrongCount > 0 && (
              <option value="fallos">Refuerzo de fallos activos ({wrongCount} fallos)</option>
            )}
            <option value="bloqueA">Bloque A · Jurídicas (T1–T26)</option>
            <option value="bloqueB">Bloque B · Sociales (T27–T37)</option>
            <option value="bloqueC">Bloque C · Técnico-Científicas (T38–T45)</option>
          </select>
        </div>

        {/* Source / Origin filter (Todo el banco vs Solo archivos reales de Drive) */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold text-slate-400">
            Origen de preguntas
          </span>
          <div
            role="radiogroup"
            aria-label="Origen de preguntas para el simulacro en papel"
            className="grid grid-cols-2 gap-1.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={sourceFilter === 'all'}
              data-testid="paper-source-filter-all"
              onClick={() => setSourceFilter('all')}
              className={`min-h-[36px] px-2.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                sourceFilter === 'all'
                  ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                  : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              Todo el banco ({teoriaQuestions.length})
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={sourceFilter === 'drive'}
              data-testid="paper-source-filter-drive"
              onClick={() => setSourceFilter('drive')}
              className={`min-h-[36px] px-2.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                sourceFilter === 'drive'
                  ? 'bg-emerald-400/15 border-emerald-400 text-emerald-200'
                  : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              Solo Drive ({driveTeoriaQuestions.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-400 whitespace-nowrap">
            Modelo portada
          </span>
          <div className="flex items-center gap-1.5">
            <div
              role="radiogroup"
              aria-label="Modelo de examen (A o B)"
              className="grid grid-cols-2 gap-1.5 shrink-0"
            >
              {(['A', 'B'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={!autoAlternateModel && modelo === m}
                  data-testid={`paper-simulacro-model-${m}`}
                  onClick={() => {
                    if (autoAlternateModel) handleToggleAutoAlternate();
                    setModelo(m);
                  }}
                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    !autoAlternateModel && modelo === m
                      ? 'bg-sky-400 border-sky-300 text-slate-950'
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  Modelo {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleToggleAutoAlternate}
              aria-pressed={autoAlternateModel}
              data-testid="paper-simulacro-auto-alt-btn"
              title="Alternar automáticamente entre Modelo A (impar) y Modelo B (par)"
              className={`min-h-[36px] px-2.5 rounded-xl border text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                autoAlternateModel
                  ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                  : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              Auto A/B
            </button>
          </div>
        </div>
      </div>

      {/* Pre-Export Topic Distribution Preview / Warning */}
      {distributionPreview && distributionPreview.warningMessage ? (
        <div
          role="status"
          data-testid="paper-simulacro-distribution-warning"
          className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3 py-2.5 flex items-start gap-2 text-[11px] text-amber-200 leading-relaxed"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{distributionPreview.warningMessage}</p>
            {distributionPreview.excludedNonTeoriaCount > 0 && (
              <p className="text-[10.5px] text-amber-300/80">
                Se excluyen automáticamente {distributionPreview.excludedNonTeoriaCount} pregunta(s) de Inglés/Psicotécnicos.
              </p>
            )}
          </div>
        </div>
      ) : distributionPreview && distributionPreview.availableTeoriaCount > 0 ? (
        <div
          data-testid="paper-simulacro-distribution-ok"
          className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300"
        >
          <span>
            Reparto equilibrado:{' '}
            <strong className="text-emerald-300">
              {distributionPreview.distinctTopicsCount}/{distributionPreview.totalOfficialTopics} temas
            </strong>{' '}
            · máx.{' '}
            <strong className="text-white">{distributionPreview.maxPerTopic}/tema</strong>
          </span>
          {distributionPreview.excludedNonTeoriaCount > 0 && (
            <span className="text-[10px] text-slate-400">
              Solo Teoría ({distributionPreview.excludedNonTeoriaCount} Inglés/Psico excluidas)
            </span>
          )}
        </div>
      ) : null}

      {/* Primary Generate Button */}
      <button
        type="button"
        disabled={generating}
        onClick={() => void handleGenerate()}
        data-testid="generate-paper-simulacro-btn"
        className="w-full min-h-[46px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        {phase === 'verifying' ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Comprobando preguntas antes de imprimir...
          </>
        ) : phase === 'rendering' ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Generando {nextSimCode} oficial...
          </>
        ) : (
          <>
            <FileText className="w-4 h-4" />
            Generar {nextSimCode} · PDF oficial
          </>
        )}
      </button>

      {/* Post-Generation Verification Report + Print Direct A4 + PDF / A9 Actions */}
      {lastPdf && (
        <div
          data-testid="paper-simulacro-result"
          className="rounded-xl bg-emerald-500/10 border border-emerald-400/35 p-3 space-y-2.5"
        >
          <div className="flex items-start gap-2 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-bold text-white truncate">
                {lastPdf.pack.examCode} · Modelo {lastPdf.pack.modelo} · {lastPdf.pageCount} páginas
              </div>
              <div className="text-[11px] text-emerald-200/90">
                Portada oficial + {lastPdf.questionPagesCount} págs. examen + Hoja A9 completa
              </div>
            </div>
          </div>

          {report && (
            <div
              data-testid="paper-simulacro-audit-summary"
              className="rounded-lg bg-[#090e17]/80 border border-[#223047] px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  {report.aiVerified ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  {report.aiVerified
                    ? `Filtro jurídico + estructural (${report.checkedCount} rev.)`
                    : `Filtro estructural (${report.checkedCount} rev.)`}
                </span>
                <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                  {totalAdjustments === 0
                    ? 'Sin errores'
                    : `${report.aiFixedCount} corr. · ${report.aiRejectedCount + report.deterministicRejectedCount} desc.`}
                </span>
              </div>

              {report.aiWarning && (
                <p className="text-[10px] text-amber-200/90 leading-snug">{report.aiWarning}</p>
              )}

              {report.notes.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowReportDetails((v) => !v)}
                    className="text-[10px] font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showReportDetails ? (
                      <>
                        <ChevronUp className="w-3 h-3" /> Ocultar detalles ({report.notes.length})
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3 h-3" /> Ver detalles del filtro ({report.notes.length})
                      </>
                    )}
                  </button>
                  {showReportDetails && (
                    <ul className="mt-1.5 space-y-1 max-h-36 overflow-y-auto pr-1 text-[10px] text-slate-300">
                      {report.notes.map((n, idx) => (
                        <li key={`${n.questionId}_${idx}`} className="leading-snug">
                          <span className="font-bold text-white">
                            {n.questionNumber ? `P${n.questionNumber}` : 'Banco'} ·{' '}
                            {n.action === 'fixed'
                              ? 'Corregida'
                              : n.action === 'replaced'
                              ? 'Sustituida'
                              : n.action === 'sanitized'
                              ? 'Limpiada'
                              : 'Descartada'}
                            :
                          </span>{' '}
                          {n.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  triggerDownload(lastPdf.pdfBytes, lastPdf.fileName);
                  onToast(`Descargando pack completo (${lastPdf.pack.examCode})`);
                }}
                className="min-h-[40px] px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Pack Completo PDF
              </button>
              <button
                type="button"
                data-testid="print-direct-a4-btn"
                onClick={() => window.print()}
                className="min-h-[40px] px-3 rounded-lg bg-white hover:bg-slate-100 text-slate-950 font-bold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                Imprimir directo (A4)
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                onPreviewGeneratedPdf(
                  lastPdf.pdfBytes,
                  lastPdf.fileName,
                  `Simulacro Oficial ${lastPdf.pack.examCode} · ${lastPdf.pageCount} págs.`
                )
              }
              className="w-full min-h-[38px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              Ver PDF completo ({lastPdf.pageCount} págs.)
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  triggerDownload(lastPdf.blankA9PdfBytes, lastPdf.blankA9FileName);
                  onToast(`Descargando Hoja A9 vacía (${lastPdf.pack.examCode})`);
                }}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] hover:border-sky-400 text-sky-300 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Hoja A9 vacía
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerDownload(lastPdf.solvedA9PdfBytes, lastPdf.solvedA9FileName);
                  onToast(`Descargando Plantilla A9 resuelta (${lastPdf.pack.examCode})`);
                }}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] hover:border-amber-400 text-amber-300 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Plantilla A9 resuelta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden @media print A4 document (always mounted for generated pack so window.print() prints pure B&W A4) */}
      <PrintableSimulacroDocument
        pack={lastPdf?.pack ?? null}
        questionPagesCount={lastPdf?.questionPagesCount}
      />

      {/* Official A4 Cover Preview Modal */}
      {coverPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vista previa de portada oficial A4"
          data-testid="a4-cover-preview-modal"
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCoverPreviewOpen(false);
          }}
        >
          <div className="w-full max-w-[540px] space-y-2.5 my-auto">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="text-xs font-bold text-white">
                Portada Oficial A4 · {lastPdf ? lastPdf.pack.examCode : nextSimCode} · Modelo{' '}
                {lastPdf ? lastPdf.pack.modelo : effectiveUpcomingModel}
              </div>
              <div className="flex items-center gap-2">
                {lastPdf && (
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-slate-200 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimir A4
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCoverPreviewOpen(false)}
                  aria-label="Cerrar vista previa de portada"
                  data-testid="close-cover-preview-btn"
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-[#111927] border border-[#2a3b58] text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="bg-white rounded-lg shadow-2xl overflow-hidden border border-slate-700 p-5 sm:p-7 aspect-[210/297] flex">
              <OfficialSimulacroCoverSheet
                examCode={lastPdf ? lastPdf.pack.examCode : nextSimCode}
                modelo={lastPdf ? lastPdf.pack.modelo : effectiveUpcomingModel}
                totalQuestions={lastPdf ? lastPdf.pack.totalQuestions : 100}
                questionPagesCount={lastPdf?.questionPagesCount}
                compactPreview
                className="w-full h-full"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

