import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import type { StudyQuestion } from '../types/study';
import { OFFICIAL_TOTAL_TOPICS, type PaperSimulacroPack, type PaperSimulacroQuestion } from '../utils/paperSimulacroBuilder';
import {
  applySimulacroQuestionEdit,
  filterSimulacroQuestions,
  replaceSimulacroQuestionFromBank,
} from '../utils/simulacroQuestionEditor';

export interface SimulacroQuestionsEditorSavePayload {
  updatedPack: PaperSimulacroPack;
  editedQuestions: PaperSimulacroQuestion[];
  syncToBank: boolean;
  regenerateAndDownload: boolean;
}

interface SimulacroQuestionsEditorModalProps {
  open: boolean;
  title: string;
  initialPack: PaperSimulacroPack;
  initialQuestionNumber?: number;
  bankQuestions: StudyQuestion[];
  saving?: boolean;
  savingPhaseLabel?: string | null;
  onClose: () => void;
  onSave: (
    payload: SimulacroQuestionsEditorSavePayload
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
}

const OPTION_LETTERS: readonly ['A', 'B', 'C'] = ['A', 'B', 'C'];
const DRAFT_STORAGE_PREFIX = 'plan_cnp_sim_editor_draft_v1::';

interface StoredEditorDraft {
  savedAt: string;
  modifiedNumbers: number[];
  selectedNumber: number;
  editedByNumber: Record<string, PaperSimulacroQuestion>;
}

function getDraftStorageKey(title: string, pack: PaperSimulacroPack): string {
  return `${DRAFT_STORAGE_PREFIX}${pack.examCode || title}::${pack.modelo}::${pack.questions.length}`;
}

function loadEditorDraft(key: string): StoredEditorDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredEditorDraft>;
    if (!parsed || typeof parsed !== 'object' || !parsed.editedByNumber) return null;
    const modifiedNumbers = Array.isArray(parsed.modifiedNumbers)
      ? parsed.modifiedNumbers.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))
      : [];
    if (modifiedNumbers.length === 0) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      modifiedNumbers,
      selectedNumber: typeof parsed.selectedNumber === 'number' ? parsed.selectedNumber : 1,
      editedByNumber: parsed.editedByNumber as Record<string, PaperSimulacroQuestion>,
    };
  } catch {
    return null;
  }
}

