import React, { useEffect, useState } from 'react';
import { Loader2, Pencil, Save, X } from 'lucide-react';
import {
  getCanonicalTopicName,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study';
import {
  getCorrectOptionIndex,
  hasDependentOptionPhrase,
  resolveQuestionTopicNumber,
} from '../utils/studyQuestionV2';

interface StudyQuestionEditModalProps {
  question: StudyQuestion;
  onSave: (
    updated: StudyQuestion
  ) => Promise<{ ok: boolean; syncedToCloud?: boolean; errorMessage?: string }>;
  onClose: () => void;
}

export const StudyQuestionEditModal: React.FC<StudyQuestionEditModalProps> = ({
  question,
  onSave,
  onClose,
}) => {
  const initialTopicNum =
    question.bloque === 'TEORIA'
      ? Math.max(0, resolveQuestionTopicNumber(question))
      : UNCLASSIFIED_TOPIC_NUMBER;
  const [bloque, setBloque] = useState<StudyQuestionBlock>(question.bloque);
  const [tema, setTema] = useState<number>(initialTopicNum);
  const [enunciado, setEnunciado] = useState<string>(question.enunciado);
  const [optA, setOptA] = useState<string>(question.opciones[0]?.texto ?? '');
  const [optB, setOptB] = useState<string>(question.opciones[1]?.texto ?? '');
  const [optC, setOptC] = useState<string>(question.opciones[2]?.texto ?? '');
  const [correcta, setCorrecta] = useState<0 | 1 | 2>(getCorrectOptionIndex(question.opciones));
  const [retroalimentacion, setRetroalimentacion] = useState<string>(
    question.retroalimentacion ?? ''
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanEnun = enunciado.trim();
    const cleanA = optA.trim();
    const cleanB = optB.trim();
    const cleanC = optC.trim();
    const cleanRetro = retroalimentacion.trim();

    if (cleanEnun.length < 5) {
      setErrorMsg('El enunciado debe tener al menos 5 caracteres.');
      return;
    }
    if (!cleanA || !cleanB || !cleanC) {
      setErrorMsg('Las tres opciones (A, B y C) deben tener texto.');
      return;
    }

    const hasDependent =
      hasDependentOptionPhrase(cleanA) ||
      hasDependentOptionPhrase(cleanB) ||
      hasDependentOptionPhrase(cleanC);

    const nextTema = bloque === 'TEORIA' ? Math.max(0, Math.min(45, Math.round(tema))) : null;
    const nextTopicNumber = bloque === 'TEORIA' ? (nextTema ?? 0) : 0;
    const nextTopicName =
      bloque === 'INGLES'
        ? 'Inglés'
        : bloque === 'PSICOTECNICOS'
          ? 'Psicotécnicos'
          : getCanonicalTopicName(nextTopicNumber);
    const topicChanged =
      bloque !== question.bloque ||
      (bloque === 'TEORIA' && nextTopicNumber !== initialTopicNum);

    const updated: StudyQuestion = {
      ...question,
      bloque,
      tema: nextTema,
      topicNumber: nextTopicNumber,
      topicName: nextTopicName,
      topicLocked: topicChanged ? true : Boolean(question.topicLocked),
      topicVerifiedVersion: topicChanged
        ? CURRENT_TOPIC_AUDIT_VERSION
        : question.topicVerifiedVersion,
      enunciado: cleanEnun.slice(0, 1000),
      opciones: [
        { texto: cleanA.slice(0, 400), esCorrecta: correcta === 0 },
        { texto: cleanB.slice(0, 400), esCorrecta: correcta === 1 },
        { texto: cleanC.slice(0, 400), esCorrecta: correcta === 2 },
      ],
      permitirBarajado: !hasDependent,
      retroalimentacion: cleanRetro.slice(0, 1500),
    };

    setSaving(true);
    try {
      const res = await onSave(updated);
      if (!res.ok) {
        setErrorMsg(res.errorMessage || 'No se pudo guardar la pregunta.');
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error inesperado al guardar la pregunta.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-question-modal-title"
      className="fixed inset-0 z-[90] bg-slate-950/90 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#223047] bg-[#0b1220]">
          <div className="flex items-center gap-2 min-w-0">
            <Pencil className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id="edit-question-modal-title"
              className="font-display text-lg font-bold text-white truncate"
            >
              Editar pregunta
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Cerrar editor de pregunta"
            className="w-9 h-9 rounded-xl bg-[#111927] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 sm:p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {/* Bloque & Tema */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="edit-q-bloque"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Bloque
              </label>
              <select
                id="edit-q-bloque"
                value={bloque}
                onChange={(e) => setBloque(e.target.value as StudyQuestionBlock)}
                className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-sky-400"
              >
                <option value="TEORIA">Teoría (45 Temas)</option>
                <option value="INGLES">Inglés</option>
                <option value="PSICOTECNICOS">Psicotécnicos</option>
              </select>
            </div>

            {bloque === 'TEORIA' && (
              <div className="space-y-1">
                <label
                  htmlFor="edit-q-tema"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  Tema
                </label>
                <select
                  id="edit-q-tema"
                  value={tema}
                  onChange={(e) => setTema(Number(e.target.value))}
                  className="w-full min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-sky-400"
                >
                  <option value={UNCLASSIFIED_TOPIC_NUMBER}>
                    0 · {UNCLASSIFIED_TOPIC_NAME}
                  </option>
                  {TEMARIO.map((t) => (
                    <option key={t.num} value={t.num}>
                      T{t.num} · {t.titulo}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Enunciado */}
          <div className="space-y-1">
            <label
              htmlFor="edit-q-enunciado"
              className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
            >
              Enunciado
            </label>
            <textarea
              id="edit-q-enunciado"
              rows={3}
              value={enunciado}
              onChange={(e) => setEnunciado(e.target.value)}
              maxLength={1000}
              className="w-full rounded-xl bg-[#090e17] border border-[#223047] p-3 text-xs sm:text-sm text-white leading-relaxed outline-none focus:border-sky-400"
            />
          </div>

          {/* Opciones A, B, C + Correcta */}
          <div className="space-y-2.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Opciones (marca la respuesta correcta)
            </span>
            {(
              [
                { idx: 0 as const, letter: 'A', val: optA, setVal: setOptA },
                { idx: 1 as const, letter: 'B', val: optB, setVal: setOptB },
                { idx: 2 as const, letter: 'C', val: optC, setVal: setOptC },
              ]
            ).map((opt) => (
              <div key={opt.letter} className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 shrink-0 text-xs font-bold text-slate-200 cursor-pointer min-w-[54px]">
                  <input
                    type="radio"
                    name="edit-q-correcta"
                    checked={correcta === opt.idx}
                    onChange={() => setCorrecta(opt.idx)}
                    aria-label={`Marcar opción ${opt.letter} como correcta`}
                    className="accent-emerald-400 w-4 h-4 cursor-pointer"
                  />
                  <span className={correcta === opt.idx ? 'text-emerald-400' : 'text-slate-300'}>
                    {opt.letter})
                  </span>
                </label>
                <input
                  type="text"
                  value={opt.val}
                  onChange={(e) => opt.setVal(e.target.value)}
                  maxLength={400}
                  aria-label={`Texto opción ${opt.letter}`}
                  className={`flex-1 min-h-[40px] rounded-xl bg-[#090e17] border px-3 text-xs text-white outline-none focus:border-sky-400 ${
                    correcta === opt.idx ? 'border-emerald-400/60' : 'border-[#223047]'
                  }`}
                />
              </div>
            ))}
          </div>

          {/* Retroalimentación */}
          <div className="space-y-1">
            <label
              htmlFor="edit-q-retro"
              className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
            >
              Retroalimentación / referencia normativa
            </label>
            <textarea
              id="edit-q-retro"
              rows={3}
              value={retroalimentacion}
              onChange={(e) => setRetroalimentacion(e.target.value)}
              maxLength={1500}
              placeholder="Artículo, ley o explicación breve (opcional)..."
              className="w-full rounded-xl bg-[#090e17] border border-[#223047] p-3 text-xs text-slate-100 leading-relaxed outline-none focus:border-sky-400"
            />
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs font-semibold text-rose-300">
              {errorMsg}
            </p>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#223047]">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="save-edited-question-btn"
              className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Guardando...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" /> Guardar
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
