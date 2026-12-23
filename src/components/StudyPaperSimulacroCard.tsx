import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  Pencil,
  Printer,
  RotateCcw,
  ScanLine,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { StudyQuestion, StudySourceFilter, StudyStateData } from '../types/study';
import { isDriveSourceQuestion } from '../utils/driveAppsScriptBank';
import {
  estimatePaperSimulacroDistributionFast,
  finalizePaperSimulacroPack,
  isEligibleTeoriaQuestion,
  selectPaperSimulacroCandidates,
  type PaperSimulacroPack,
  type PaperSimulacroScope,
} from '../utils/paperSimulacroBuilder';
import {
  applyAiVerificationVerdicts,
  type AiVerificationVerdict,
  type SimulacroVerificationReport,
} from '../utils/simulacroQualityFilter';
import {
  generatePaperSimulacroPdf,
  generateStandaloneA9Pdf,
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
  buildSimulacroReportUrl,
  formatShortSpanishDate,
  reconstructPaperSimulacroPack,
  type OfficialPdfSimulacroRecord,
  type SimulacroCoachPrefs,
  type TodayCorrectionSlot,
} from '../utils/officialPdfSimulacros';
import {
  OfficialSimulacroCoverSheet,
  PrintableSimulacroDocument,
} from './PrintableSimulacroDocument';
import { CustomCoverPreviewCanvas } from './CustomCoverPreviewCanvas';
import {
  DEFAULT_CUSTOM_COVER_STAMP,
  formatBytesCompact,
  resolveCustomCoverTitle,
  sanitizeCustomCoverStamp,
  validateCustomCoverPdfBytes,
  type CustomCoverStampConfig,
  type StoredCustomCoverPdf,
} from '../utils/customCoverPdf';
import {
  loadCustomCoverPdfFromIdb,
  saveCustomCoverPdfToIdb,
} from '../lib/localStudyBankDb';
import {
  SimulacroQuestionsEditorModal,
  type SimulacroQuestionsEditorSavePayload,
} from './SimulacroQuestionsEditorModal';
import {
  runWithSoftTimeout,
  toStudyQuestionFromPaperQuestion,
} from '../utils/simulacroQuestionEditor';

