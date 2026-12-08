import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FileCheck2,
  Loader2,
  Lock,
  Scale,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import type {
  StudyQuestion,
  StudyQuestionBlock,
  StudyQuestionOption,
} from '../types/study';
import {
  summarizeStagingCounts,
  updateStagedItemAfterEdit,
  type StagedImportQuestion,
  type StagingStatus,
} from '../utils/importAuditPipeline';
import { getCorrectOptionIndex } from '../utils/studyQuestionV2';

type StagingFilter = 'all' | StagingStatus;

interface StudyImportStagingModalProps {
  items: StagedImportQuestion[];
  existingBank: StudyQuestion[];
  fileNames: string[];
  committing: boolean;
  onUpdateItems: (next: StagedImportQuestion[]) => void;
  onConfirmImport: (selectedQuestions: StudyQuestion[]) => Promise<void>;
  onCancel: () => void;
  onDiscardDraft?: () => Promise<void> | void;
  discardingDraft?: boolean;
}

interface EditDraftState {
  bloque: StudyQuestionBlock;
  tema: number;
  enunciado: string;
  optionTexts: [string, string, string];
  correctIdx: 0 | 1 | 2;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion: string;
  anulable: boolean;
  motivoAnulable: string;
}

const OPTION_LETTERS = ['a', 'b', 'c'] as const;

