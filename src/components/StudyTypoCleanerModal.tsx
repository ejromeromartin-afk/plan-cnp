import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Pencil,
  Wand2,
  X,
} from 'lucide-react';
import type { StudyQuestion } from '../types/study';
import { analyzeBankForTypos } from '../utils/ocrTypoCleaner';

interface StudyTypoCleanerModalProps {
  allQuestions: StudyQuestion[];
  onBatchUpdateQuestions: (
    updates: StudyQuestion[]
  ) => Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }>;
  onEditQuestion: (question: StudyQuestion) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const StudyTypoCleanerModal: React.FC<StudyTypoCleanerModalProps> = ({
  allQuestions,
  onBatchUpdateQuestions,
  onEditQuestion,
  onClose,
  onToast,
}) => {
  const analysis = useMemo(() => analyzeBankForTypos(allQuestions), [allQuestions]);
  const [activeTab, setActiveTab] = useState<'auto' | 'suspicious'>(() =>
    analysis.autoFixes.length > 0 ? 'auto' : 'suspicious'
  );
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [applying, setApplying] = useState(false);

  // Pre-select all safe auto-fixes by default whenever the candidate list updates
  useEffect(() => {
    setSelectedIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const item of analysis.autoFixes) {
        next[item.questionId] = prev[item.questionId] ?? true;
      }
      return next;
    });
  }, [analysis.autoFixes]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, applying]);

  const selectedCandidates = useMemo(
    () => analysis.autoFixes.filter((c) => selectedIds[c.questionId] !== false),
    [analysis.autoFixes, selectedIds]
  );

  const handleToggleAll = (checked: boolean) => {
    const next: Record<string, boolean> = {};
    for (const item of analysis.autoFixes) {
      next[item.questionId] = checked;
    }
    setSelectedIds(next);
  };

  const handleApplySelected = async () => {
    if (selectedCandidates.length === 0 || applying) return;
    setApplying(true);
    try {
      const res = await onBatchUpdateQuestions(selectedCandidates.map((c) => c.updated));
      if (!res.ok) {
        onToast(res.errorMessage || 'Error aplicando las correcciones en Firestore.');
        return;
      }
      onToast(
        res.syncedToCloud
          ? `${res.updatedCount} correcciones aplicadas y guardadas en Firestore`
          : `${res.updatedCount} correcciones aplicadas localmente`
      );
      if (analysis.suspicious.length === 0) {
        onClose();
      }
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="typo-cleaner-modal-title"
      className="fixed inset-0 z-[80] bg-slate-950/90 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!applying) onClose();
      }}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0b1220]">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 text-emerald-400 text-[11px] font-bold uppercase tracking-wider">
              <Wand2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Limpiador local OCR · 0 € / Sin IA</span>
            </div>
            <h2
              id="typo-cleaner-modal-title"
              className="font-display text-lg sm:text-xl font-bold text-white leading-tight"
            >
              Revisar erratas del banco ({allQuestions.length} preguntas analizadas)
            </h2>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            aria-label="Cerrar revisor de erratas"
            className="w-9 h-9 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 sm:px-5 pt-3 pb-2.5 border-b border-[#223047] flex flex-wrap items-center justify-between gap-2 bg-[#0d1524]">
          <div role="tablist" aria-label="Tipos de erratas detectadas" className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'auto'}
              onClick={() => setActiveTab('auto')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                activeTab === 'auto'
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Correcciones seguras ({analysis.autoFixes.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'suspicious'}
              onClick={() => setActiveTab('suspicious')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                activeTab === 'suspicious'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Sospechosas ({analysis.suspicious.length})
            </button>
          </div>

          {activeTab === 'auto' && analysis.autoFixes.length > 0 && (
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => handleToggleAll(true)}
                className="text-sky-300 hover:text-sky-200 font-semibold cursor-pointer"
              >
                Marcar todas
              </button>
              <span className="text-slate-600">·</span>
              <button
                type="button"
                onClick={() => handleToggleAll(false)}
                className="text-slate-400 hover:text-slate-200 font-semibold cursor-pointer"
              >
                Desmarcar todas
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {activeTab === 'auto' ? (
            analysis.autoFixes.length === 0 ? (
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-6 text-center space-y-1.5">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-white">
                  Sin erratas OCR automáticas pendientes
                </p>
                <p className="text-xs text-slate-400">
                  No se encontraron patrones de "¿ué", espacios dobles, saltos de línea rotos ni caracteres corruptos.
                </p>
              </div>
            ) : (
              analysis.autoFixes.map((item) => {
                const checked = selectedIds[item.questionId] !== false;
                return (
                  <article
                    key={item.questionId}
                    className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                      checked
                        ? 'bg-[#090e17] border-emerald-400/40'
                        : 'bg-[#090e17]/60 border-[#223047] opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({
                              ...prev,
                              [item.questionId]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-emerald-400 cursor-pointer"
                        />
                        <span className="text-sky-400">
                          {item.original.bloque === 'TEORIA' && item.original.tema !== null
                            ? `Tema ${item.original.tema}`
                            : item.original.bloque}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-300 font-normal">{item.reasons.join(' · ')}</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => onEditQuestion(item.original)}
                        className="min-h-[30px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Editar
                      </button>
                    </div>

                    <div className="space-y-2">
                      {item.diffs.map((d) => (
                        <div
                          key={d.field}
                          className="rounded-lg bg-[#111927] border border-[#1f2c42] p-2.5 space-y-1.5 text-xs"
                        >
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            {d.label}
                          </div>
                          <div className="rounded-md bg-rose-500/10 border border-rose-500/25 px-2.5 py-1.5 text-rose-200 whitespace-pre-wrap break-words">
                            <span className="text-[10px] font-bold uppercase text-rose-400 mr-1.5">
                              Antes:
                            </span>
                            {d.before}
                          </div>
                          <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 text-emerald-100 whitespace-pre-wrap break-words">
                            <span className="text-[10px] font-bold uppercase text-emerald-400 mr-1.5">
                              Después:
                            </span>
                            {d.after}
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })
            )
          ) : analysis.suspicious.length === 0 ? (
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-6 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
              <p className="text-sm font-bold text-white">
                No se detectaron preguntas sospechosas
              </p>
              <p className="text-xs text-slate-400">
                Sin letras sueltas, interrogaciones sin apertura, opciones en minúscula ni signos repetidos.
              </p>
            </div>
          ) : (
            analysis.suspicious.map((item) => (
              <article
                key={item.questionId}
                className="rounded-xl bg-[#090e17] border border-amber-400/35 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-sky-400">
                        {item.question.bloque === 'TEORIA' && item.question.tema !== null
                          ? `Tema ${item.question.tema}`
                          : item.question.bloque}
                      </span>
                      {item.issues.map((iss, idx) => (
                        <span
                          key={`${iss.code}_${idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-200 font-semibold"
                        >
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {iss.label}
                        </span>
                      ))}
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
                      {item.question.enunciado}
                    </p>
                    <ul className="space-y-0.5 text-[11px] text-amber-200/90">
                      {item.issues.map((iss, idx) => (
                        <li key={`${iss.code}_d_${idx}`}>• {iss.detail}</li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onEditQuestion(item.question)}
                    className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Editar
                  </button>
                </div>
              </article>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#223047] bg-[#0b1220] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            100 % local en tu navegador · Guardado en lotes (máx. 450 docs/batch).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-xl bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cerrar
            </button>
            {activeTab === 'auto' && analysis.autoFixes.length > 0 && (
              <button
                type="button"
                disabled={applying || selectedCandidates.length === 0}
                onClick={() => void handleApplySelected()}
                data-testid="apply-typo-fixes-btn"
                className="min-h-[38px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {applying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Aplicando...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" /> Aplicar {selectedCandidates.length} correcciones
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
