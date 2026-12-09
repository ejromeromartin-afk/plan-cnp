import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Loader2,
  Lock,
  PauseCircle,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import {
  CURRENT_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study';
import {
  applyInlineEditToReauditItem,
  applyQuickCorrectIndexToReauditItem,
  buildBankReauditItem,
  buildReauditCommitPlan,
  chunkQuestionsForReaudit,
  countPendingReaudit,
  detectBankDuplicateMap,
  formatReauditBatchHttpError,
  isNonRetryableReauditConfigError,
  REAUDIT_BATCH_DELAY_MS,
  REAUDIT_BATCH_SIZE,
  selectQuestionsForReaudit,
  summarizeBankReaudit,
  toggleReauditItemAction,
  type BankReauditItem,
  type BankReauditServerItem,
  type ReauditScope,
} from '../utils/bankReauditPipeline';

export interface ReauditCommitResult {
  ok: boolean;
  updatedCount: number;
  deletedCount: number;
  syncedToCloud: boolean;
  errorMessage?: string;
}

interface StudyBankReauditModalProps {
  allQuestions: StudyQuestion[];
  onApplyChanges: (plan: {
    updates: StudyQuestion[];
    deleteIds: string[];
  }) => Promise<ReauditCommitResult>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type ModalPhase = 'setup' | 'running' | 'staging';
type StagingFilterTab = 'incidencias' | 'amarilla' | 'roja' | 'verde';

interface InlineEditDraft {
  bloque: StudyQuestionBlock;
  tema: number;
  enunciado: string;
  optionTexts: [string, string, string];
  correctIdx: 0 | 1 | 2;
  retroalimentacion: string;
  notaActualizacion: string;
}

const LETTERS = ['A', 'B', 'C'] as const;

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export const StudyBankReauditModal: React.FC<StudyBankReauditModalProps> = ({
  allQuestions,
  onApplyChanges,
  onClose,
  onToast,
}) => {
  const pendingCount = useMemo(() => countPendingReaudit(allQuestions), [allQuestions]);
  const [scope, setScope] = useState<ReauditScope>(pendingCount > 0 ? 'pending' : 'all');
  const [phase, setPhase] = useState<ModalPhase>('setup');

  // Batch execution state
  const [batches, setBatches] = useState<StudyQuestion[][]>([]);
  const [currentBatchIdx, setCurrentBatchIdx] = useState(0);
  const [targetTotal, setTargetTotal] = useState(0);
  const [items, setItems] = useState<BankReauditItem[]>([]);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [stoppedEarly, setStoppedEarly] = useState(false);

  // Staging review state
  const [filterTab, setFilterTab] = useState<StagingFilterTab>('incidencias');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<InlineEditDraft | null>(null);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  const stopRequestedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<BankReauditItem[]>([]);
  const duplicateMapRef = useRef(detectBankDuplicateMap(allQuestions));

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    return () => {
      stopRequestedRef.current = true;
      abortControllerRef.current?.abort();
    };
  }, []);

  const selectedScopeCount = scope === 'pending' ? pendingCount : allQuestions.length;
  const selectedScopeBatchCount = Math.ceil(selectedScopeCount / REAUDIT_BATCH_SIZE);

  const summary = useMemo(() => summarizeBankReaudit(items), [items]);
  const commitPlan = useMemo(() => buildReauditCommitPlan(items), [items]);

  const runFromBatchIndex = async (
    targetBatches: StudyQuestion[][],
    startIdx: number,
    initialItems: BankReauditItem[]
  ) => {
    stopRequestedRef.current = false;
    setBatchError(null);
    setStoppedEarly(false);
    setPhase('running');

    const accumulated = initialItems.slice();

    for (let bIdx = startIdx; bIdx < targetBatches.length; bIdx += 1) {
      if (stopRequestedRef.current) {
        setStoppedEarly(true);
        break;
      }

      setCurrentBatchIdx(bIdx);
      const batch = targetBatches[bIdx];
      const MAX_BATCH_RETRIES = 2;
      let batchSucceeded = false;

      for (let attempt = 0; attempt <= MAX_BATCH_RETRIES; attempt += 1) {
        if (stopRequestedRef.current) {
          setStoppedEarly(true);
          break;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
          const res = await fetch('/api/study/reaudit-bank-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              questions: batch.map((q) => ({
                id: q.id,
                bloque: q.bloque,
                tema: q.tema,
                enunciado: q.enunciado,
                opciones: q.opciones,
                permitirBarajado: q.permitirBarajado,
                retroalimentacion: q.retroalimentacion,
                actualizadaBOE: q.actualizadaBOE,
                origen: q.origen,
              })),
            }),
          });

          const rawBody = await res.text().catch(() => '');
          let json: {
            ok?: boolean;
            error?: string;
            errorCode?: string;
            data?: { items?: BankReauditServerItem[] };
          } | null = null;
          if (rawBody) {
            try {
              json = JSON.parse(rawBody) as {
                ok?: boolean;
                error?: string;
                errorCode?: string;
                data?: { items?: BankReauditServerItem[] };
              };
            } catch {
              json = null;
            }
          }

          if (!res.ok || !json?.ok || !Array.isArray(json.data?.items)) {
            const isRetryableStatus =
              res.status === 429 ||
              res.status === 500 ||
              res.status === 502 ||
              res.status === 503 ||
              res.status === 504;
            const isDailyQuota =
              typeof json?.error === 'string' &&
              json.error.toLowerCase().includes('límite diario');
            const isConfigError = isNonRetryableReauditConfigError({
              status: res.status,
              errorCode: json?.errorCode,
              apiError: json?.error,
            });

            if (isRetryableStatus && !isDailyQuota && !isConfigError && attempt < MAX_BATCH_RETRIES) {
              const backoffMs = (attempt + 1) * 3000;
              await abortableSleep(backoffMs, controller.signal);
              continue;
            }

            const msg = formatReauditBatchHttpError({
              status: res.status,
              batchNumber: bIdx + 1,
              totalBatches: targetBatches.length,
              apiError: json?.error,
              rawBody,
            });
            setBatchError(msg);
            return;
          }

          const returnedById = new Map<string, BankReauditServerItem>();
          json.data.items.forEach((it) => {
            if (it && typeof it.id === 'string') returnedById.set(it.id, it);
          });

          const batchReauditItems: BankReauditItem[] = batch.map((origQ, idx) => {
            const serverItem = returnedById.get(origQ.id) || json.data!.items![idx];
            const dupMatch = duplicateMapRef.current.get(origQ.id);
            if (!serverItem) {
              return buildBankReauditItem(
                origQ,
                {
                  id: origQ.id,
                  bloque: origQ.bloque,
                  tema: origQ.tema,
                  enunciado: origQ.enunciado,
                  opciones: origQ.opciones,
                  permitirBarajado: origQ.permitirBarajado,
                  retroalimentacion: origQ.retroalimentacion,
                  actualizadaBOE: origQ.actualizadaBOE,
                  claveCorregida: false,
                  textoActualizado: false,
                  anulable: false,
                },
                dupMatch
              );
            }
            return buildBankReauditItem(origQ, serverItem, dupMatch);
          });

          accumulated.push(...batchReauditItems);
          itemsRef.current = accumulated.slice();
          setItems(accumulated.slice());
          batchSucceeded = true;

          if (stopRequestedRef.current) {
            setStoppedEarly(true);
            break;
          }

          // Brief pause (~1s) between batches to avoid Gemini rate limits
          if (bIdx < targetBatches.length - 1) {
            await abortableSleep(REAUDIT_BATCH_DELAY_MS, controller.signal);
            if (stopRequestedRef.current) {
              setStoppedEarly(true);
              break;
            }
          }
          break;
        } catch (err) {
          if (stopRequestedRef.current || (err instanceof Error && err.name === 'AbortError')) {
            setStoppedEarly(true);
            break;
          }
          if (attempt < MAX_BATCH_RETRIES) {
            const backoffMs = (attempt + 1) * 2500;
            await abortableSleep(backoffMs, controller.signal);
            continue;
          }
          setBatchError(
            err instanceof Error
              ? err.message
              : `Error de red al procesar el lote ${bIdx + 1}.`
          );
          return;
        } finally {
          abortControllerRef.current = null;
        }
      }

      if (stopRequestedRef.current || !batchSucceeded) {
        if (stopRequestedRef.current) break;
        return;
      }
    }

    if (accumulated.length === 0) {
      setPhase('setup');
      onToast('Re-auditoría detenida antes de completar el primer lote.');
      return;
    }

    setFilterTab('incidencias');
    setPhase('staging');
  };

  const handleStartReaudit = () => {
    const selected = selectQuestionsForReaudit(allQuestions, scope);
    if (selected.length === 0) {
      onToast('No hay preguntas pendientes de re-auditar en el alcance seleccionado.');
      return;
    }
    duplicateMapRef.current = detectBankDuplicateMap(allQuestions);
    const nextBatches = chunkQuestionsForReaudit(selected, REAUDIT_BATCH_SIZE);
    setBatches(nextBatches);
    setTargetTotal(selected.length);
    setCurrentBatchIdx(0);
    setItems([]);
    itemsRef.current = [];
    void runFromBatchIndex(nextBatches, 0, []);
  };

  const handleStopAndReview = () => {
    stopRequestedRef.current = true;
    abortControllerRef.current?.abort();
    if (itemsRef.current.length > 0) {
      setStoppedEarly(true);
      setBatchError(null);
      setFilterTab('incidencias');
      setPhase('staging');
    } else {
      setPhase('setup');
      onToast('Re-auditoría cancelada.');
    }
  };

  const handleRetryCurrentBatch = () => {
    if (batches.length === 0) return;
    void runFromBatchIndex(batches, currentBatchIdx, itemsRef.current);
  };

  const handleReviewPartialAfterError = () => {
    if (itemsRef.current.length === 0) {
      setPhase('setup');
      return;
    }
    setBatchError(null);
    setStoppedEarly(true);
    setFilterTab('incidencias');
    setPhase('staging');
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterTab === 'incidencias' && item.category === 'verde') return false;
      if (filterTab === 'amarilla' && item.category !== 'amarilla') return false;
      if (filterTab === 'roja' && item.category !== 'roja') return false;
      if (filterTab === 'verde' && item.category !== 'verde') return false;

      if (!q) return true;
      const hay = [
        item.original.enunciado,
        item.proposed.enunciado,
        item.proposed.retroalimentacion,
        item.motivoAnulable || '',
        item.motivoCambioClave || '',
        item.motivoActualizacion || '',
        item.original.tema !== null ? `t${item.original.tema} tema ${item.original.tema}` : '',
        ...item.proposed.opciones.map((o) => o.texto),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [items, filterTab, searchQuery]);

  const handleToggleItem = (id: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? toggleReauditItemAction(it) : it)));
  };

  const handleQuickCorrect = (id: string, newIdx: 0 | 1 | 2) => {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? applyQuickCorrectIndexToReauditItem(it, newIdx) : it))
    );
  };

  const handleStartEdit = (item: BankReauditItem) => {
    setEditingId(item.id);
    setEditDraft({
      bloque: item.proposed.bloque,
      tema: item.proposed.tema ?? 1,
      enunciado: item.proposed.enunciado,
      optionTexts: [
        item.proposed.opciones[0].texto,
        item.proposed.opciones[1].texto,
        item.proposed.opciones[2].texto,
      ],
      correctIdx: item.proposedCorrectIndex,
      retroalimentacion: item.proposed.retroalimentacion,
      notaActualizacion: item.proposed.notaActualizacion || '',
    });
  };

  const handleSaveEdit = (id: string) => {
    if (!editDraft) return;
    if (
      editDraft.enunciado.trim().length < 5 ||
      editDraft.optionTexts.some((t) => t.trim().length === 0)
    ) {
      onToast('El enunciado y las 3 opciones no pueden quedar vacíos.');
      return;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === id
          ? applyInlineEditToReauditItem(it, {
              bloque: editDraft.bloque,
              tema: editDraft.bloque === 'TEORIA' ? editDraft.tema : null,
              enunciado: editDraft.enunciado.trim(),
              optionTexts: [
                editDraft.optionTexts[0].trim(),
                editDraft.optionTexts[1].trim(),
                editDraft.optionTexts[2].trim(),
              ],
              correctIdx: editDraft.correctIdx,
              retroalimentacion: editDraft.retroalimentacion.trim(),
              notaActualizacion: editDraft.notaActualizacion.trim() || undefined,
            })
          : it
      )
    );
    setEditingId(null);
    setEditDraft(null);
  };

  const handleKeepAllReds = () => {
    setItems((prev) =>
      prev.map((it) => (it.category === 'roja' ? { ...it, action: 'keep' } : it))
    );
  };

  const handleDeleteAllReds = () => {
    setItems((prev) =>
      prev.map((it) => (it.category === 'roja' ? { ...it, action: 'delete' } : it))
    );
  };

  const handleConfirmApply = async () => {
    setCommitting(true);
    setCommitError(null);
    try {
      const result = await onApplyChanges({
        updates: commitPlan.updates,
        deleteIds: commitPlan.deleteIds,
      });

      if (!result.ok) {
        setCommitError(
          result.errorMessage ||
            'Error aplicando cambios en Firestore. Revisa tu conexión o sesión e inténtalo de nuevo.'
        );
        return;
      }

      const parts: string[] = [];
      if (commitPlan.updatedContentCount > 0) {
        parts.push(`${commitPlan.updatedContentCount} actualizadas`);
      }
      if (commitPlan.deletedCount > 0) {
        parts.push(`${commitPlan.deletedCount} eliminadas`);
      }
      if (commitPlan.keptStampedCount > 0) {
        parts.push(`${commitPlan.keptStampedCount} verificadas (${CURRENT_AUDIT_VERSION})`);
      }
      const syncLabel = result.syncedToCloud
        ? ' · Sincronizado con Firebase'
        : ' · Guardado local';
      onToast(`Re-auditoría aplicada: ${parts.join(', ')}${syncLabel}`);
      onClose();
    } finally {
      setCommitting(false);
    }
  };

  const progressPct =
    targetTotal > 0 ? Math.min(100, Math.round((items.length / targetTotal) * 100)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Re-auditoría del banco de preguntas existente"
      data-testid="bank-reaudit-modal"
      className="fixed inset-0 z-50 bg-[#040811]/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
    >
      <div className="w-full max-w-5xl max-h-[94vh] rounded-2xl bg-[#0b111d] border border-[#223047] shadow-2xl flex flex-col overflow-hidden">
        {/* HEADER */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0e1625] flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="font-display text-lg sm:text-xl font-bold text-white leading-tight">
                {phase === 'setup'
                  ? 'Re-auditar banco existente · Auditoría Integral CNP 2026'
                  : phase === 'running'
                    ? 'Re-auditando banco en lotes seguros...'
                    : 'Revisión de Re-auditoría (Staging)'}
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {phase === 'setup'
                ? 'Pasa tus preguntas guardadas por el auditor integral (Jurídicas BOE 2026 · Sociales doctrina/ONU/INE/OMS · Técnico-Científicas RAE/RGC/OSI/armas) con revisión previa antes de guardar.'
                : phase === 'running'
                  ? 'Resolución independiente opción por opción (a, b, c) con protección literal de Ortografía y pausa anti-cuota entre lotes de 15.'
                  : 'Ningún cambio se aplica automáticamente. Revisa las incidencias (Antes → Después) y confirma al final para actualizar Firestore en lotes.'}
            </p>
          </div>

          <button
            type="button"
            disabled={committing}
            onClick={() => {
              if (phase === 'running') {
                handleStopAndReview();
              } else {
                onClose();
              }
            }}
            aria-label="Cerrar modal de re-auditoría"
            className="p-2 rounded-xl bg-[#111927] border border-[#223047] text-slate-400 hover:text-white hover:border-slate-500 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* PHASE 1: SCOPE SELECTOR */}
        {phase === 'setup' && (
          <div className="p-5 space-y-5 overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setScope('pending')}
                data-testid="reaudit-scope-pending"
                className={`rounded-2xl p-4 border text-left transition-colors cursor-pointer space-y-1.5 ${
                  scope === 'pending'
                    ? 'bg-sky-500/12 border-sky-400 text-white'
                    : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">
                    Solo pendientes de re-auditar
                  </span>
                  <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300">
                    {pendingCount} preg.
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Analiza únicamente preguntas sin la marca{' '}
                  <span className="font-mono text-slate-200">auditVersion: &quot;{CURRENT_AUDIT_VERSION}&quot;</span>.
                  Ideal para revisar por tandas sin repetir las ya verificadas.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setScope('all')}
                data-testid="reaudit-scope-all"
                className={`rounded-2xl p-4 border text-left transition-colors cursor-pointer space-y-1.5 ${
                  scope === 'all'
                    ? 'bg-sky-500/12 border-sky-400 text-white'
                    : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">Todo el banco</span>
                  <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded-md bg-[#090e17] border border-[#223047] text-slate-200">
                    {allQuestions.length} preg.
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Vuelve a auditar las {allQuestions.length} preguntas guardadas desde cero,
                  incluidas las que ya tenían marca previa.
                </p>
              </button>
            </div>

            <div className="rounded-xl bg-[#111927] border border-[#223047] p-4 space-y-2 text-xs text-slate-300">
              <div className="font-bold text-white flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-amber-400" /> Qué comprobará el auditor en cada lote de {REAUDIT_BATCH_SIZE} preguntas:
              </div>
              <ul className="space-y-1.5 text-[11.5px] text-slate-300 list-disc pl-5 leading-relaxed">
                <li>
                  <strong className="text-white">45 temas completos (no solo BOE):</strong> Jurídicas con literalidad BOE 2026 (ley y artículo), Sociales con doctrina y organismos (ONU, INE, OMS) y Técnico-Científicas con RAE/NGLE, RGC/RGV, OSI/TCP-IP y Armas.
                </li>
                <li>
                  <strong className="text-white">Resolución desde cero (a, b y c por separado):</strong> detecta claves erróneas (<span className="text-amber-300 font-semibold">CLAVE_CORREGIDA</span>), erratas/normativa 2026 (<span className="text-amber-300 font-semibold">ACTUALIZADA</span>), preguntas sin solución única o plazos vencidos como DA 8ª LMD (<span className="text-rose-300 font-semibold">ANULABLE</span>) y repetidas (<span className="text-rose-300 font-semibold">DUPLICADA</span>).
                </li>
                <li>
                  <strong className="text-white">Protección literal de Ortografía/Gramática:</strong> nunca corrige faltas o tildes intencionadas que forman parte del ejercicio.
                </li>
                <li>
                  <strong className="text-white">Ejecución segura por tandas:</strong> pausa de ~1 segundo entre lotes y botón para detener en cualquier momento y revisar lo analizado sin perder nada.
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#223047]">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={selectedScopeCount === 0}
                onClick={handleStartReaudit}
                data-testid="reaudit-start-btn"
                className="min-h-[44px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {selectedScopeCount === 0
                  ? 'No hay preguntas pendientes'
                  : `Comenzar re-auditoría (${selectedScopeCount} preg. · ${selectedScopeBatchCount} ${selectedScopeBatchCount === 1 ? 'lote' : 'lotes'})`}
              </button>
            </div>
          </div>
        )}

        {/* PHASE 2: RUNNING IN BATCHES */}
        {phase === 'running' && (
          <div className="p-6 space-y-5 overflow-y-auto">
            <div className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 text-sm font-bold text-white">
                  {batchError ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />
                  )}
                  <span data-testid="reaudit-progress-label">
                    Lote {Math.min(currentBatchIdx + 1, Math.max(1, batches.length))} de{' '}
                    {Math.max(1, batches.length)} · {items.length} de {targetTotal} preguntas analizadas
                  </span>
                </div>
                <span className="font-mono-num text-sm font-bold text-sky-300">
                  {progressPct}%
                </span>
              </div>

              <div className="w-full h-3 rounded-full bg-[#090e17] border border-[#223047] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-1 text-center">
                <div className="rounded-xl bg-[#090e17] border border-emerald-500/25 p-2.5">
                  <div className="font-mono-num text-lg font-bold text-emerald-300">
                    {summary.sinCambios}
                  </div>
                  <div className="text-[11px] text-slate-400">Sin cambios</div>
                </div>
                <div className="rounded-xl bg-[#090e17] border border-amber-500/30 p-2.5">
                  <div className="font-mono-num text-lg font-bold text-amber-300">
                    {summary.modificadas}
                  </div>
                  <div className="text-[11px] text-slate-400">Modificadas / Clave</div>
                </div>
                <div className="rounded-xl bg-[#090e17] border border-rose-500/30 p-2.5">
                  <div className="font-mono-num text-lg font-bold text-rose-300">
                    {summary.rojas}
                  </div>
                  <div className="text-[11px] text-slate-400">Anulables / Duplicadas</div>
                </div>
              </div>

              {batchError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/12 border border-rose-500/45 p-3.5 text-xs text-rose-100 space-y-2.5"
                >
                  <p className="font-semibold">{batchError}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleRetryCurrentBatch}
                      className="min-h-[36px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Reintentar lote {currentBatchIdx + 1}
                    </button>
                    {items.length > 0 && (
                      <button
                        type="button"
                        onClick={handleReviewPartialAfterError}
                        className="min-h-[36px] px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold cursor-pointer"
                      >
                        Revisar lo analizado hasta ahora ({items.length})
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#223047]">
                <span className="text-[11px] text-slate-400">
                  Pausa automática de ~1 s entre lotes de {REAUDIT_BATCH_SIZE} para cuidar tu cuota de Gemini.
                </span>
                <button
                  type="button"
                  onClick={handleStopAndReview}
                  data-testid="reaudit-stop-review-btn"
                  className="min-h-[40px] px-4 rounded-xl bg-amber-400/15 border border-amber-400/50 hover:bg-amber-400/25 text-amber-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <PauseCircle className="w-4 h-4" />
                  Detener y revisar lo analizado hasta ahora
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 3: STAGING REVIEW */}
        {phase === 'staging' && (
          <>
            {/* Top summary & filter tabs */}
            <div className="px-4 sm:px-5 py-3 border-b border-[#223047] bg-[#0d1421] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  data-testid="reaudit-staging-summary"
                  className="text-xs sm:text-sm font-semibold text-white"
                >
                  <span className="text-emerald-300">{summary.sinCambios} sin cambios</span>
                  <span className="text-slate-500 mx-1.5">·</span>
                  <span className="text-amber-300">
                    {summary.modificadas} modificadas/clave corregida
                  </span>
                  <span className="text-slate-500 mx-1.5">·</span>
                  <span className="text-rose-300">
                    {summary.rojas} anulables/duplicadas
                  </span>
                  {stoppedEarly && (
                    <span className="ml-2 text-[11px] font-normal text-slate-400">
                      (Tanda parcial: {items.length}/{targetTotal})
                    </span>
                  )}
                </p>

                {summary.rojas > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDeleteAllReds}
                      className="min-h-[30px] px-2.5 rounded-lg bg-rose-500/12 border border-rose-500/35 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                    >
                      Eliminar rojas
                    </button>
                    <button
                      type="button"
                      onClick={handleKeepAllReds}
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                    >
                      Conservar rojas
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setFilterTab('incidencias')}
                  data-testid="reaudit-tab-incidencias"
                  className={`rounded-xl px-3 py-2 border text-left transition-colors cursor-pointer ${
                    filterTab === 'incidencias'
                      ? 'bg-sky-500/15 border-sky-400 text-white'
                      : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="text-[11px] text-slate-400">Incidencias</div>
                  <div className="font-mono-num text-base font-bold text-white">
                    {summary.incidencias}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterTab('amarilla')}
                  data-testid="reaudit-tab-amarillas"
                  className={`rounded-xl px-3 py-2 border text-left transition-colors cursor-pointer ${
                    filterTab === 'amarilla'
                      ? 'bg-amber-500/15 border-amber-400 text-white'
                      : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-amber-500/40'
                  }`}
                >
                  <div className="text-[11px] text-amber-300">Amarillas · Clave/Texto</div>
                  <div className="font-mono-num text-base font-bold text-amber-300">
                    {summary.modificadas}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterTab('roja')}
                  data-testid="reaudit-tab-rojas"
                  className={`rounded-xl px-3 py-2 border text-left transition-colors cursor-pointer ${
                    filterTab === 'roja'
                      ? 'bg-rose-500/15 border-rose-400 text-white'
                      : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-rose-500/40'
                  }`}
                >
                  <div className="text-[11px] text-rose-300">Rojas · Anulable/Dup.</div>
                  <div className="font-mono-num text-base font-bold text-rose-300">
                    {summary.rojas}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterTab('verde')}
                  data-testid="reaudit-tab-verdes"
                  className={`rounded-xl px-3 py-2 border text-left transition-colors cursor-pointer ${
                    filterTab === 'verde'
                      ? 'bg-emerald-500/15 border-emerald-400 text-white'
                      : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-emerald-500/40'
                  }`}
                >
                  <div className="text-[11px] text-emerald-300">Verdes · Sin cambios</div>
                  <div className="font-mono-num text-base font-bold text-emerald-300">
                    {summary.sinCambios}
                  </div>
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar por enunciado, tema (ej. T14), motivo..."
                  aria-label="Filtrar resultados de re-auditoría"
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
            </div>

            {/* REVIEW ITEMS LIST */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
              {filteredItems.length === 0 ? (
                <div className="rounded-2xl bg-[#111927] border border-[#223047] p-8 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                  <p className="text-sm font-bold text-white">
                    {filterTab === 'incidencias' && summary.incidencias === 0
                      ? `¡Sin incidencias! Las ${summary.sinCambios} preguntas analizadas están correctas.`
                      : 'No hay preguntas en esta vista con el filtro actual.'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {filterTab === 'incidencias' && summary.sinCambios > 0
                      ? `Pulsa «Aplicar cambios seleccionados al Banco» abajo para marcarlas como auditVersion: "${CURRENT_AUDIT_VERSION}" en Firestore.`
                      : 'Cambia de pestaña arriba o limpia la búsqueda.'}
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isEditing = editingId === item.id && editDraft !== null;
                  const borderTone =
                    item.category === 'roja'
                      ? item.action === 'delete'
                        ? 'border-rose-500/50 bg-rose-500/[0.06]'
                        : 'border-slate-600/60 bg-[#111927]'
                      : item.category === 'amarilla'
                        ? item.action === 'update'
                          ? 'border-amber-400/50 bg-amber-500/[0.06]'
                          : 'border-slate-600/60 bg-[#111927]'
                        : 'border-emerald-500/30 bg-[#111927]';

                  const origLetter = LETTERS[item.originalCorrectIndex];
                  const propLetter = LETTERS[item.proposedCorrectIndex];

                  return (
                    <article
                      key={item.id}
                      data-testid={`reaudit-item-${item.id}`}
                      className={`rounded-2xl border p-4 space-y-3 transition-colors ${borderTone}`}
                    >
                      {/* Top row: Action toggle + badges + Edit */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleItem(item.id)}
                            data-testid={`reaudit-toggle-${item.id}`}
                            className={`min-h-[32px] px-3 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                              item.action === 'delete'
                                ? 'bg-rose-500 text-white border-rose-400'
                                : item.action === 'update'
                                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            }`}
                          >
                            {item.action === 'delete' ? (
                              <>
                                <Trash2 className="w-3.5 h-3.5" /> Eliminar del banco
                              </>
                            ) : item.action === 'update' ? (
                              <>
                                <Check className="w-3.5 h-3.5" /> Aplicar cambio
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {item.category === 'roja'
                                  ? 'Conservar en el banco'
                                  : item.category === 'amarilla'
                                    ? 'Conservar original'
                                    : `Sin cambios (${CURRENT_AUDIT_VERSION})`}
                              </>
                            )}
                          </button>

                          <span className="text-[11px] font-bold text-sky-400">
                            {item.proposed.bloque === 'TEORIA' && item.proposed.tema !== null
                              ? `T${item.proposed.tema}`
                              : item.proposed.bloque}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-[11px] text-slate-400 truncate max-w-[160px]">
                            {item.original.origen}
                          </span>

                          {item.flags.map((flag) => (
                            <span
                              key={flag}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                flag === 'ANULABLE' || flag === 'DUPLICADA'
                                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                                  : flag === 'CLAVE_CORREGIDA' || flag === 'ACTUALIZADA'
                                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                    : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                              }`}
                            >
                              {flag}
                            </span>
                          ))}

                          {!item.proposed.permitirBarajado && (
                            <span className="text-[10px] text-amber-300 inline-flex items-center gap-1">
                              <Lock className="w-3 h-3" /> Orden fijo
                            </span>
                          )}
                          {item.manuallyEdited && (
                            <span className="text-[10px] font-bold text-sky-300">
                              Editada manualmente
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {/* Quick 1-tap A/B/C correct option selector */}
                          {!isEditing && (
                            <div
                              className="inline-flex items-center gap-1 bg-[#090e17] border border-[#223047] rounded-lg px-1.5 py-0.5"
                              aria-label="Cambiar opción correcta rápido"
                            >
                              <span className="text-[10px] text-slate-400 px-1">Clave:</span>
                              {([0, 1, 2] as const).map((idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => handleQuickCorrect(item.id, idx)}
                                  data-testid={`reaudit-quick-key-${item.id}-${LETTERS[idx]}`}
                                  className={`w-6 h-6 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                                    item.proposedCorrectIndex === idx
                                      ? 'bg-emerald-400 text-slate-950'
                                      : 'text-slate-400 hover:text-white hover:bg-[#172234]'
                                  }`}
                                >
                                  {LETTERS[idx]}
                                </button>
                              ))}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              isEditing
                                ? (setEditingId(null), setEditDraft(null))
                                : handleStartEdit(item)
                            }
                            className="min-h-[30px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] font-semibold text-slate-200 hover:border-sky-400 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3 text-sky-400" />
                            {isEditing ? 'Cerrar' : 'Editar'}
                          </button>
                        </div>
                      </div>

                      {/* INLINE EDITOR */}
                      {isEditing && editDraft ? (
                        <div className="rounded-xl bg-[#090e17] border border-sky-400/40 p-3.5 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                                Bloque
                              </label>
                              <select
                                value={editDraft.bloque}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    bloque: e.target.value as StudyQuestionBlock,
                                  })
                                }
                                className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white"
                              >
                                <option value="TEORIA">TEORIA</option>
                                <option value="INGLES">INGLES</option>
                                <option value="PSICOTECNICOS">PSICOTECNICOS</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                                Tema (T1–T45)
                              </label>
                              <select
                                value={editDraft.tema}
                                disabled={editDraft.bloque !== 'TEORIA'}
                                onChange={(e) =>
                                  setEditDraft({ ...editDraft, tema: Number(e.target.value) })
                                }
                                className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white disabled:opacity-45"
                              >
                                {TEMARIO.map((t) => (
                                  <option key={t.num} value={t.num}>
                                    T{t.num} · {t.titulo}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                                Correcta
                              </label>
                              <select
                                value={editDraft.correctIdx}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    correctIdx: Number(e.target.value) as 0 | 1 | 2,
                                  })
                                }
                                className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white"
                              >
                                <option value={0}>Opción A</option>
                                <option value={1}>Opción B</option>
                                <option value={2}>Opción C</option>
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                              Enunciado
                            </label>
                            <textarea
                              rows={2}
                              value={editDraft.enunciado}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, enunciado: e.target.value })
                              }
                              className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2 text-xs text-white outline-none focus:border-sky-400"
                            />
                          </div>

                          <div className="space-y-1.5">
                            {([0, 1, 2] as const).map((idx) => (
                              <div key={idx} className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-400 w-5">
                                  {LETTERS[idx]})
                                </span>
                                <input
                                  type="text"
                                  value={editDraft.optionTexts[idx]}
                                  onChange={(e) => {
                                    const nextOpts: [string, string, string] = [
                                      ...editDraft.optionTexts,
                                    ] as [string, string, string];
                                    nextOpts[idx] = e.target.value;
                                    setEditDraft({ ...editDraft, optionTexts: nextOpts });
                                  }}
                                  className="flex-1 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                                />
                              </div>
                            ))}
                          </div>

                          <div>
                            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                              Justificación / Retroalimentación
                            </label>
                            <textarea
                              rows={2}
                              value={editDraft.retroalimentacion}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, retroalimentacion: e.target.value })
                              }
                              className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2 text-xs text-white outline-none focus:border-sky-400"
                            />
                          </div>

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditDraft(null);
                              }}
                              className="min-h-[34px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-slate-300 cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(item.id)}
                              className="min-h-[34px] px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
                            >
                              Guardar cambios en revisión
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* BEFORE -> AFTER KEY DIFF */}
                          {item.claveCorregida && (
                            <div className="rounded-xl bg-amber-500/12 border border-amber-400/40 px-3 py-2 text-xs space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5 font-bold text-amber-200">
                                <span>Cambio de clave:</span>
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-200">
                                  Antes: {origLetter}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-amber-300" />
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200">
                                  Después: {propLetter}
                                </span>
                              </div>
                              {item.motivoCambioClave && (
                                <p className="text-[11px] text-amber-100/90 leading-relaxed">
                                  {item.motivoCambioClave}
                                </p>
                              )}
                            </div>
                          )}

                          {/* BEFORE -> AFTER TEXT DIFF */}
                          {item.textoActualizado && (
                            <div className="rounded-xl bg-[#090e17] border border-amber-400/35 p-3 space-y-2 text-xs">
                              <div className="font-bold text-amber-300 text-[11px]">
                                Antes → Después (Redacción / Actualización 2026)
                              </div>
                              {item.original.enunciado !== item.proposed.enunciado && (
                                <div className="space-y-1">
                                  <p className="text-[11px] text-rose-300/90 line-through leading-snug">
                                    Antes: {item.original.enunciado}
                                  </p>
                                  <p className="text-xs text-emerald-200 font-semibold leading-snug">
                                    Después: {item.proposed.enunciado}
                                  </p>
                                </div>
                              )}
                              {([0, 1, 2] as const).map((idx) =>
                                item.original.opciones[idx].texto !==
                                item.proposed.opciones[idx].texto ? (
                                  <div key={idx} className="space-y-0.5 pl-2 border-l-2 border-amber-400/40">
                                    <p className="text-[11px] text-rose-300/90 line-through">
                                      {LETTERS[idx]}) Antes: {item.original.opciones[idx].texto}
                                    </p>
                                    <p className="text-[11px] text-emerald-200 font-medium">
                                      {LETTERS[idx]}) Después: {item.proposed.opciones[idx].texto}
                                    </p>
                                  </div>
                                ) : null
                              )}
                              {item.motivoActualizacion && (
                                <p className="text-[11px] text-amber-100/85 leading-relaxed">
                                  {item.motivoActualizacion}
                                </p>
                              )}
                            </div>
                          )}

                          {/* RED REASONS: ANULABLE / DUPLICADA */}
                          {(item.anulable || item.duplicada) && (
                            <div className="rounded-xl bg-rose-500/12 border border-rose-500/40 px-3 py-2.5 text-xs space-y-1.5">
                              {item.anulable && (
                                <div className="flex items-start gap-2 text-rose-100">
                                  <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                                  <div>
                                    <span className="font-bold text-rose-300">Anulable: </span>
                                    <span>{item.motivoAnulable}</span>
                                  </div>
                                </div>
                              )}
                              {item.duplicada && (
                                <div className="flex items-start gap-2 text-rose-100">
                                  <Copy className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                                  <div>
                                    <span className="font-bold text-rose-300">
                                      Duplicada en el banco:{' '}
                                    </span>
                                    <span className="text-rose-100/90">
                                      ya existe «{(item.duplicateOfEnunciado || '').slice(0, 110)}»
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* QUESTION STEM & OPTIONS */}
                          <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
                            {item.proposed.enunciado}
                          </p>

                          <div className="grid grid-cols-1 gap-1.5">
                            {item.proposed.opciones.map((opt, idx) => {
                              const isProposedCorrect = idx === item.proposedCorrectIndex;
                              const wasOriginalCorrect =
                                item.claveCorregida && idx === item.originalCorrectIndex;
                              return (
                                <div
                                  key={idx}
                                  className={`rounded-lg px-2.5 py-1.5 text-xs border flex items-start justify-between gap-2 ${
                                    isProposedCorrect
                                      ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-100 font-semibold'
                                      : wasOriginalCorrect
                                        ? 'bg-rose-500/10 border-rose-500/35 text-rose-200 line-through'
                                        : 'bg-[#090e17] border-[#1f2c42] text-slate-300'
                                  }`}
                                >
                                  <span>
                                    <strong className="mr-1.5">{LETTERS[idx]})</strong>
                                    {opt.texto}
                                  </span>
                                  {isProposedCorrect && (
                                    <span className="text-[10px] font-bold text-emerald-300 shrink-0">
                                      {item.claveCorregida ? 'Nueva correcta' : 'Correcta'}
                                    </span>
                                  )}
                                  {wasOriginalCorrect && (
                                    <span className="text-[10px] font-bold text-rose-300 shrink-0">
                                      Clave anterior
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* JUSTIFICATION & PER-OPTION ANALYSIS */}
                          {(item.proposed.retroalimentacion || item.analisisOpciones) && (
                            <div className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2 text-[11px] text-slate-300 space-y-1 leading-relaxed">
                              {item.proposed.retroalimentacion && (
                                <p>
                                  <span className="font-bold text-sky-300">Justificación: </span>
                                  {item.proposed.retroalimentacion}
                                </p>
                              )}
                              {item.analisisOpciones && (
                                <p className="text-slate-400">
                                  <span className="font-semibold text-slate-300">
                                    Análisis a/b/c:{' '}
                                  </span>
                                  {item.analisisOpciones}
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </article>
                  );
                })
              )}
            </div>

            {/* STICKY FOOTER */}
            <div className="px-4 sm:px-5 py-3.5 border-t border-[#223047] bg-[#0e1625] space-y-2.5">
              {commitError && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/15 border border-rose-500/50 px-3 py-2 text-xs text-rose-100"
                >
                  {commitError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-300 space-y-0.5">
                  <div>
                    <strong className="text-amber-300">{commitPlan.updatedContentCount}</strong>{' '}
                    cambios a aplicar ·{' '}
                    <strong className="text-rose-300">{commitPlan.deletedCount}</strong> a eliminar ·{' '}
                    <strong className="text-emerald-300">{commitPlan.keptStampedCount}</strong> a
                    marcar{' '}
                    <span className="font-mono text-slate-200">{CURRENT_AUDIT_VERSION}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Escritura en Firestore por lotes (writeBatch ≤ 400 ops) y sincronización entre dispositivos.
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={committing}
                    onClick={onClose}
                    className="min-h-[42px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    disabled={committing || items.length === 0}
                    onClick={() => void handleConfirmApply()}
                    data-testid="reaudit-apply-btn"
                    className="min-h-[42px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
                  >
                    {committing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Guardando en Firestore...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" /> Aplicar cambios seleccionados al Banco
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