function saveEditorDraft(
  key: string,
  pack: PaperSimulacroPack,
  modifiedNumbers: Set<number>,
  selectedNumber: number
): void {
  try {
    if (modifiedNumbers.size === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    const editedByNumber: Record<string, PaperSimulacroQuestion> = {};
    for (const q of pack.questions) {
      if (modifiedNumbers.has(q.number)) {
        editedByNumber[String(q.number)] = q;
      }
    }
    const payload: StoredEditorDraft = {
      savedAt: new Date().toISOString(),
      modifiedNumbers: Array.from(modifiedNumbers),
      selectedNumber,
      editedByNumber,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function clearEditorDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export const SimulacroQuestionsEditorModal: React.FC<SimulacroQuestionsEditorModalProps> = React.memo(
  ({
    open,
    title,
    initialPack,
    initialQuestionNumber = 1,
    bankQuestions,
    saving = false,
    savingPhaseLabel = null,
    onClose,
    onSave,
  }) => {
    const [draftPack, setDraftPack] = useState<PaperSimulacroPack>(initialPack);
    const [selectedNumber, setSelectedNumber] = useState<number>(initialQuestionNumber);
    const [searchQuery, setSearchQuery] = useState('');
    const [modifiedNumbers, setModifiedNumbers] = useState<Set<number>>(() => new Set());
    const [syncToBank, setSyncToBank] = useState(true);
    const [validationError, setValidationError] = useState<string | null>(null);
    const [swapFeedback, setSwapFeedback] = useState<string | null>(null);
    const [restoredDraftCount, setRestoredDraftCount] = useState<number>(0);
    const [localSavingMode, setLocalSavingMode] = useState<'idle' | 'save' | 'pdf'>('idle');

    // Local field state for the currently selected question
    const [enunciadoDraft, setEnunciadoDraft] = useState('');
    const [optionDrafts, setOptionDrafts] = useState<[string, string, string]>(['', '', '']);
    const [correctIndexDraft, setCorrectIndexDraft] = useState<0 | 1 | 2>(0);
    const [temaDraft, setTemaDraft] = useState<number>(1);
    const [retroDraft, setRetroDraft] = useState('');

    const errorBannerRef = useRef<HTMLDivElement | null>(null);
    const draftKey = useMemo(
      () => getDraftStorageKey(title, initialPack),
      [title, initialPack]
    );

    const hydrateFormFromQuestion = (q: PaperSimulacroQuestion | undefined) => {
      if (!q) return;
      setEnunciadoDraft(q.enunciado || '');
      setOptionDrafts([
        q.opciones[0]?.texto || '',
        q.opciones[1]?.texto || '',
        q.opciones[2]?.texto || '',
      ]);
      setCorrectIndexDraft(q.correctIndex === 1 || q.correctIndex === 2 ? q.correctIndex : 0);
      setTemaDraft(q.tema || 1);
      setRetroDraft(q.retroalimentacion || '');
      setValidationError(null);
      setSwapFeedback(null);
    };

    useEffect(() => {
      if (!open) return;
      let startPack = initialPack;
      let startModified = new Set<number>();
      let recoveredCount = 0;

      const savedDraft = loadEditorDraft(draftKey);
      if (savedDraft) {
        const mergedQuestions = initialPack.questions.map((q) => {
          const override = savedDraft.editedByNumber[String(q.number)];
          if (
            override &&
            typeof override.enunciado === 'string' &&
            Array.isArray(override.opciones) &&
            override.opciones.length === 3
          ) {
            return { ...override, number: q.number };
          }
          return q;
        });
        startPack = { ...initialPack, questions: mergedQuestions };
        startModified = new Set(savedDraft.modifiedNumbers);
        recoveredCount = startModified.size;
      }

      setDraftPack(startPack);
      const preferredStart =
        initialQuestionNumber && initialQuestionNumber > 1
          ? initialQuestionNumber
          : savedDraft?.selectedNumber || initialQuestionNumber || 1;
      const clampedStart = Math.max(
        1,
        Math.min(startPack.questions.length, preferredStart)
      );
      setSelectedNumber(clampedStart);
      setSearchQuery('');
      setModifiedNumbers(startModified);
      setRestoredDraftCount(recoveredCount);
      setSyncToBank(true);
      setLocalSavingMode('idle');
      hydrateFormFromQuestion(startPack.questions[clampedStart - 1]);
    }, [open, initialPack, initialQuestionNumber, draftKey]);

    // Ensure validation errors are immediately visible (never hidden above the scroll fold)
    useEffect(() => {
      if (validationError && errorBannerRef.current) {
        errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, [validationError]);

    const filteredQuestions = useMemo(
      () => filterSimulacroQuestions(draftPack.questions, searchQuery),
      [draftPack.questions, searchQuery]
    );

    if (!open) return null;

    const isBusy = saving || localSavingMode !== 'idle';

    const activeQuestion =
      draftPack.questions.find((q) => q.number === selectedNumber) || draftPack.questions[0];

    const hasUnsavedCurrentFieldEdits = (q: PaperSimulacroQuestion | undefined): boolean => {
      if (!q) return false;
      return (
        enunciadoDraft.trim() !== q.enunciado.trim() ||
        optionDrafts[0].trim() !== (q.opciones[0]?.texto || '').trim() ||
        optionDrafts[1].trim() !== (q.opciones[1]?.texto || '').trim() ||
        optionDrafts[2].trim() !== (q.opciones[2]?.texto || '').trim() ||
        correctIndexDraft !== q.correctIndex ||
        temaDraft !== q.tema ||
        retroDraft.trim() !== (q.retroalimentacion || '').trim()
      );
    };

    const commitCurrentQuestionDraft = (nextSelectedForDraft?: number): {
      ok: boolean;
      nextPack: PaperSimulacroPack;
      nextModified: Set<number>;
    } => {
      if (!activeQuestion || !hasUnsavedCurrentFieldEdits(activeQuestion)) {
        return { ok: true, nextPack: draftPack, nextModified: modifiedNumbers };
      }
      try {
        const result = applySimulacroQuestionEdit(draftPack, activeQuestion.number, {
          enunciado: enunciadoDraft,
          optionTexts: optionDrafts,
          correctIndex: correctIndexDraft,
          tema: temaDraft,
          retroalimentacion: retroDraft,
        });
        if (!result.ok || !result.pack) {
          setValidationError(result.error || 'Revisa los campos de la pregunta.');
          return { ok: false, nextPack: draftPack, nextModified: modifiedNumbers };
        }
        const nextModified = new Set(modifiedNumbers);
        nextModified.add(activeQuestion.number);
        setDraftPack(result.pack);
        setModifiedNumbers(nextModified);
        setValidationError(null);
        // Sync form with normalized question if staying on the same slot (e.g. dependent option moved to C)
        if (
          (!nextSelectedForDraft || nextSelectedForDraft === activeQuestion.number) &&
          result.editedQuestion
        ) {
          hydrateFormFromQuestion(result.editedQuestion);
        }
        // Auto-save draft locally so multi-question editing sessions can never lose progress
        saveEditorDraft(
          draftKey,
          result.pack,
          nextModified,
          nextSelectedForDraft ?? activeQuestion.number
        );
        return { ok: true, nextPack: result.pack, nextModified };
      } catch (err) {
        setValidationError(
          err instanceof Error
            ? err.message
            : 'No se pudo aplicar el cambio en esta pregunta. Revisa el enunciado y las opciones.'
        );
        return { ok: false, nextPack: draftPack, nextModified: modifiedNumbers };
      }
    };

    const handleDiscardCurrentQuestionDraft = () => {
      if (!activeQuestion) return;
      hydrateFormFromQuestion(activeQuestion);
    };

    const handleDiscardRecoveredDraft = () => {
      clearEditorDraft(draftKey);
      setDraftPack(initialPack);
      setModifiedNumbers(new Set());
      setRestoredDraftCount(0);
      const q = initialPack.questions.find((item) => item.number === selectedNumber) || initialPack.questions[0];
      hydrateFormFromQuestion(q);
    };

    const handleSelectQuestion = (targetNum: number) => {
      if (isBusy || targetNum === selectedNumber) return;
      const committed = commitCurrentQuestionDraft(targetNum);
      if (!committed.ok) return;
      const targetQ = committed.nextPack.questions.find((q) => q.number === targetNum);
      if (!targetQ) return;
      setSelectedNumber(targetNum);
      hydrateFormFromQuestion(targetQ);
    };

    const handleReplaceFromBank = () => {
      if (isBusy || !activeQuestion) return;
      try {
        const res = replaceSimulacroQuestionFromBank(draftPack, activeQuestion.number, bankQuestions);
        if (!res.ok || !res.pack || !res.editedQuestion) {
          setValidationError(res.error || 'No se pudo sustituir la pregunta.');
          return;
        }
        const nextModified = new Set(modifiedNumbers);
        nextModified.add(activeQuestion.number);
        setDraftPack(res.pack);
        setModifiedNumbers(nextModified);
        hydrateFormFromQuestion(res.editedQuestion);
        saveEditorDraft(draftKey, res.pack, nextModified, activeQuestion.number);
        setSwapFeedback(
          `Pregunta #${activeQuestion.number} sustituida por otra del banco (Tema ${res.editedQuestion.tema}).`
        );
      } catch (err) {
        setValidationError(
          err instanceof Error
            ? err.message
            : 'No se pudo sustituir esta pregunta por otra del banco.'
        );
      }
    };

    const handleFinalSave = async (regenerateAndDownload: boolean) => {
      if (isBusy) return;
      setValidationError(null);
      const committed = commitCurrentQuestionDraft(selectedNumber);
      if (!committed.ok) return;

      const editedList = committed.nextPack.questions.filter((q) =>
        committed.nextModified.has(q.number)
      );
      setLocalSavingMode(regenerateAndDownload ? 'pdf' : 'save');
      try {
        const outcome = await onSave({
          updatedPack: committed.nextPack,
          editedQuestions: editedList,
          syncToBank,
          regenerateAndDownload,
        });
        if (outcome && outcome.ok === false) {
          setValidationError(outcome.error || 'No se pudieron guardar los cambios.');
        } else {
          clearEditorDraft(draftKey);
        }
      } catch (err) {
        setValidationError(
          err instanceof Error
            ? err.message
            : 'No se pudieron guardar los cambios. Inténtalo de nuevo.'
        );
      } finally {
        setLocalSavingMode('idle');
      }
    };

    const totalQ = draftPack.questions.length;
    const currentDirty = hasUnsavedCurrentFieldEdits(activeQuestion);
    const totalModifiedCount =
      modifiedNumbers.size +
      (activeQuestion && !modifiedNumbers.has(activeQuestion.number) && currentDirty ? 1 : 0);

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Editar preguntas de ${title}`}
        data-testid="simulacro-questions-editor-modal"
        className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isBusy) onClose();
        }}
      >
        <div className="w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden rounded-2xl border border-[#223047] bg-[#0d1421] text-slate-100 shadow-2xl my-auto">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-[#1d2a3f] px-4 sm:px-5 py-3.5 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-sky-400">
                  Editar simulacro imprimible
                </span>
                {totalModifiedCount > 0 && (
                  <span
                    data-testid="sim-editor-modified-count"
                    className="text-[11px] font-semibold text-amber-300 tabular-nums"
                  >
                    · {totalModifiedCount}{' '}
                    {totalModifiedCount === 1 ? 'pregunta modificada' : 'preguntas modificadas'}
                  </span>
                )}
              </div>
              <h3 className="text-base font-bold text-white truncate">
                {title} · Modelo {draftPack.modelo} ({totalQ} preg.)
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar editor de preguntas"
              data-testid="sim-editor-close-btn"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#24344d] bg-[#131d2e] text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {restoredDraftCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/25 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200 shrink-0">
              <span>
                Borrador local recuperado ({restoredDraftCount}{' '}
                {restoredDraftCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}). Pulsa{' '}
                <strong>Solo guardar</strong> para confirmar.
              </span>
              <button
                type="button"
                onClick={handleDiscardRecoveredDraft}
                className="px-2 py-1 rounded-md border border-amber-300/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Descartar borrador
              </button>
            </div>
          )}

          {/* Main Split Body */}
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[270px_1fr] overflow-hidden">
            {/* Left Navigation List */}
            <div className="border-b md:border-b-0 md:border-r border-[#1d2a3f] bg-[#090e17] flex flex-col min-h-0">
              <div className="p-2.5 border-b border-[#1b273b] shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Nº (ej. 65), t10 o palabra..."
                    data-testid="sim-editor-search-input"
                    className="w-full min-h-[34px] pl-8 pr-2.5 rounded-lg bg-[#111927] border border-[#24344d] text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto max-h-[160px] md:max-h-none divide-y divide-[#141e30]">
                {filteredQuestions.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    Sin coincidencias para &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  filteredQuestions.map((q) => {
                    const isSelected = q.number === selectedNumber;
                    const isEdited = modifiedNumbers.has(q.number);
                    return (
                      <button
                        key={q.number}
                        type="button"
                        onClick={() => handleSelectQuestion(q.number)}
                        data-testid={`sim-editor-nav-q-${q.number}`}
                        className={`w-full text-left px-3 py-2 flex items-start gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-sky-500/15 border-l-2 border-l-sky-400'
                            : 'hover:bg-[#111927]/80 border-l-2 border-l-transparent'
                        }`}
                      >
                        <span
                          className={`font-mono-num text-[11px] font-bold shrink-0 mt-0.5 ${
                            isSelected ? 'text-sky-300' : 'text-slate-400'
                          }`}
                        >
                          P{q.number}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11.5px] text-slate-200 line-clamp-1 leading-snug">
                            {q.enunciado}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-500 font-mono-num">
                            <span>T{q.tema}</span>
                            <span>·</span>
                            <span className="text-emerald-400 font-bold">Resp. {q.correctLetter}</span>
                            {isEdited && (
                              <span className="text-amber-300 font-semibold">· Editada</span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Question Editor Form */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {activeQuestion && (
                <>
                  {/* Question toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1d2a3f]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={selectedNumber <= 1 || isBusy}
                        onClick={() => handleSelectQuestion(selectedNumber - 1)}
                        aria-label="Pregunta anterior"
                        data-testid="sim-editor-prev-btn"
                        className="min-h-[32px] min-w-[32px] rounded-lg bg-[#090e17] border border-[#24344d] hover:border-sky-400 text-slate-300 hover:text-white inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span
                        data-testid="sim-editor-current-heading"
                        className="text-sm font-bold text-white font-mono-num"
                      >
                        Pregunta {selectedNumber} / {totalQ}
                      </span>
                      <button
                        type="button"
                        disabled={selectedNumber >= totalQ || isBusy}
                        onClick={() => handleSelectQuestion(selectedNumber + 1)}
                        aria-label="Pregunta siguiente"
                        data-testid="sim-editor-next-btn"
                        className="min-h-[32px] min-w-[32px] rounded-lg bg-[#090e17] border border-[#24344d] hover:border-sky-400 text-slate-300 hover:text-white inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                        <span className="text-slate-400">Tema:</span>
                        <select
                          value={temaDraft}
                          onChange={(e) => setTemaDraft(Number(e.target.value))}
                          data-testid="sim-editor-tema-select"
                          className="min-h-[32px] rounded-lg bg-[#090e17] border border-[#24344d] px-2 text-xs font-mono-num text-white outline-none focus:border-sky-400 cursor-pointer"
                        >
                          {Array.from({ length: OFFICIAL_TOTAL_TOPICS }, (_, i) => i + 1).map((t) => (
                            <option key={t} value={t}>
                              Tema {t}
                            </option>
                          ))}
                        </select>
                      </label>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleReplaceFromBank}
                        data-testid="sim-editor-replace-question-btn"
                        title="Sustituir esta pregunta por otra distinta de tu banco"
                        className="min-h-[32px] px-2.5 rounded-lg bg-[#090e17] border border-[#24344d] hover:border-amber-400 text-[11px] font-semibold text-amber-300 hover:text-amber-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>Cambiar por otra del banco</span>
                      </button>
                    </div>
                  </div>

                  {validationError && (
                    <div
                      ref={errorBannerRef}
                      role="alert"
                      data-testid="sim-editor-error-banner"
                      className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3 py-2 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span>{validationError}</span>
                      </div>
                      {currentDirty && (
                        <button
                          type="button"
                          onClick={handleDiscardCurrentQuestionDraft}
                          className="px-2 py-1 rounded-md border border-rose-300/40 bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-100 cursor-pointer shrink-0"
                        >
                          Descartar cambio en P{selectedNumber}
                        </button>
                      )}
                    </div>
                  )}

                  {swapFeedback && (
                    <div
                      role="status"
                      className="rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3 py-2 text-xs text-emerald-200"
                    >
                      {swapFeedback}
                    </div>
                  )}

                  {/* Enunciado */}
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-semibold text-slate-300">Enunciado</span>
                    <textarea
                      rows={3}
                      value={enunciadoDraft}
                      onChange={(e) => {
                        setEnunciadoDraft(e.target.value);
                        setValidationError(null);
                      }}
                      data-testid="sim-editor-enunciado"
                      className="w-full rounded-xl bg-[#090e17] border border-[#24344d] p-3 text-xs sm:text-sm text-white leading-relaxed outline-none focus:border-sky-400 resize-y"
                    />
                  </label>

                  {/* Options A / B / C + Correct Answer Selector */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Respuestas (pulsa A, B o C para marcar la correcta)
                      </span>
                      <span className="text-[11px] font-mono-num text-emerald-300 font-semibold">
                        Correcta: {OPTION_LETTERS[correctIndexDraft]}
                      </span>
                    </div>

                    {([0, 1, 2] as const).map((idx) => {
                      const isCorrect = correctIndexDraft === idx;
                      const letter = OPTION_LETTERS[idx];
                      return (
                        <div
                          key={letter}
                          className={`flex items-start gap-2 rounded-xl border p-2 transition-colors ${
                            isCorrect
                              ? 'bg-emerald-500/10 border-emerald-400/45'
                              : 'bg-[#090e17] border-[#223047]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setCorrectIndexDraft(idx)}
                            aria-pressed={isCorrect}
                            data-testid={`sim-editor-correct-${idx}`}
                            title={`Marcar ${letter} como respuesta correcta`}
                            className={`min-h-[38px] min-w-[42px] rounded-lg border font-bold text-xs inline-flex items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer ${
                              isCorrect
                                ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                : 'bg-[#111927] border-[#2a3b58] text-slate-300 hover:border-emerald-400/60 hover:text-white'
                            }`}
                          >
                            {isCorrect && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                            <span>{letter}</span>
                          </button>
                          <textarea
                            rows={2}
                            value={optionDrafts[idx]}
                            onChange={(e) => {
                              const val = e.target.value;
                              setOptionDrafts((prev) => {
                                const next: [string, string, string] = [prev[0], prev[1], prev[2]];
                                next[idx] = val;
                                return next;
                              });
                              setValidationError(null);
                            }}
                            data-testid={`sim-editor-opt-${idx}`}
                            aria-label={`Texto de la opción ${letter}`}
                            className="flex-1 bg-transparent text-xs sm:text-sm text-white leading-snug outline-none resize-y py-1 pr-1"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Optional Feedback */}
                  <label className="block space-y-1">
                    <span className="block text-xs font-semibold text-slate-400">
                      Referencia / explicación (opcional)
                    </span>
                    <input
                      type="text"
                      maxLength={400}
                      value={retroDraft}
                      onChange={(e) => setRetroDraft(e.target.value)}
                      placeholder="Ej. Art. 14 CE · Ley Orgánica 2/1986"
                      data-testid="sim-editor-retro"
                      className="w-full min-h-[36px] rounded-lg bg-[#090e17] border border-[#24344d] px-3 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-sky-400"
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Footer (always shows any active validation error right above the action buttons) */}
          <div className="border-t border-[#1d2a3f] bg-[#0a101b] px-4 sm:px-5 py-3 shrink-0 space-y-2">
            {validationError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-500/15 border border-rose-400/40 px-3 py-1.5 text-[11.5px] text-rose-200 flex items-center gap-2"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="truncate">{validationError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={syncToBank}
                  onChange={(e) => setSyncToBank(e.target.checked)}
                  data-testid="sim-editor-sync-bank-checkbox"
                  className="h-4 w-4 rounded accent-sky-400 cursor-pointer"
                />
                <span>Guardar corrección también en mi banco de preguntas</span>
              </label>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleFinalSave(false)}
                  data-testid="sim-editor-save-only-btn"
                  className="min-h-[38px] px-3.5 rounded-lg bg-[#111927] border border-[#2a3c58] hover:border-sky-400 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isBusy && localSavingMode === 'save' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5 text-sky-400" />
                  )}
                  <span>{isBusy && localSavingMode === 'save' ? 'Guardando...' : 'Solo guardar'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleFinalSave(true)}
                  data-testid="sim-editor-save-pdf-btn"
                  className="min-h-[38px] px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isBusy && localSavingMode === 'pdf' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isBusy && localSavingMode === 'pdf'
                      ? savingPhaseLabel || 'Generando PDF...'
                      : 'Guardar y regenerar PDF'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

SimulacroQuestionsEditorModal.displayName = 'SimulacroQuestionsEditorModal';