interface StudyPaperSimulacroCardProps {
  allQuestions: StudyQuestion[];
  customQuestionsCount: number;
  studyState: StudyStateData;
  onConsumePrintableSimNumber: () => number;
  onSetPrintableSimCounter: (nextLastUsed: number) => void;
  onPreviewGeneratedPdf: (pdfBytes: Uint8Array, fileName: string, subtitle: string) => void;
  officialSimulacros?: OfficialPdfSimulacroRecord[];
  officialSimulacrosLoading?: boolean;
  simulacroCoachPrefs?: SimulacroCoachPrefs;
  todayCorrectionSlot?: TodayCorrectionSlot;
  notificationPermission?: NotificationPermission | 'unsupported';
  onSimulacroGenerated?: (pack: PaperSimulacroPack, simNumber: number) => Promise<unknown> | void;
  onUpdateSimulacroQuestions?: (
    simId: string,
    updatedPack: PaperSimulacroPack
  ) => Promise<OfficialPdfSimulacroRecord | null> | void;
  onUpdateBankQuestion?: (
    updated: StudyQuestion
  ) => Promise<{ ok: boolean; syncedToCloud: boolean; errorMessage?: string }>;
  onBatchUpdateBankQuestions?: (
    updates: StudyQuestion[]
  ) => Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }>;
  onOpenCorrectionModal?: (simId?: string | null, options?: { startWithA9?: boolean }) => void;
  onToggleCorrectionAlarm?: (enabled: boolean) => Promise<void> | void;
  onUpdateSimulacroCoachPrefs?: (patch: Partial<SimulacroCoachPrefs>) => void;
  onEditorOpenChange?: (isOpen: boolean) => void;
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
  officialSimulacros = [],
  officialSimulacrosLoading = false,
  simulacroCoachPrefs,
  todayCorrectionSlot,
  notificationPermission = 'default',
  onSimulacroGenerated,
  onUpdateSimulacroQuestions,
  onUpdateBankQuestion,
  onBatchUpdateBankQuestions,
  onOpenCorrectionModal,
  onToggleCorrectionAlarm,
  onUpdateSimulacroCoachPrefs,
  onEditorOpenChange,
  onToast,
}) => {
  const [scope, setScope] = useState<PaperSimulacroScope>('oficial');
  const [sourceFilter, setSourceFilter] = useState<StudySourceFilter>('all');
  const [modelo, setModelo] = useState<'A' | 'B'>('A');
  const [autoAlternateModel, setAutoAlternateModel] = useState<boolean>(loadAutoAlternatePref);
  const [phase, setPhase] = useState<GenerationPhase>('idle');
  const [lastPdf, setLastPdf] = useState<GeneratedPaperSimulacroPdf | null>(null);
  const [lastGeneratedSimId, setLastGeneratedSimId] = useState<string | null>(null);
  const [showReportDetails, setShowReportDetails] = useState(false);
  const [counterEditorOpen, setCounterEditorOpen] = useState(false);
  const [counterInput, setCounterInput] = useState('');
  const [coverPreviewOpen, setCoverPreviewOpen] = useState(false);
  const [busyHistoryActionId, setBusyHistoryActionId] = useState<string | null>(null);
  const [solutionsModalData, setSolutionsModalData] = useState<{
    record: OfficialPdfSimulacroRecord;
    pack: PaperSimulacroPack;
  } | null>(null);
  const [questionsEditorState, setQuestionsEditorState] = useState<{
    simId: string | null;
    title: string;
    pack: PaperSimulacroPack;
    initialQuestionNumber: number;
  } | null>(null);
  const [savingQuestionEdits, setSavingQuestionEdits] = useState(false);
  const [savingQuestionPhaseLabel, setSavingQuestionPhaseLabel] = useState<string | null>(null);
  const [raulSettingsOpen, setRaulSettingsOpen] = useState(false);
  const [raulPhoneDraft, setRaulPhoneDraft] = useState<string>(simulacroCoachPrefs?.raulPhone || '');
  const [raulEmailDraft, setRaulEmailDraft] = useState<string>(simulacroCoachPrefs?.raulEmail || '');
  const [raulSavedTick, setRaulSavedTick] = useState(false);
  const [customCover, setCustomCover] = useState<StoredCustomCoverPdf | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void loadCustomCoverPdfFromIdb().then((stored) => {
      if (active && stored) {
        setCustomCover(stored);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!raulSettingsOpen) {
      setRaulPhoneDraft(simulacroCoachPrefs?.raulPhone || '');
      setRaulEmailDraft(simulacroCoachPrefs?.raulEmail || '');
    }
  }, [simulacroCoachPrefs?.raulPhone, simulacroCoachPrefs?.raulEmail, raulSettingsOpen]);

  const nextSimNumber = getNextPrintableSimNumber(studyState.printableSimCounter);
  const nextSimCode = formatEdupolSimCode(nextSimNumber);
  const effectiveUpcomingModel = resolvePrintableModelLetter(
    modelo,
    autoAlternateModel,
    nextSimNumber
  );
  const upcomingCoverTitle = resolveCustomCoverTitle(
    nextSimCode,
    nextSimNumber,
    customCover?.stamp.titlePrefix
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
  const isEditorOpen = Boolean(questionsEditorState);
  const onEditorOpenChangeRef = useRef(onEditorOpenChange);
  onEditorOpenChangeRef.current = onEditorOpenChange;
  const wasEditorOpenRef = useRef(false);

  useEffect(() => {
    if (isEditorOpen && !wasEditorOpenRef.current) {
      wasEditorOpenRef.current = true;
      onEditorOpenChangeRef.current?.(true);
    } else if (!isEditorOpen && wasEditorOpenRef.current) {
      wasEditorOpenRef.current = false;
      onEditorOpenChangeRef.current?.(false);
    }
  }, [isEditorOpen]);

  useEffect(() => {
    return () => {
      if (wasEditorOpenRef.current) {
        wasEditorOpenRef.current = false;
        onEditorOpenChangeRef.current?.(false);
      }
    };
  }, []);

  const wrongMapForPreview = scope === 'fallos' ? studyState.wrongMap : undefined;
  const distributionPreview = useMemo(
    () =>
      allQuestions.length > 0
        ? estimatePaperSimulacroDistributionFast(allQuestions, wrongMapForPreview, {
            count: 100,
            scope,
            sourceFilter,
          })
        : null,
    [allQuestions, wrongMapForPreview, scope, sourceFilter]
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

  const handleCustomCoverFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so selecting the same file again still triggers onChange
    e.target.value = '';
    if (!file) return;

    setUploadingCover(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      const validation = await validateCustomCoverPdfBytes(bytes);
      if (!validation.ok) {
        onToast(validation.error || 'No se pudo cargar el PDF de portada.');
        return;
      }

      const nextCover: StoredCustomCoverPdf = {
        fileName: file.name || 'portada.pdf',
        bytes,
        sizeBytes: bytes.byteLength,
        pageWidth: validation.pageWidth,
        pageHeight: validation.pageHeight,
        uploadedAt: new Date().toISOString(),
        stamp: customCover
          ? sanitizeCustomCoverStamp(customCover.stamp)
          : { ...DEFAULT_CUSTOM_COVER_STAMP },
      };

      setCustomCover(nextCover);
      await saveCustomCoverPdfToIdb(nextCover);
      onToast(`Portada guardada (${nextCover.fileName}). Solo se añadirá el nombre del simulacro.`);
    } catch {
      onToast('Error leyendo el archivo PDF de portada.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleUpdateCustomCoverStamp = (patch: Partial<CustomCoverStampConfig>) => {
    setCustomCover((prev) => {
      if (!prev) return prev;
      const updated: StoredCustomCoverPdf = {
        ...prev,
        stamp: sanitizeCustomCoverStamp({ ...prev.stamp, ...patch }),
      };
      void saveCustomCoverPdfToIdb(updated);
      return updated;
    });
  };

  const handleRemoveCustomCover = async () => {
    setCustomCover(null);
    await saveCustomCoverPdfToIdb(null);
    onToast('Portada personalizada eliminada. Se usará la portada oficial.');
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

      const generated = await generatePaperSimulacroPdf(pack, {
        coverTemplateBytes: customCover?.bytes,
        customCoverStamp: customCover?.stamp,
      });
      setLastPdf(generated);
      triggerDownload(generated.pdfBytes, generated.fileName);
      if (onSimulacroGenerated) {
        void Promise.resolve(onSimulacroGenerated(pack, assignedSimNumber)).then((saved) => {
          if (saved && typeof saved === 'object' && 'id' in saved && typeof (saved as { id?: unknown }).id === 'string') {
            setLastGeneratedSimId((saved as { id: string }).id);
          }
        });
      }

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

  const handleOpenHistoryPdf = async (
    record: OfficialPdfSimulacroRecord,
    mode: 'preview' | 'download' | 'solvedA9'
  ) => {
    const pack = reconstructPaperSimulacroPack(record);
    if (!pack) {
      onToast('No se pudieron recuperar las preguntas de este simulacro.');
      return;
    }
    setBusyHistoryActionId(`${record.id}_${mode}`);
    try {
      if (mode === 'solvedA9') {
        const standalone = await generateStandaloneA9Pdf(pack, 'solved');
        triggerDownload(standalone.pdfBytes, standalone.fileName);
        onToast(`Descargando Plantilla A9 resuelta (${record.title})`);
        return;
      }

      const generated = await generatePaperSimulacroPdf(pack, {
        coverTemplateBytes: customCover?.bytes ? new Uint8Array(customCover.bytes) : undefined,
        customCoverStamp: customCover?.stamp,
        includeStandaloneA9Sheets: false,
      });
      setLastPdf(generated);
      if (mode === 'download') {
        triggerDownload(generated.pdfBytes, generated.fileName);
        onToast(`Descargando ${record.title} (${generated.pageCount} págs.)`);
      } else {
        onPreviewGeneratedPdf(
          generated.pdfBytes,
          generated.fileName,
          `${record.title} · Modelo ${record.model} · ${generated.pageCount} págs.`
        );
      }
    } catch (err) {
      onToast(
        err instanceof Error
          ? `Error reconstruyendo PDF: ${err.message}`
          : 'No se pudo abrir el PDF del simulacro.'
      );
    } finally {
      setBusyHistoryActionId(null);
    }
  };

  const handleDownloadLastPdfStandaloneA9 = async (variant: 'blank' | 'solved') => {
    if (!lastPdf) return;
    const cachedBytes = variant === 'solved' ? lastPdf.solvedA9PdfBytes : lastPdf.blankA9PdfBytes;
    const cachedName = variant === 'solved' ? lastPdf.solvedA9FileName : lastPdf.blankA9FileName;
    if (cachedBytes && cachedBytes.byteLength > 0) {
      triggerDownload(cachedBytes, cachedName);
      onToast(
        variant === 'solved'
          ? `Descargando Plantilla A9 resuelta (${lastPdf.pack.examCode})`
          : `Descargando Hoja A9 vacía (${lastPdf.pack.examCode})`
      );
      return;
    }
    try {
      const built = await generateStandaloneA9Pdf(lastPdf.pack, variant);
      triggerDownload(built.pdfBytes, built.fileName);
      onToast(
        variant === 'solved'
          ? `Descargando Plantilla A9 resuelta (${lastPdf.pack.examCode})`
          : `Descargando Hoja A9 vacía (${lastPdf.pack.examCode})`
      );
    } catch (err) {
      onToast(
        err instanceof Error
          ? `Error generando Hoja A9: ${err.message}`
          : 'No se pudo generar la Hoja A9.'
      );
    }
  };

  const handleOpenSolutionsModal = (record: OfficialPdfSimulacroRecord) => {
    const pack = reconstructPaperSimulacroPack(record);
    if (!pack) {
      onToast('No se pudo cargar la plantilla de soluciones de este simulacro.');
      return;
    }
    setSolutionsModalData({ record, pack });
  };

  const handleOpenQuestionsEditorForHistory = (
    record: OfficialPdfSimulacroRecord,
    initialQuestionNumber = 1
  ) => {
    const pack = reconstructPaperSimulacroPack(record);
    if (!pack) {
      onToast('No se pudieron cargar las preguntas de este simulacro para editar.');
      return;
    }
    setSolutionsModalData(null);
    setQuestionsEditorState({
      simId: record.id,
      title: record.title,
      pack,
      initialQuestionNumber,
    });
  };

  const handleOpenQuestionsEditorForLastPdf = (initialQuestionNumber = 1) => {
    if (!lastPdf) return;
    const matchedSimId =
      lastGeneratedSimId ||
      officialSimulacros.find((s) => s.examCode === lastPdf.pack.examCode)?.id ||
      null;
    setQuestionsEditorState({
      simId: matchedSimId,
      title: lastPdf.pack.examCode,
      pack: lastPdf.pack,
      initialQuestionNumber,
    });
  };

  const handleSaveQuestionEdits = async (
    payload: SimulacroQuestionsEditorSavePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!questionsEditorState) return { ok: false, error: 'No hay ningún simulacro abierto.' };
    setSavingQuestionEdits(true);
    setSavingQuestionPhaseLabel('Guardando...');
    try {
      const targetSimId =
        questionsEditorState.simId ||
        officialSimulacros.find((s) => s.examCode === payload.updatedPack.examCode)?.id ||
        null;

      // 1. Save edited questions to the simulacro record (localStorage immediately + soft-timeout cloud sync)
      if (targetSimId && onUpdateSimulacroQuestions) {
        await runWithSoftTimeout(
          Promise.resolve(onUpdateSimulacroQuestions(targetSimId, payload.updatedPack)),
          2500
        );
      }

      // 2. Batch-update edited questions in the local question bank in ONE pass with soft-timeout guard
      let syncedBankCount = 0;
      if (payload.syncToBank && payload.editedQuestions.length > 0) {
        const studyUpdates = payload.editedQuestions.map((q) =>
          toStudyQuestionFromPaperQuestion(q)
        );
        if (onBatchUpdateBankQuestions) {
          const batchOutcome = await runWithSoftTimeout(
            onBatchUpdateBankQuestions(studyUpdates),
            2500
          );
          if (!batchOutcome.timedOut && batchOutcome.value?.ok) {
            syncedBankCount = batchOutcome.value.updatedCount;
          } else if (batchOutcome.timedOut) {
            syncedBankCount = studyUpdates.length;
          }
        } else if (onUpdateBankQuestion) {
          for (const u of studyUpdates) {
            const singleOutcome = await runWithSoftTimeout(onUpdateBankQuestion(u), 1500);
            if (singleOutcome.timedOut || singleOutcome.value?.ok) syncedBankCount += 1;
          }
        }
      }

      const editedCount = payload.editedQuestions.length;
      const bankNote = syncedBankCount > 0 ? ' y actualizadas en tu banco' : '';

      // 3. Only rebuild the main booklet PDF when explicitly requested (skip redundant standalone A9 builds to prevent RAM spikes)
      if (payload.regenerateAndDownload || !targetSimId) {
        setSavingQuestionPhaseLabel('Regenerando PDF...');
        // Yield one frame so the button spinner updates before PDF layout work
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 25);
        });
        const coverBytesCopy = customCover?.bytes ? new Uint8Array(customCover.bytes) : undefined;
        const regenerated = await generatePaperSimulacroPdf(payload.updatedPack, {
          coverTemplateBytes: coverBytesCopy,
          customCoverStamp: customCover?.stamp,
          includeStandaloneA9Sheets: false,
        });
        setLastPdf(regenerated);

        if (payload.regenerateAndDownload) {
          triggerDownload(regenerated.pdfBytes, regenerated.fileName);
        }
      } else if (lastPdf && lastPdf.pack.examCode === payload.updatedPack.examCode) {
        // Clear cached pre-edit PDF bytes so the user never accidentally downloads an outdated copy
        setLastPdf(null);
      }

      onToast(
        payload.regenerateAndDownload
          ? `Simulacro actualizado (${editedCount} cambio${editedCount === 1 ? '' : 's'}${bankNote}) y PDF regenerado.`
          : `Cambios guardados (${editedCount} pregunta${editedCount === 1 ? '' : 's'}${bankNote}).`
      );
      setQuestionsEditorState(null);
      return { ok: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? `No se pudieron guardar los cambios: ${err.message}`
          : 'No se pudieron guardar los cambios del simulacro.';
      onToast(msg);
      return { ok: false, error: msg };
    } finally {
      setSavingQuestionPhaseLabel(null);
      setSavingQuestionEdits(false);
    }
  };

  const handleSaveRaulContact = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSimulacroCoachPrefs?.({
      raulPhone: raulPhoneDraft.trim(),
      raulEmail: raulEmailDraft.trim(),
    });
    setRaulSavedTick(true);
    window.setTimeout(() => setRaulSavedTick(false), 1800);
    onToast('Datos de contacto de Raúl guardados.');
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
          {customCover ? (
            <>
              Usando tu <strong className="text-white">portada PDF personalizada</strong> (solo
              añade el nombre del simulacro), cuadernillo de 100 preguntas y una única{' '}
              <strong className="text-white">hoja A9 completa</strong> (soluciones).
            </>
          ) : (
            <>
              Portada oficial limpia <strong className="text-white">(44ª Promoción)</strong> con
              numeración correlativa, cuadernillo de 100 preguntas y una única{' '}
              <strong className="text-white">hoja A9 completa</strong> (soluciones).
            </>
          )}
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

      {/* Custom PDF Cover Upload / Active Cover Strip */}
      <div
        data-testid="custom-cover-pdf-panel"
        className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2.5 space-y-2"
      >
        <input
          ref={coverFileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          data-testid="custom-cover-pdf-input"
          onChange={(e) => void handleCustomCoverFileChange(e)}
          className="hidden"
        />

        {customCover ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Portada PDF personalizada
                </div>
                <div className="flex items-baseline gap-2 min-w-0">
                  <span
                    data-testid="custom-cover-filename"
                    className="text-xs font-bold text-white truncate"
                    title={customCover.fileName}
                  >
                    {customCover.fileName}
                  </span>
                  <span className="text-[10.5px] font-mono-num text-slate-400 shrink-0">
                    {formatBytesCompact(customCover.sizeBytes)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 truncate">
                  Solo añade:{' '}
                  <strong className="font-mono-num text-amber-300">{upcomingCoverTitle}</strong>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setCoverPreviewOpen(true)}
                data-testid="adjust-custom-cover-btn"
                className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-sky-400 text-[11px] font-semibold text-sky-300 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3 h-3 shrink-0" />
                <span>Ajustar</span>
              </button>
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverFileInputRef.current?.click()}
                data-testid="replace-custom-cover-btn"
                className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-amber-400 text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {uploadingCover ? (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                ) : (
                  <Upload className="w-3 h-3 shrink-0" />
                )}
                <span>Cambiar</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRemoveCustomCover()}
                data-testid="remove-custom-cover-btn"
                className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-rose-400/70 text-[11px] font-semibold text-slate-300 hover:text-rose-300 inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3 shrink-0" />
                <span>Quitar</span>
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                Portada del simulacro
              </span>
              <span className="text-[11px] text-slate-400">Oficial por defecto</span>
            </div>
            <button
              type="button"
              disabled={uploadingCover}
              onClick={() => coverFileInputRef.current?.click()}
              data-testid="upload-custom-cover-btn"
              className="w-full min-h-[40px] px-3 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/50 hover:border-sky-300 text-xs font-bold text-sky-200 hover:text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {uploadingCover ? (
                <Loader2 className="w-4 h-4 animate-spin text-sky-300 shrink-0" />
              ) : (
                <Upload className="w-4 h-4 text-sky-300 shrink-0" />
              )}
              <span>Subir portada PDF</span>
            </button>
            <p className="text-[10.5px] text-slate-400 leading-snug">
              Sube una vez tu portada en PDF: cada simulacro nuevo la usará y solo añadirá su nombre.
            </p>
          </div>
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
            <option value="bloqueB">Bloque B · Sociales (T27–T35)</option>
            <option value="bloqueC">Bloque C · Técnico-Científicas (T36–T45)</option>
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
                {lastPdf.usedCustomCover ? 'Tu portada PDF' : 'Portada oficial'} +{' '}
                {lastPdf.questionPagesCount} págs. examen + Hoja A9 completa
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
                onClick={() => void handleDownloadLastPdfStandaloneA9('blank')}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] hover:border-sky-400 text-sky-300 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Hoja A9 vacía
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadLastPdfStandaloneA9('solved')}
                className="min-h-[36px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] hover:border-amber-400 text-amber-300 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Plantilla A9 resuelta
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleOpenQuestionsEditorForLastPdf(1)}
              data-testid="edit-last-pdf-questions-btn"
              className="w-full min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-sky-400/45 hover:border-sky-300 text-sky-200 hover:text-white font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              Editar preguntas y respuestas
            </button>
          </div>
        </div>
      )}

      {/* Schedule-aware Correction Alarm + Raul Contact Strip */}
      <div
        data-testid="simulacro-alarm-and-raul-panel"
        className="rounded-xl bg-[#090e17] border border-[#223047] p-3 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2">
            {simulacroCoachPrefs?.alarmEnabled ? (
              <Bell className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <BellOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span className="text-xs font-semibold text-slate-200 leading-tight">
              Avisarme a la hora de corrección
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(simulacroCoachPrefs?.alarmEnabled)}
            data-testid="simulacro-alarm-toggle"
            onClick={() => void onToggleCorrectionAlarm?.(!simulacroCoachPrefs?.alarmEnabled)}
            className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              simulacroCoachPrefs?.alarmEnabled ? 'bg-sky-400' : 'bg-[#1d2a3f]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                simulacroCoachPrefs?.alarmEnabled ? 'translate-x-5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          {todayCorrectionSlot && todayCorrectionSlot.source !== 'default' ? (
            <span className="truncate" title={todayCorrectionSlot.blockTitle || undefined}>
              Horario de hoy:{' '}
              <strong className="text-sky-300 font-mono-num">{todayCorrectionSlot.timeHHMM}</strong>
              {todayCorrectionSlot.blockTitle ? ` · ${todayCorrectionSlot.blockTitle}` : ''}
            </span>
          ) : (
            <label className="inline-flex items-center gap-1.5">
              <span>Hora aviso por defecto:</span>
              <input
                type="time"
                aria-label="Hora por defecto de corrección"
                data-testid="simulacro-default-time-input"
                value={simulacroCoachPrefs?.defaultCorrectionTime || '20:00'}
                onChange={(e) =>
                  onUpdateSimulacroCoachPrefs?.({ defaultCorrectionTime: e.target.value })
                }
                className="rounded-md bg-[#111927] border border-[#24344d] px-1.5 py-0.5 text-[11px] font-mono-num text-white outline-none focus:border-sky-400"
              />
            </label>
          )}

          <button
            type="button"
            data-testid="toggle-raul-contact-btn"
            onClick={() => setRaulSettingsOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Settings2 className="w-3 h-3 text-sky-400" />
            <span>Contacto Raúl</span>
          </button>
        </div>

        {simulacroCoachPrefs?.alarmEnabled && notificationPermission === 'denied' && (
          <p className="text-[10.5px] text-amber-300/90 leading-snug">
            Las notificaciones del navegador están bloqueadas; la ventana de corrección seguirá abriéndose automáticamente dentro de la app.
          </p>
        )}

        {raulSettingsOpen && (
          <form
            onSubmit={handleSaveRaulContact}
            data-testid="raul-contact-form"
            className="pt-2.5 border-t border-[#1c283d] space-y-2"
          >
            <div className="grid grid-cols-1 gap-2">
              <label className="block">
                <span className="block text-[10.5px] font-semibold text-slate-400 mb-1">
                  WhatsApp de Raúl (con prefijo, ej. +34600111222)
                </span>
                <input
                  type="tel"
                  value={raulPhoneDraft}
                  onChange={(e) => setRaulPhoneDraft(e.target.value)}
                  placeholder="+34 600 000 000"
                  maxLength={30}
                  data-testid="raul-phone-input"
                  className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#24344d] px-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
              </label>
              <label className="block">
                <span className="block text-[10.5px] font-semibold text-slate-400 mb-1">
                  Correo de Raúl (opcional)
                </span>
                <input
                  type="email"
                  value={raulEmailDraft}
                  onChange={(e) => setRaulEmailDraft(e.target.value)}
                  placeholder="raul@academia.es"
                  maxLength={120}
                  data-testid="raul-email-input"
                  className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#24344d] px-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                data-testid="save-raul-contact-btn"
                className="min-h-[32px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                {raulSavedTick ? <Check className="w-3.5 h-3.5" /> : null}
                {raulSavedTick ? 'Guardado' : 'Guardar contacto'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Mis simulacros oficiales PDF (History List) */}
      <div
        data-testid="official-pdf-simulacros-history"
        className="pt-3 border-t border-[#1e2c42] space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Mis simulacros oficiales PDF
            </h3>
            <p className="text-[11px] text-slate-400 tabular-nums">
              {officialSimulacros.length}{' '}
              {officialSimulacros.length === 1 ? 'simulacro guardado' : 'simulacros guardados'}
            </p>
          </div>
          <button
            type="button"
            data-testid="open-correction-modal-quick-btn"
            onClick={() => onOpenCorrectionModal?.(null)}
            className="min-h-[32px] px-2.5 rounded-lg bg-[#090e17] border border-[#2a3c58] hover:border-sky-400 text-[11px] font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
            Corregir
          </button>
        </div>

        {officialSimulacrosLoading && officialSimulacros.length === 0 ? (
          <div className="rounded-xl bg-[#090e17] border border-[#1d2a3f] px-3 py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
            Cargando historial...
          </div>
        ) : officialSimulacros.length === 0 ? (
          <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] px-3 py-4 text-center text-[11px] text-slate-400 leading-relaxed">
            Cuando generes un simulacro oficial PDF aparecerá aquí para reabrirlo, ver su plantilla de soluciones o registrar tu nota para Raúl.
          </div>
        ) : (
          <div className="space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
            {officialSimulacros.map((sim) => {
              const isCorrected = sim.status === 'corregido';
              const pdfBusy = busyHistoryActionId === `${sim.id}_preview`;
              const dlBusy = busyHistoryActionId === `${sim.id}_download`;
              return (
                <article
                  key={sim.id}
                  data-testid={`official-sim-item-${sim.number}`}
                  className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-white truncate">{sim.title}</span>
                        {sim.reportId && (
                          <a
                            href={buildSimulacroReportUrl(sim.reportId)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir enlace del reporte enviado a Raúl"
                            className="text-slate-400 hover:text-sky-400 shrink-0"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        Modelo {sim.model} · {formatShortSpanishDate(sim.createdAt)} ·{' '}
                        {sim.totalQuestions} preg.
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      {isCorrected && typeof sim.nota === 'number' ? (
                        <>
                          <div className="text-sm font-extrabold text-emerald-400 leading-tight">
                            {sim.nota.toFixed(2)} <span className="text-[10px] font-semibold text-slate-400">/ 10</span>
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-300/80">
                            Corregido
                          </div>
                        </>
                      ) : (
                        <div className="text-[11px] font-bold text-amber-300">Pendiente</div>
                      )}
                    </div>
                  </div>

                  {isCorrected && typeof sim.aciertos === 'number' && (
                    <div className="text-[10.5px] text-slate-400 tabular-nums">
                      {sim.aciertos} aciertos · {sim.fallos ?? 0} fallos · {sim.blancas ?? 0} blancas
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={Boolean(busyHistoryActionId)}
                      onClick={() => void handleOpenHistoryPdf(sim, 'preview')}
                      data-testid={`sim-open-pdf-${sim.number}`}
                      title="Abrir o descargar exactamente este PDF"
                      className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-sky-400 text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {pdfBusy || dlBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <FileText className="w-3 h-3 text-sky-400 shrink-0" />
                      )}
                      <span>Abrir PDF</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyHistoryActionId)}
                      onClick={() => handleOpenSolutionsModal(sim)}
                      data-testid={`sim-open-solutions-${sim.number}`}
                      title="Ver plantilla y soluciones exactas"
                      className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-amber-400 text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-amber-400 shrink-0" />
                      <span>Plantilla</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyHistoryActionId)}
                      onClick={() => handleOpenQuestionsEditorForHistory(sim, 1)}
                      data-testid={`sim-edit-questions-${sim.number}`}
                      title="Editar enunciados, opciones o respuesta correcta de este simulacro"
                      className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#24344d] hover:border-sky-400 text-[11px] font-semibold text-sky-300 hover:text-white inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3 shrink-0" />
                      <span>Editar preg.</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenCorrectionModal?.(sim.id)}
                      data-testid={`sim-correct-btn-${sim.number}`}
                      className={`min-h-[32px] px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                        isCorrected
                          ? 'bg-[#111927] border-[#24344d] hover:border-emerald-400 text-emerald-300 hover:text-white'
                          : 'bg-blue-600/20 border-blue-500/50 hover:bg-blue-600 hover:text-white text-blue-200'
                      }`}
                    >
                      <ClipboardCheck className="w-3 h-3 shrink-0" />
                      <span>{isCorrected ? 'Editar nota' : 'Corregir manual'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenCorrectionModal?.(sim.id, { startWithA9: true })}
                      data-testid={`sim-upload-a9-btn-${sim.number}`}
                      className="col-span-2 min-h-[34px] px-2.5 rounded-lg bg-sky-500/15 border border-sky-400/50 hover:bg-sky-500 hover:text-slate-950 text-sky-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ScanLine className="w-3.5 h-3.5 shrink-0" />
                      <span>Subir Hoja A9 y corregir</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Hidden @media print A4 document (always mounted for generated pack so window.print() prints pure B&W A4) */}
      <PrintableSimulacroDocument
        pack={lastPdf?.pack ?? null}
        questionPagesCount={lastPdf?.questionPagesCount}
      />

      {/* Plantilla / Soluciones Modal for any saved Official PDF Simulacro */}
      {solutionsModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Plantilla de soluciones de ${solutionsModalData.record.title}`}
          data-testid="simulacro-solutions-modal"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSolutionsModalData(null);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#223047] bg-[#0d1421] text-slate-100 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#1d2a3f] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Plantilla oficial de soluciones
                </p>
                <h3 className="mt-0.5 text-base font-bold text-white truncate">
                  {solutionsModalData.record.title} · Modelo {solutionsModalData.record.model}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSolutionsModalData(null)}
                aria-label="Cerrar plantilla"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#24344d] bg-[#131d2e] text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
              <p className="text-[11px] text-slate-400">
                Pulsa en cualquier número si quieres corregir su enunciado, opciones o letra correcta.
              </p>
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                {solutionsModalData.pack.questions.map((q) => (
                  <button
                    key={q.number}
                    type="button"
                    onClick={() =>
                      handleOpenQuestionsEditorForHistory(solutionsModalData.record, q.number)
                    }
                    title={`Editar pregunta ${q.number}`}
                    className="flex items-center justify-between rounded-lg border border-[#1e2c42] hover:border-sky-400 bg-[#090e17] px-2.5 py-1.5 text-xs tabular-nums transition-colors cursor-pointer"
                  >
                    <span className="text-slate-400 font-medium">{q.number}.</span>
                    <span className="font-extrabold text-amber-300">{q.correctLetter}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1d2a3f] bg-[#0a101b] px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleOpenQuestionsEditorForHistory(solutionsModalData.record, 1)
                  }
                  data-testid="solutions-modal-edit-questions-btn"
                  className="min-h-[36px] px-3 rounded-lg bg-sky-500/15 border border-sky-400/50 hover:bg-sky-500/25 text-xs font-semibold text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Editar preguntas
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyHistoryActionId)}
                  onClick={() => void handleOpenHistoryPdf(solutionsModalData.record, 'download')}
                  className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#24344d] hover:border-sky-400 text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Cuadernillo PDF
                </button>
              </div>
              <button
                type="button"
                disabled={Boolean(busyHistoryActionId)}
                onClick={() => void handleOpenHistoryPdf(solutionsModalData.record, 'solvedA9')}
                className="min-h-[36px] px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar Hoja A9 resuelta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Question & Answer Editor Modal for Printable Simulacros */}
      {questionsEditorState && (
        <SimulacroQuestionsEditorModal
          open={true}
          title={questionsEditorState.title}
          initialPack={questionsEditorState.pack}
          initialQuestionNumber={questionsEditorState.initialQuestionNumber}
          bankQuestions={allQuestions}
          saving={savingQuestionEdits}
          savingPhaseLabel={savingQuestionPhaseLabel}
          onClose={() => {
            setSavingQuestionPhaseLabel(null);
            setSavingQuestionEdits(false);
            setQuestionsEditorState(null);
          }}
          onSave={handleSaveQuestionEdits}
        />
      )}

      {/* Cover Preview Modal (Custom Uploaded PDF Cover with Live Position Controls OR Official A4 Cover) */}
      {coverPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            customCover
              ? 'Vista previa y ajuste de portada PDF personalizada'
              : 'Vista previa de portada oficial A4'
          }
          data-testid="a4-cover-preview-modal"
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCoverPreviewOpen(false);
          }}
        >
          <div
            className={`w-full space-y-3 my-auto rounded-2xl border border-[#223047] bg-[#0d1421] p-4 shadow-2xl ${
              customCover ? 'max-w-[780px]' : 'max-w-[520px]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-sky-400">
                  {customCover ? 'Portada PDF personalizada' : 'Portada oficial A4'}
                </div>
                <div className="text-sm font-bold text-white truncate">
                  {customCover
                    ? `${customCover.fileName} · ${upcomingCoverTitle}`
                    : `${lastPdf ? lastPdf.pack.examCode : nextSimCode} · Modelo ${
                        lastPdf ? lastPdf.pack.modelo : effectiveUpcomingModel
                      }`}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!customCover && lastPdf && (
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

            {customCover ? (
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,360px)_1fr] gap-4 items-start">
                <div className="w-full max-w-[360px] mx-auto">
                  <CustomCoverPreviewCanvas
                    pdfBytes={customCover.bytes}
                    examCode={nextSimCode}
                    simNumber={nextSimNumber}
                    stamp={customCover.stamp}
                    onChangeYPercent={(yPercent) => handleUpdateCustomCoverStamp({ yPercent })}
                  />
                </div>

                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-white">
                      Posición del nombre del simulacro
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Toca o arrastra sobre la portada para situar el nombre donde quieras. Solo se
                      añadirá este texto en cada simulacro nuevo.
                    </p>
                  </div>

                  <div className="space-y-3.5">
                    <label className="block space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-300">Posición vertical</span>
                        <span className="font-mono-num text-sky-300">
                          {customCover.stamp.yPercent}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={92}
                        step={1}
                        value={customCover.stamp.yPercent}
                        data-testid="custom-cover-y-slider"
                        onChange={(e) =>
                          handleUpdateCustomCoverStamp({ yPercent: Number(e.target.value) })
                        }
                        className="w-full accent-sky-400 cursor-pointer"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-300">Tamaño texto</span>
                        <span className="font-mono-num text-sky-300">
                          {customCover.stamp.fontSize} pt
                        </span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={42}
                        step={1}
                        value={customCover.stamp.fontSize}
                        data-testid="custom-cover-size-slider"
                        onChange={(e) =>
                          handleUpdateCustomCoverStamp({ fontSize: Number(e.target.value) })
                        }
                        className="w-full accent-sky-400 cursor-pointer"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="block text-xs font-semibold text-slate-300">
                        Formato del nombre (opcional)
                      </span>
                      <input
                        type="text"
                        maxLength={60}
                        value={customCover.stamp.titlePrefix || ''}
                        placeholder={`Por defecto: ${nextSimCode} (ej. Simulacro #)`}
                        data-testid="custom-cover-prefix-input"
                        onChange={(e) =>
                          handleUpdateCustomCoverStamp({ titlePrefix: e.target.value })
                        }
                        className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#24344d] px-3 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1c283d]">
                    <button
                      type="button"
                      onClick={() => {
                        void handleRemoveCustomCover();
                        setCoverPreviewOpen(false);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#24344d] hover:border-rose-400/70 text-xs font-semibold text-slate-300 hover:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Restaurar oficial</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCoverPreviewOpen(false)}
                      className="min-h-[36px] px-4 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="bg-white rounded-lg shadow-2xl overflow-hidden border border-slate-700 p-5 sm:p-7 aspect-[210/297] max-h-[66vh] mx-auto flex">
                  <OfficialSimulacroCoverSheet
                    examCode={lastPdf ? lastPdf.pack.examCode : nextSimCode}
                    modelo={lastPdf ? lastPdf.pack.modelo : effectiveUpcomingModel}
                    totalQuestions={lastPdf ? lastPdf.pack.totalQuestions : 100}
                    questionPagesCount={lastPdf?.questionPagesCount}
                    compactPreview
                    className="w-full h-full"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2.5">
                  <span className="text-[11px] text-slate-300">
                    ¿Prefieres usar tu propia portada en PDF?
                  </span>
                  <button
                    type="button"
                    disabled={uploadingCover}
                    onClick={() => coverFileInputRef.current?.click()}
                    data-testid="modal-upload-custom-cover-btn"
                    className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>Subir portada PDF</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