export const StudyImportStagingModal: React.FC<StudyImportStagingModalProps> = ({
  items,
  existingBank,
  fileNames,
  committing,
  onUpdateItems,
  onConfirmImport,
  onCancel,
  onDiscardDraft,
  discardingDraft = false,
}) => {
  const [filter, setFilter] = useState<StagingFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingTempId, setEditingTempId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraftState | null>(null);

  const counts = useMemo(() => summarizeStagingCounts(items), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (!q) return true;
      const inStem = item.question.enunciado.toLowerCase().includes(q);
      const inOpts = item.question.opciones.some((o) => o.texto.toLowerCase().includes(q));
      const inFeedback = item.question.retroalimentacion.toLowerCase().includes(q);
      const inTema = item.question.tema !== null && `t${item.question.tema}`.includes(q);
      return inStem || inOpts || inFeedback || inTema;
    });
  }, [items, filter, searchQuery]);

  const toggleSelect = (tempId: string) => {
    onUpdateItems(
      items.map((it) => (it.tempId === tempId ? { ...it, selected: !it.selected } : it))
    );
  };

  const handleSelectAll = () => {
    onUpdateItems(items.map((it) => ({ ...it, selected: true })));
  };

  const handleSelectValidOnly = () => {
    onUpdateItems(items.map((it) => ({ ...it, selected: it.status !== 'roja' })));
  };

  const handleUnselectAll = () => {
    onUpdateItems(items.map((it) => ({ ...it, selected: false })));
  };

  const handleDiscard = (tempId: string) => {
    if (editingTempId === tempId) {
      setEditingTempId(null);
      setEditDraft(null);
    }
    onUpdateItems(items.filter((it) => it.tempId !== tempId));
  };

  const startEditing = (item: StagedImportQuestion) => {
    const correctIdx = getCorrectOptionIndex(item.question.opciones);
    setEditingTempId(item.tempId);
    setEditDraft({
      bloque: item.question.bloque,
      tema: item.question.tema ?? 1,
      enunciado: item.question.enunciado,
      optionTexts: [
        item.question.opciones[0].texto,
        item.question.opciones[1].texto,
        item.question.opciones[2].texto,
      ],
      correctIdx,
      retroalimentacion: item.question.retroalimentacion,
      actualizadaBOE: item.question.actualizadaBOE,
      notaActualizacion: item.question.notaActualizacion || '',
      anulable: item.anulable,
      motivoAnulable: item.motivoAnulable || '',
    });
  };

  const cancelEditing = () => {
    setEditingTempId(null);
    setEditDraft(null);
  };

  const saveEdit = (item: StagedImportQuestion) => {
    if (!editDraft) return;
    if (
      editDraft.enunciado.trim().length < 6 ||
      editDraft.optionTexts.some((t) => t.trim().length === 0)
    ) {
      return;
    }

    const opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption] = [
      { texto: editDraft.optionTexts[0].trim(), esCorrecta: editDraft.correctIdx === 0 },
      { texto: editDraft.optionTexts[1].trim(), esCorrecta: editDraft.correctIdx === 1 },
      { texto: editDraft.optionTexts[2].trim(), esCorrecta: editDraft.correctIdx === 2 },
    ];

    const updated = updateStagedItemAfterEdit(
      item,
      {
        bloque: editDraft.bloque,
        tema: editDraft.bloque === 'TEORIA' ? editDraft.tema : null,
        enunciado: editDraft.enunciado.trim(),
        opciones,
        retroalimentacion: editDraft.retroalimentacion.trim(),
        actualizadaBOE: editDraft.actualizadaBOE,
        notaActualizacion: editDraft.actualizadaBOE
          ? editDraft.notaActualizacion.trim()
          : undefined,
        anulable: editDraft.anulable,
        motivoAnulable: editDraft.anulable ? editDraft.motivoAnulable.trim() : undefined,
      },
      existingBank,
      items
    );

    onUpdateItems(items.map((it) => (it.tempId === item.tempId ? updated : it)));
    setEditingTempId(null);
    setEditDraft(null);
  };

  const handleConfirm = async () => {
    const selectedQuestions = items.filter((it) => it.selected).map((it) => it.question);
    if (selectedQuestions.length === 0) return;
    await onConfirmImport(selectedQuestions);
  };

  const getTemaTitle = (temaNum: number | null) => {
    if (temaNum === null) return '';
    return TEMARIO.find((t) => t.num === temaNum)?.titulo || `Tema ${temaNum}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pantalla de revisión de importación CNP 2026"
      data-testid="study-import-staging-modal"
      className="fixed inset-0 z-50 bg-[#040811]/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-hidden"
    >
      <div className="w-full max-w-5xl max-h-[90dvh] rounded-2xl bg-[#0b111d] border border-[#223047] shadow-2xl flex flex-col overflow-hidden">
        {/* COMPACT HEADER */}
        <div className="px-3 sm:px-5 py-2 sm:py-2.5 border-b border-[#223047] bg-[#0e1625] flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 className="font-display text-sm sm:text-lg font-bold text-white leading-tight">
                Revisión previa a la importación · Auditoría CNP 2026
              </h2>
              {fileNames.length > 0 && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#111927] border border-[#223047] text-slate-300 truncate max-w-[180px] sm:max-w-[260px]">
                  {fileNames[0]}
                  {fileNames.length > 1 ? ` (+${fileNames.length - 1})` : ''}
                </span>
              )}
            </div>
            <p className="hidden sm:block text-[11px] text-slate-400 leading-snug">
              Aún no guardadas en el banco · Revisa{' '}
              <span className="text-emerald-300 font-semibold">Verdes</span>, cambios en{' '}
              <span className="text-amber-300 font-semibold">Amarillas</span> y edita o descarta{' '}
              <span className="text-rose-300 font-semibold">Rojas</span>.
            </p>
          </div>

          <button
            type="button"
            disabled={committing || discardingDraft}
            onClick={onCancel}
            aria-label="Cerrar revisión sin importar"
            className="p-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-white hover:border-slate-500 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* COMPACT COUNTERS & FILTER TABS */}
        <div className="px-3 sm:px-5 py-2 border-b border-[#223047] bg-[#0d1421] space-y-1.5 shrink-0">
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => setFilter('all')}
              data-testid="staging-filter-all"
              className={`rounded-lg px-2 py-1.5 border text-left transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                filter === 'all'
                  ? 'bg-sky-500/15 border-sky-400 text-white'
                  : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-slate-500'
              }`}
            >
              <span className="text-[10px] sm:text-[11px] font-semibold text-slate-300 truncate">
                Todas
              </span>
              <span className="font-mono-num text-sm sm:text-base font-black leading-none">
                {counts.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('verde')}
              data-testid="staging-filter-verde"
              className={`rounded-lg px-2 py-1.5 border text-left transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                filter === 'verde'
                  ? 'bg-emerald-500/18 border-emerald-400 text-emerald-100'
                  : 'bg-[#111927] border-emerald-500/30 text-slate-200 hover:border-emerald-400/60'
              }`}
            >
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-emerald-400 truncate">
                <CheckCircle2 className="w-3 h-3 shrink-0 hidden sm:inline" />
                Verdes
              </span>
              <span className="font-mono-num text-sm sm:text-base font-black text-emerald-300 leading-none">
                {counts.verdes}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('amarilla')}
              data-testid="staging-filter-amarilla"
              className={`rounded-lg px-2 py-1.5 border text-left transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                filter === 'amarilla'
                  ? 'bg-amber-500/18 border-amber-400 text-amber-100'
                  : 'bg-[#111927] border-amber-500/30 text-slate-200 hover:border-amber-400/60'
              }`}
            >
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-amber-400 truncate">
                <Scale className="w-3 h-3 shrink-0 hidden sm:inline" />
                Amarillas
              </span>
              <span className="font-mono-num text-sm sm:text-base font-black text-amber-300 leading-none">
                {counts.amarillas}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('roja')}
              data-testid="staging-filter-roja"
              className={`rounded-lg px-2 py-1.5 border text-left transition-colors cursor-pointer flex items-center justify-between gap-1 ${
                filter === 'roja'
                  ? 'bg-rose-500/18 border-rose-400 text-rose-100'
                  : 'bg-[#111927] border-rose-500/30 text-slate-200 hover:border-rose-400/60'
              }`}
            >
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-rose-400 truncate">
                <XCircle className="w-3 h-3 shrink-0 hidden sm:inline" />
                Rojas
              </span>
              <span className="font-mono-num text-sm sm:text-base font-black text-rose-300 leading-none">
                {counts.rojas}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar enunciado, artículo o tema (ej. T7)..."
                className="w-full min-h-[32px] rounded-lg bg-[#090e17] border border-[#223047] pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleSelectAll}
                data-testid="staging-select-all-btn"
                title="Seleccionar todas las preguntas"
                className="min-h-[32px] px-2 sm:px-2.5 rounded-lg bg-[#111927] border border-sky-400/45 hover:border-sky-400 text-[11px] font-semibold text-sky-200 hover:text-white cursor-pointer whitespace-nowrap"
              >
                <span className="sm:hidden">Todas</span>
                <span className="hidden sm:inline">Seleccionar todas</span>
              </button>
              <button
                type="button"
                onClick={handleSelectValidOnly}
                title="Seleccionar válidas (Verdes + Amarillas)"
                className="min-h-[32px] px-2 sm:px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-emerald-400/60 text-[11px] font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
              >
                <span className="sm:hidden">V+A</span>
                <span className="hidden sm:inline">Válidas (V+A)</span>
              </button>
              <button
                type="button"
                onClick={handleUnselectAll}
                title="Desmarcar todas"
                className="min-h-[32px] px-2 sm:px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-slate-500 text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer whitespace-nowrap"
              >
                <span className="sm:hidden">0</span>
                <span className="hidden sm:inline">Desmarcar</span>
              </button>
            </div>
          </div>
        </div>

        {/* QUESTION CARDS LIST — ONLY SCROLLABLE REGION */}
        <div
          data-testid="staging-questions-scroll"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-3 sm:px-5 py-2.5 sm:py-3 space-y-2.5"
        >
          {filteredItems.length === 0 ? (
            <div className="rounded-xl bg-[#111927] border border-[#223047] p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-200">
                No hay preguntas en esta vista.
              </p>
              <p className="text-xs text-slate-400">
                Cambia de filtro o limpia la búsqueda para ver el resto del lote auditado.
              </p>
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const isEditing = editingTempId === item.tempId && editDraft !== null;
              const borderAccent =
                item.status === 'verde'
                  ? 'border-l-emerald-400'
                  : item.status === 'amarilla'
                    ? 'border-l-amber-400'
                    : 'border-l-rose-400';

              const finalCorrectIdx = getCorrectOptionIndex(item.question.opciones);

              return (
                <article
                  key={item.tempId}
                  data-testid={`staging-item-${item.status}`}
                  className={`rounded-xl bg-[#111927] border border-[#223047] border-l-4 ${borderAccent} p-3.5 sm:p-4 space-y-3 transition-opacity ${
                    !item.selected && !isEditing ? 'opacity-75' : ''
                  }`}
                >
                  {/* CARD TOP BAR */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={() => toggleSelect(item.tempId)}
                          className="w-4 h-4 rounded accent-sky-400 cursor-pointer"
                        />
                        <span className="font-mono-num text-xs font-bold text-slate-400">
                          #{idx + 1}
                        </span>
                      </label>

                      {/* STATUS BADGES */}
                      {item.status === 'verde' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Lista
                        </span>
                      )}

                      {item.flags.includes('ACTUALIZADA_BOE') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-[11px] font-bold text-amber-300">
                          <Scale className="w-3 h-3" /> Actualizada BOE 2026
                        </span>
                      )}

                      {item.flags.includes('RESPUESTA_CORREGIDA') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 text-[11px] font-bold text-amber-200">
                          <Sparkles className="w-3 h-3" /> Respuesta corregida
                        </span>
                      )}

                      {item.flags.includes('ANULABLE') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/40 text-[11px] font-bold text-rose-300">
                          <AlertTriangle className="w-3 h-3" /> Anulable
                        </span>
                      )}

                      {item.flags.includes('DUPLICADA') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/40 text-[11px] font-bold text-rose-300">
                          <Copy className="w-3 h-3" /> Duplicada
                        </span>
                      )}

                      {/* BLOCK & TEMA */}
                      <span className="px-2 py-0.5 rounded-md bg-[#090e17] border border-[#223047] text-[11px] font-semibold text-sky-300">
                        {item.question.bloque === 'TEORIA' && item.question.tema !== null
                          ? `TEORÍA · T${item.question.tema}`
                          : item.question.bloque}
                      </span>

                      {item.question.bloque === 'TEORIA' && item.question.tema !== null && (
                        <span className="text-[11px] text-slate-400 truncate max-w-[220px] hidden sm:inline">
                          {getTemaTitle(item.question.tema)}
                        </span>
                      )}

                      {!item.question.permitirBarajado && (
                        <span
                          title="Opción dependiente fijada en c); no se barajan sus opciones"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 border border-slate-600/60 text-[10px] font-semibold text-slate-300"
                        >
                          <Lock className="w-2.5 h-2.5" /> Orden fijo c)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => startEditing(item)}
                          className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] hover:border-sky-400/60 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3 text-sky-400" /> Editar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDiscard(item.tempId)}
                        className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] hover:border-rose-400/60 text-[11px] font-semibold text-slate-300 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Descartar
                      </button>
                    </div>
                  </div>

                  {/* EDIT FORM OR PREVIEW */}
                  {isEditing && editDraft ? (
                    <div className="rounded-xl bg-[#090e17] border border-sky-400/40 p-3.5 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label className="space-y-1">
                          <span className="text-[11px] font-semibold text-slate-400">Bloque</span>
                          <select
                            value={editDraft.bloque}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                bloque: e.target.value as StudyQuestionBlock,
                              })
                            }
                            className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                          >
                            <option value="TEORIA">TEORÍA (Temas 1–45, incl. Ortografía/Gramática)</option>
                            <option value="INGLES">INGLÉS (sin tema)</option>
                            <option value="PSICOTECNICOS">PSICOTÉCNICOS (sin tema)</option>
                          </select>
                        </label>

                        {editDraft.bloque === 'TEORIA' && (
                          <label className="space-y-1">
                            <span className="text-[11px] font-semibold text-slate-400">
                              Tema oficial BOE 2026
                            </span>
                            <select
                              value={editDraft.tema}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, tema: Number(e.target.value) })
                              }
                              className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                            >
                              {TEMARIO.map((t) => (
                                <option key={t.num} value={t.num}>
                                  T{t.num} · {t.titulo}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-400">Enunciado</span>
                        <textarea
                          rows={2}
                          value={editDraft.enunciado}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, enunciado: e.target.value })
                          }
                          className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2.5 text-xs text-white outline-none focus:border-sky-400"
                        />
                      </label>

                      <div className="space-y-2">
                        <span className="text-[11px] font-semibold text-slate-400">
                          Opciones (marca la correcta)
                        </span>
                        {[0, 1, 2].map((optIdx) => (
                          <div key={optIdx} className="flex items-center gap-2">
                            <input
                              type="radio"
                              name={`correct_${item.tempId}`}
                              checked={editDraft.correctIdx === optIdx}
                              onChange={() =>
                                setEditDraft({ ...editDraft, correctIdx: optIdx as 0 | 1 | 2 })
                              }
                              aria-label={`Marcar opción ${OPTION_LETTERS[optIdx]} como correcta`}
                              className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                            />
                            <span className="font-mono-num text-xs font-bold text-slate-400 w-4 shrink-0">
                              {OPTION_LETTERS[optIdx]})
                            </span>
                            <input
                              type="text"
                              value={editDraft.optionTexts[optIdx]}
                              onChange={(e) => {
                                const next: [string, string, string] = [...editDraft.optionTexts];
                                next[optIdx] = e.target.value;
                                setEditDraft({ ...editDraft, optionTexts: next });
                              }}
                              className="flex-1 min-h-[34px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                            />
                          </div>
                        ))}
                      </div>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-400">
                          Retroalimentación jurídica (ley y artículo vigente)
                        </span>
                        <textarea
                          rows={2}
                          value={editDraft.retroalimentacion}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, retroalimentacion: e.target.value })
                          }
                          className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2.5 text-xs text-white outline-none focus:border-sky-400"
                        />
                      </label>

                      <div className="flex flex-wrap items-center gap-4 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editDraft.actualizadaBOE}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, actualizadaBOE: e.target.checked })
                            }
                            className="accent-amber-400"
                          />
                          Actualizada al BOE 2026
                        </label>

                        <label className="inline-flex items-center gap-2 text-xs text-rose-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editDraft.anulable}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, anulable: e.target.checked })
                            }
                            className="accent-rose-400"
                          />
                          Mantener marcada como Anulable
                        </label>
                      </div>

                      {editDraft.actualizadaBOE && (
                        <input
                          type="text"
                          value={editDraft.notaActualizacion}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, notaActualizacion: e.target.value })
                          }
                          placeholder="Detalle del cambio normativo (ej. Actualizada por RD 207/2024...)"
                          className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-amber-400/40 px-2.5 text-xs text-amber-100 outline-none focus:border-amber-400"
                        />
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={cancelEditing}
                          className="min-h-[34px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(item)}
                          className="min-h-[34px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Guardar cambios
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* ENUNCIADO */}
                      <p className="text-sm font-medium text-white leading-relaxed">
                        {item.question.enunciado}
                      </p>

                      {/* 3 OPCIONES */}
                      <div className="grid grid-cols-1 gap-1.5">
                        {item.question.opciones.map((opt, optIdx) => {
                          const wasWrongPdfKey =
                            item.respuestaCorregida &&
                            item.originalPdfCorrectIndex === optIdx &&
                            !opt.esCorrecta;
                          return (
                            <div
                              key={optIdx}
                              className={`rounded-lg px-3 py-2 border text-xs flex items-start justify-between gap-2 ${
                                opt.esCorrecta
                                  ? 'bg-emerald-500/12 border-emerald-400/40 text-emerald-100'
                                  : wasWrongPdfKey
                                    ? 'bg-rose-500/8 border-rose-400/35 text-slate-300'
                                    : 'bg-[#090e17] border-[#1e2a3f] text-slate-300'
                              }`}
                            >
                              <div className="min-w-0 leading-relaxed">
                                <span className="font-mono-num font-bold mr-1.5 text-slate-400">
                                  {OPTION_LETTERS[optIdx]})
                                </span>
                                <span className={wasWrongPdfKey ? 'line-through opacity-80' : ''}>
                                  {opt.texto}
                                </span>
                              </div>
                              {opt.esCorrecta && (
                                <span className="shrink-0 text-[10px] font-bold text-emerald-300 uppercase">
                                  Correcta
                                </span>
                              )}
                              {wasWrongPdfKey && (
                                <span className="shrink-0 text-[10px] font-semibold text-rose-300">
                                  Clave PDF errónea
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* AUDIT CALLOUTS */}
                      {(item.question.actualizadaBOE || item.respuestaCorregida) && (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-400/35 px-3 py-2 space-y-1 text-xs text-amber-100">
                          {item.question.actualizadaBOE && (
                            <div>
                              <span className="font-bold text-amber-300">Cambio BOE 2026: </span>
                              {item.question.notaActualizacion ||
                                'Adaptada a normativa vigente 2026.'}
                            </div>
                          )}
                          {item.respuestaCorregida && (
                            <div>
                              <span className="font-bold text-amber-300">
                                Corrección de clave (
                                {item.originalPdfCorrectIndex !== null
                                  ? `${OPTION_LETTERS[item.originalPdfCorrectIndex].toUpperCase()} → `
                                  : ''}
                                {OPTION_LETTERS[finalCorrectIdx].toUpperCase()}):{' '}
                              </span>
                              {item.motivoCambioRespuesta}
                            </div>
                          )}
                        </div>
                      )}

                      {(item.anulable || item.duplicateMatchId) && (
                        <div className="rounded-lg bg-rose-500/10 border border-rose-400/35 px-3 py-2 space-y-1 text-xs text-rose-100">
                          {item.anulable && (
                            <div>
                              <span className="font-bold text-rose-300">Motivo anulable: </span>
                              {item.motivoAnulable}
                            </div>
                          )}
                          {item.duplicateMatchId && (
                            <div>
                              <span className="font-bold text-rose-300">Duplicada: </span>
                              Ya existe una pregunta con el mismo enunciado normalizado en el banco actual o en este lote.
                            </div>
                          )}
                        </div>
                      )}

                      {item.question.retroalimentacion && (
                        <div className="rounded-lg bg-[#090e17] border border-[#1e2a3f] px-3 py-2 text-xs text-slate-300 leading-relaxed">
                          <span className="font-semibold text-sky-400">Base legal vigente: </span>
                          {item.question.retroalimentacion}
                        </div>
                      )}

                      {item.preCleanApplied.length > 0 && (
                        <div className="text-[10px] text-slate-500">
                          Limpieza previa aplicada: {item.preCleanApplied.join(' · ')}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })
          )}
        </div>

        {/* COMPACT ALWAYS-VISIBLE FOOTER */}
        <div
          data-testid="staging-modal-footer"
          className="px-3 sm:px-5 py-2 sm:py-2.5 border-t border-[#223047] bg-[#0e1625] shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <div className="text-[11px] sm:text-xs text-slate-300 leading-tight">
            <strong className="text-white font-mono-num">{counts.selected}</strong>/{counts.total}{' '}
            seleccionadas
            {counts.rojas > 0 && (
              <span className="text-slate-400">
                {' '}
                · {counts.rojas} en rojo desmarcadas
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 sm:ml-auto">
            {onDiscardDraft && (
              <button
                type="button"
                disabled={committing || discardingDraft}
                onClick={() => void onDiscardDraft()}
                data-testid="staging-discard-draft-btn"
                className="min-h-[36px] px-2.5 sm:px-3.5 rounded-lg bg-rose-500/10 border border-rose-400/45 hover:bg-rose-500/20 disabled:opacity-45 text-[11px] sm:text-xs font-bold text-rose-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {discardingDraft ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Descartando...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" /> Descartar borrador
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={committing || discardingDraft}
              onClick={onCancel}
              className="min-h-[36px] px-3 sm:px-3.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-slate-500 text-[11px] sm:text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={committing || discardingDraft || counts.selected === 0}
              onClick={() => void handleConfirm()}
              data-testid="staging-confirm-import-btn"
              className="min-h-[36px] px-3 sm:px-4 flex-1 sm:flex-none justify-center rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-bold text-[11px] sm:text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {committing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Guardando...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Confirmar e importar seleccionadas ({counts.selected})
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
