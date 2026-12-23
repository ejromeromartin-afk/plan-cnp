import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ListChecks,
  Loader2,
  Lock,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  BLOQUE_INFO,
  getCanonicalTopicName,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import type { StudyBlockId, StudyQuestion, StudyQuestionBlock } from '../types/study';
import {
  applySelectedTopicAuditProposals,
  buildPhase1DeterministicAuditProposals,
  buildPhase2AiAuditProposals,
  type TopicAuditProposal,
  type TopicAuditScope,
  type TopicVerificationVerdict,
} from '../utils/topicClassifier';
import { resolveQuestionTopicNumber } from '../utils/studyQuestionV2';

interface StudyTopicAuditModalProps {
  allQuestions: StudyQuestion[];
  onBatchUpdateQuestions: (
    updates: StudyQuestion[]
  ) => Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const AI_BATCH_SIZE = 20;

const TEMARIO_BY_BLOCK: Record<StudyBlockId, typeof TEMARIO> = {
  A: TEMARIO.filter((t) => t.bloque === 'A'),
  B: TEMARIO.filter((t) => t.bloque === 'B'),
  C: TEMARIO.filter((t) => t.bloque === 'C'),
};

function formatTopicBadge(bloque: StudyQuestionBlock, topicNumber: number): string {
  if (bloque === 'INGLES') return 'Inglés';
  if (bloque === 'PSICOTECNICOS') return 'Psicotécnicos';
  if (topicNumber === UNCLASSIFIED_TOPIC_NUMBER || topicNumber < 1 || topicNumber > 45) {
    return 'Sin clasificar (0)';
  }
  const name = getCanonicalTopicName(topicNumber);
  return `T${topicNumber} · ${name}`;
}

export const StudyTopicAuditModal: React.FC<StudyTopicAuditModalProps> = ({
  allQuestions,
  onBatchUpdateQuestions,
  onClose,
  onToast,
}) => {
  const [scope, setScope] = useState<TopicAuditScope>('all');
  const [proposals, setProposals] = useState<TopicAuditProposal[]>([]);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'deterministic' | 'ai'>('all');

  // Phase 2 (optional AI) state
  const [aiRunning, setAiRunning] = useState(false);
  const [aiProcessed, setAiProcessed] = useState(0);
  const [aiTotal, setAiTotal] = useState(0);
  const [aiBatchIndex, setAiBatchIndex] = useState(0);
  const [aiTotalBatches, setAiTotalBatches] = useState(0);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDoneNotice, setAiDoneNotice] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const topicCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const q of allQuestions) {
      if (q.bloque !== 'TEORIA') continue;
      const n = resolveQuestionTopicNumber(q);
      counts.set(n, (counts.get(n) || 0) + 1);
    }
    return counts;
  }, [allQuestions]);

  // Phase 1 runs immediately and deterministically (0 AI calls) whenever scope or bank changes
  const phase1 = useMemo(
    () => buildPhase1DeterministicAuditProposals(allQuestions, scope),
    [allQuestions, scope]
  );

  useEffect(() => {
    // Abort any running Phase 2 scan if scope changes
    abortRef.current?.abort();
    abortRef.current = null;
    setAiRunning(false);
    setAiProcessed(0);
    setAiTotal(0);
    setAiBatchIndex(0);
    setAiTotalBatches(0);
    setAiError(null);
    setAiDoneNotice(null);
    setProposals(phase1.proposals);
  }, [phase1]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        abortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      abortRef.current?.abort();
    };
  }, [applying, onClose]);

  const visibleProposals = useMemo(() => {
    if (sourceFilter === 'all') return proposals;
    return proposals.filter((p) => p.source === sourceFilter);
  }, [proposals, sourceFilter]);

  const selectedCount = useMemo(
    () => proposals.filter((p) => p.selected).length,
    [proposals]
  );

  const toggleProposal = (questionId: string) => {
    setProposals((prev) =>
      prev.map((p) =>
        p.questionId === questionId ? { ...p, selected: !p.selected } : p
      )
    );
  };

  const setAllVisibleSelection = (selected: boolean) => {
    const visibleIds = new Set(visibleProposals.map((p) => p.questionId));
    setProposals((prev) =>
      prev.map((p) => (visibleIds.has(p.questionId) ? { ...p, selected } : p))
    );
  };

  const handleRunPhase2Ai = async () => {
    if (aiRunning) return;
    const candidates = phase1.aiCandidates;
    if (candidates.length === 0) {
      setAiDoneNotice('No hay preguntas pendientes sin bloquear para revisar con IA en este ámbito.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    const totalBatches = Math.ceil(candidates.length / AI_BATCH_SIZE);
    setAiRunning(true);
    setAiError(null);
    setAiDoneNotice(null);
    setAiProcessed(0);
    setAiTotal(candidates.length);
    setAiBatchIndex(0);
    setAiTotalBatches(totalBatches);

    let addedByAi = 0;

    try {
      for (let batchIdx = 0; batchIdx < totalBatches; batchIdx += 1) {
        if (controller.signal.aborted) break;
        setAiBatchIndex(batchIdx + 1);
        const slice = candidates.slice(
          batchIdx * AI_BATCH_SIZE,
          (batchIdx + 1) * AI_BATCH_SIZE
        );

        const resp = await fetch('/api/study/verify-topic-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            questions: slice.map((q) => ({
              id: q.id,
              bloque: q.bloque,
              tema: q.bloque === 'TEORIA' ? resolveQuestionTopicNumber(q) : null,
              enunciado: q.enunciado,
              opciones: q.opciones.map((o) => o.texto),
              retroalimentacion: q.retroalimentacion.slice(0, 220),
            })),
          }),
        });

        const rawText = await resp.text();
        let json: {
          ok?: boolean;
          verdicts?: TopicVerificationVerdict[];
          error?: string;
        } = {};
        try {
          json = JSON.parse(rawText) as {
            ok?: boolean;
            verdicts?: TopicVerificationVerdict[];
            error?: string;
          };
        } catch {
          throw new Error('Respuesta inválida del servicio de verificación IA.');
        }

        if (!resp.ok || !json.ok || !Array.isArray(json.verdicts)) {
          throw new Error(
            json.error ||
              (resp.status === 503
                ? 'Gemini IA no está disponible en este entorno. La Fase 1 determinista sigue funcionando al 100 % sin coste.'
                : `No se pudo completar el lote ${batchIdx + 1} (HTTP ${resp.status}).`)
          );
        }

        const aiProposals = buildPhase2AiAuditProposals(slice, json.verdicts);
        if (aiProposals.length > 0) {
          addedByAi += aiProposals.length;
          setProposals((prev) => {
            const existingById = new Map(prev.map((item) => [item.questionId, item]));
            for (const item of aiProposals) {
              if (!existingById.has(item.questionId)) {
                existingById.set(item.questionId, item);
              }
            }
            return Array.from(existingById.values());
          });
        }

        setAiProcessed((prev) => Math.min(candidates.length, prev + slice.length));
      }

      if (!controller.signal.aborted) {
        setAiDoneNotice(
          addedByAi > 0
            ? `Fase 2 completada: ${addedByAi} nuevas propuestas detectadas por IA listas para revisar.`
            : 'Fase 2 completada: la IA confirmó que el resto de preguntas están en su tema correcto.'
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setAiDoneNotice('Análisis con IA cancelado por el usuario. Las propuestas ya detectadas siguen disponibles.');
      } else {
        setAiError(
          err instanceof Error
            ? err.message
            : 'No se pudo completar el análisis con IA.'
        );
      }
    } finally {
      abortRef.current = null;
      setAiRunning(false);
    }
  };

  const handleCancelPhase2 = () => {
    abortRef.current?.abort();
  };

  const handleApplySelected = async () => {
    if (applying || selectedCount === 0) return;
    setApplying(true);
    try {
      const { updatedQuestions } = applySelectedTopicAuditProposals(allQuestions, proposals);
      if (updatedQuestions.length === 0) {
        onToast('No hay correcciones seleccionadas para aplicar');
        return;
      }
      const res = await onBatchUpdateQuestions(updatedQuestions);
      if (!res.ok) {
        onToast(res.errorMessage || 'No se pudieron aplicar las correcciones');
        return;
      }
      const appliedIds = new Set(updatedQuestions.map((q) => q.id));
      setProposals((prev) => prev.filter((p) => !appliedIds.has(p.questionId)));
      onToast(
        res.syncedToCloud
          ? `${res.updatedCount} preguntas reubicadas y sincronizadas (estadísticas e historial intactos)`
          : `${res.updatedCount} preguntas reubicadas en el banco local (estadísticas e historial intactos)`
      );
    } finally {
      setApplying(false);
    }
  };

  const aiPct = aiTotal > 0 ? Math.min(100, Math.round((aiProcessed / aiTotal) * 100)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="topic-audit-modal-title"
      data-testid="study-topic-audit-modal"
      className="fixed inset-0 z-[95] bg-slate-950/90 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!applying && !aiRunning) onClose();
      }}
    >
      <div
        className="w-full max-w-5xl rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0b1220] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ListChecks className="w-5 h-5 text-sky-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="topic-audit-modal-title"
                className="font-display text-lg sm:text-xl font-bold text-white truncate"
              >
                Auditar temas del banco (1–45)
              </h2>
              <p className="text-[11px] text-slate-400">
                Fase 1 determinista (0 € · instantánea) + Fase 2 opcional con IA. Revisa antes de aplicar; tus preguntas fijadas nunca se tocan.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
            aria-label="Cerrar auditoría de temas"
            className="w-9 h-9 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope selector + Phase 1 KPIs + Phase 2 AI controls */}
        <div className="p-4 sm:p-5 border-b border-[#223047] space-y-3.5 shrink-0 bg-[#0d1422]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
            <div className="flex-1 min-w-0 space-y-1">
              <label
                htmlFor="topic-audit-scope-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Ámbito de auditoría
              </label>
              <select
                id="topic-audit-scope-select"
                data-testid="topic-audit-scope-select"
                disabled={aiRunning || applying}
                value={scope === 'all' ? 'all' : String(scope)}
                onChange={(e) => {
                  const val = e.target.value;
                  setScope(val === 'all' ? 'all' : Number(val));
                }}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-sky-400"
              >
                <option value="all">
                  Todo el banco ({allQuestions.length.toLocaleString('es-ES')} preguntas)
                </option>
                <option value="0">
                  Sin clasificar (0) — {topicCounts.get(0) || 0} preguntas
                </option>
                {(['A', 'B', 'C'] as StudyBlockId[]).map((blk) => (
                  <optgroup
                    key={blk}
                    label={`Bloque ${blk} · ${BLOQUE_INFO[blk].name}`}
                  >
                    {TEMARIO_BY_BLOCK[blk].map((t) => (
                      <option key={t.num} value={String(t.num)}>
                        Tema {t.num} · {t.titulo} ({topicCounts.get(t.num) || 0})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            {/* Phase 2 optional AI button */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {aiRunning ? (
                <button
                  type="button"
                  data-testid="cancel-phase2-ai-btn"
                  onClick={handleCancelPhase2}
                  className="min-h-[40px] px-4 rounded-xl bg-rose-500/15 border border-rose-400/50 hover:bg-rose-500/25 text-rose-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" /> Cancelar IA
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="run-phase2-ai-btn"
                  disabled={applying || phase1.aiCandidates.length === 0}
                  onClick={() => void handleRunPhase2Ai()}
                  className="min-h-[40px] px-4 rounded-xl bg-sky-500/15 border border-sky-400/45 hover:bg-sky-500/25 disabled:opacity-40 text-sky-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-sky-400" />
                  Fase 2: Revisar con IA ({phase1.aiCandidates.length})
                </button>
              )}
            </div>
          </div>

          {/* KPI Summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Analizadas (Fase 1)
              </div>
              <div
                data-testid="audit-scanned-count"
                className="font-mono-num text-base font-bold text-white mt-0.5"
              >
                {phase1.scannedCount.toLocaleString('es-ES')}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1">
                <Lock className="w-3 h-3 text-emerald-400" /> Fijadas omitidas
              </div>
              <div
                data-testid="audit-locked-count"
                className="font-mono-num text-base font-bold text-emerald-400 mt-0.5"
              >
                {phase1.skippedLockedCount.toLocaleString('es-ES')}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Desubicadas / Malformadas
              </div>
              <div
                data-testid="audit-misclassified-count"
                className="font-mono-num text-base font-bold text-amber-300 mt-0.5"
              >
                {phase1.misclassifiedCount} / {phase1.malformedCount}
              </div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Propuestas totales
              </div>
              <div
                data-testid="audit-proposals-count"
                className="font-mono-num text-base font-bold text-sky-400 mt-0.5"
              >
                {proposals.length}
              </div>
            </div>
          </div>

          {/* Phase 2 Progress Bar */}
          {aiRunning && (
            <div className="rounded-xl bg-sky-500/10 border border-sky-400/35 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-sky-200 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  Analizando con IA · Lote {aiBatchIndex}/{aiTotalBatches} (lotes de {AI_BATCH_SIZE})
                </span>
                <span className="font-mono-num">
                  {aiProcessed}/{aiTotal} ({aiPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#172234] overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-300"
                  style={{ width: `${aiPct}%` }}
                />
              </div>
            </div>
          )}

          {aiError && (
            <div
              role="alert"
              className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{aiError}</span>
            </div>
          )}

          {aiDoneNotice && !aiError && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/35 px-3.5 py-2 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{aiDoneNotice}</span>
            </div>
          )}
        </div>

        {/* Review Table Controls */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[#223047] flex flex-wrap items-center justify-between gap-2 bg-[#111927] shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Todas (${proposals.length})` },
                {
                  id: 'deterministic',
                  label: `Deterministas (${proposals.filter((p) => p.source === 'deterministic').length})`,
                },
                {
                  id: 'ai',
                  label: `IA (${proposals.filter((p) => p.source === 'ai').length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceFilter(tab.id)}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                  sourceFilter === tab.id
                    ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                    : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {visibleProposals.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAllVisibleSelection(true)}
                className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5" /> Marcar todas
              </button>
              <span className="text-slate-600">·</span>
              <button
                type="button"
                onClick={() => setAllVisibleSelection(false)}
                className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Desmarcar
              </button>
            </div>
          )}
        </div>

        {/* Review Table Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {visibleProposals.length === 0 ? (
            <div
              data-testid="audit-empty-state"
              className="rounded-xl bg-[#090e17] border border-[#223047] p-8 text-center space-y-2"
            >
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <p className="text-sm font-bold text-white">
                Sin desajustes deterministas en este ámbito
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Todas las preguntas analizadas cumplen el catálogo canónico (1–45) y las reglas de desambiguación. Puedes ejecutar la Fase 2 con IA si quieres una revisión semántica profunda.
              </p>
            </div>
          ) : (
            <div className="space-y-2" data-testid="topic-audit-proposals-list">
              {visibleProposals.map((prop) => (
                <label
                  key={prop.questionId}
                  data-testid="topic-audit-proposal-row"
                  className={`block rounded-xl border p-3 transition-colors cursor-pointer ${
                    prop.selected
                      ? 'bg-[#090e17] border-sky-400/45'
                      : 'bg-[#090e17]/50 border-[#223047] opacity-70'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={prop.selected}
                      onChange={() => toggleProposal(prop.questionId)}
                      className="mt-1 accent-sky-400 w-4 h-4 shrink-0 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-xs sm:text-sm font-semibold text-white leading-snug line-clamp-2">
                        {prop.enunciado}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-rose-200 font-semibold max-w-[260px] truncate">
                          Actual: {formatTopicBadge(prop.currentBloque, prop.currentTopicNumber)}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span
                          className={`px-2 py-0.5 rounded border font-bold max-w-[280px] truncate ${
                            prop.proposedTopicNumber === 0 && prop.proposedBloque === 'TEORIA'
                              ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                              : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                          }`}
                        >
                          Propuesto: {formatTopicBadge(prop.proposedBloque, prop.proposedTopicNumber)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#172234] text-slate-300 font-mono text-[10px]">
                          {prop.source === 'ai' ? 'IA' : 'Determinista'}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-400 leading-snug">
                        Motivo: <span className="text-slate-300">{prop.reason}</span>
                      </p>
                    </div>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-[#223047] bg-[#0b1220] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-slate-400">
            Al aplicar se actualiza el tema en el banco manteniendo intactos tus aciertos, fallos, favoritas e historial.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={() => {
                abortRef.current?.abort();
                onClose();
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="button"
              data-testid="apply-topic-audit-btn"
              disabled={applying || aiRunning || selectedCount === 0}
              onClick={() => void handleApplySelected()}
              className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {applying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Aplicando...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Aplicar correcciones seleccionadas ({selectedCount})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
