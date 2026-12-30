import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Flag,
  FolderInput,
  Loader2,
  Lock,
  Pencil,
  RotateCcw,
  Send,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  BLOQUE_INFO,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import type {
  ActiveStudyQuiz,
  StudyBlockId,
  StudyQuestion,
  StudyQuestionBlock,
} from '../types/study';
import { stripInlineFormatTags } from '../utils/questionInlineFormat';
import {
  doesQuestionMatchQuizScope,
  formatQuestionDestinationLabel,
} from '../utils/quizQuestionReassign';
import { getTemaInfo } from '../utils/studyEngine';
import {
  getBoeBlockForQuestion,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  resolveQuestionTopicNumber,
} from '../utils/studyQuestionV2';
import { FormattedQuestionText } from './FormattedQuestionText';
import { AiQuestionExplanationCard } from './AiQuestionExplanationCard';
import {
  getExplanationKeyForStudyQuestion,
  loadCachedAiExplanation,
  optionIndexToLetter,
  sanitizeCachedExplanation,
  saveCachedAiExplanation,
  type CachedQuestionExplanation,
} from '../utils/studyAiExplanation';

interface StudyQuizViewProps {
  quiz: ActiveStudyQuiz;
  favMap: Record<string, boolean>;
  wrongMap: Record<string, boolean>;
  onSelectOption: (optionIdx: number) => void;
  onToggleDuda: () => void;
  onToggleFav: (questionId: string) => void;
  onJumpTo: (idx: number) => void;
  onFinishQuiz: () => void;
  onExitQuiz: () => void;
  onMarkDominated: (questionId: string) => void;
  onRetryFailed: () => void;
  onShareToRaul?: () => void;
  onReportInvalidQuestion: (question: StudyQuestion) => void | Promise<void>;
  onEditQuestion?: (question: StudyQuestion) => void;
  onReassignQuestionTopic?: (
    question: StudyQuestion,
    target: { bloque: StudyQuestionBlock; tema: number | null },
    options: { removeIfOutOfScope: boolean }
  ) => void | Promise<void>;
}

const TEMARIO_BY_BLOCK: Record<StudyBlockId, typeof TEMARIO> = {
  A: TEMARIO.filter((t) => t.bloque === 'A'),
  B: TEMARIO.filter((t) => t.bloque === 'B'),
  C: TEMARIO.filter((t) => t.bloque === 'C'),
};

interface InlineTopicReassignPanelProps {
  question: StudyQuestion;
  quiz: ActiveStudyQuiz;
  onCancel: () => void;
  onConfirm: (
    target: { bloque: StudyQuestionBlock; tema: number | null },
    removeIfOutOfScope: boolean
  ) => Promise<void> | void;
}

const InlineTopicReassignPanel: React.FC<InlineTopicReassignPanelProps> = ({
  question,
  quiz,
  onCancel,
  onConfirm,
}) => {
  const initialTopicNum =
    question.bloque === 'TEORIA'
      ? Math.max(0, resolveQuestionTopicNumber(question))
      : UNCLASSIFIED_TOPIC_NUMBER;
  const [targetBloque, setTargetBloque] = useState<StudyQuestionBlock>(question.bloque);
  const [targetTema, setTargetTema] = useState<number>(initialTopicNum);
  const [removeIfOutOfScope, setRemoveIfOutOfScope] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  const effectiveTema = targetBloque === 'TEORIA' ? targetTema : null;
  const isUnchanged =
    targetBloque === question.bloque &&
    (targetBloque !== 'TEORIA' || effectiveTema === initialTopicNum);
  const leavesCurrentScope =
    !quiz.finished &&
    !doesQuestionMatchQuizScope({ bloque: targetBloque, tema: effectiveTema }, quiz);

  const handleSave = async () => {
    if (isUnchanged || saving) return;
    setSaving(true);
    try {
      await onConfirm({ bloque: targetBloque, tema: effectiveTema }, removeIfOutOfScope);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="quiz-reassign-topic-panel"
      className="rounded-xl bg-sky-500/10 border border-sky-400/40 p-3.5 space-y-3 text-xs text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-sky-300 inline-flex items-center gap-1.5">
          <FolderInput className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Mover esta pregunta a su tema / bloque correcto</span>
        </div>
        <span className="text-[11px] text-slate-400">
          Actual: {formatQuestionDestinationLabel(question.bloque, question.bloque === 'TEORIA' ? initialTopicNum : null)}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-4 space-y-1">
          <label
            htmlFor={`reassign-bloque-${question.id}`}
            className="block text-[11px] font-semibold text-slate-300"
          >
            Bloque destino
          </label>
          <select
            id={`reassign-bloque-${question.id}`}
            data-testid="reassign-bloque-select"
            value={targetBloque}
            onChange={(e) => setTargetBloque(e.target.value as StudyQuestionBlock)}
            className="w-full min-h-[38px] rounded-lg bg-[#090e17] border border-[#223047] px-2.5 text-xs font-semibold text-white outline-none focus:border-sky-400"
          >
            <option value="TEORIA">Teoría (45 Temas)</option>
            <option value="INGLES">Inglés</option>
            <option value="PSICOTECNICOS">Psicotécnicos</option>
          </select>
        </div>

        {targetBloque === 'TEORIA' && (
          <div className="sm:col-span-8 space-y-1">
            <label
              htmlFor={`reassign-tema-${question.id}`}
              className="block text-[11px] font-semibold text-slate-300"
            >
              Tema destino (Temario CNP 1–45)
            </label>
            <select
              id={`reassign-tema-${question.id}`}
              data-testid="reassign-tema-select"
              value={targetTema}
              onChange={(e) => setTargetTema(Number(e.target.value))}
              className="w-full min-h-[38px] rounded-lg bg-[#090e17] border border-[#223047] px-2.5 text-xs font-semibold text-white outline-none focus:border-sky-400"
            >
              <option value={UNCLASSIFIED_TOPIC_NUMBER}>
                0 · {UNCLASSIFIED_TOPIC_NAME}
              </option>
              {(['A', 'B', 'C'] as StudyBlockId[]).map((blk) => (
                <optgroup
                  key={blk}
                  label={`Bloque ${blk} · ${BLOQUE_INFO[blk].name}`}
                >
                  {TEMARIO_BY_BLOCK[blk].map((t) => (
                    <option key={t.num} value={t.num}>
                      T{t.num} · {t.titulo}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}
      </div>

      {leavesCurrentScope && (
        <label className="flex items-start gap-2 text-[11px] text-slate-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={removeIfOutOfScope}
            onChange={(e) => setRemoveIfOutOfScope(e.target.checked)}
            className="mt-0.5 accent-sky-400 w-3.5 h-3.5 cursor-pointer"
          />
          <span>
            Retirar de este test al moverla (ya no pertenece al tema o bloque que estás practicando).
          </span>
        </label>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
          <Lock className="w-3 h-3 text-emerald-400 shrink-0" aria-hidden="true" />
          Se fijará manualmente y futuras auditorías respetarán este tema.
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="confirm-reassign-topic-btn"
            disabled={isUnchanged || saving}
            onClick={() => void handleSave()}
            className="px-3.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Moviendo...
              </>
            ) : (
              <>
                <FolderInput className="w-3.5 h-3.5" /> Fijar y mover
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

function formatTimer(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const StudyQuizView: React.FC<StudyQuizViewProps> = ({
  quiz,
  favMap,
  wrongMap,
  onSelectOption,
  onToggleDuda,
  onToggleFav,
  onJumpTo,
  onFinishQuiz,
  onExitQuiz,
  onMarkDominated,
  onRetryFailed,
  onShareToRaul,
  onReportInvalidQuestion,
  onEditQuestion,
  onReassignQuestionTopic,
}) => {
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [confirmInvalidId, setConfirmInvalidId] = useState<string | null>(null);
  const [reassignQuestionId, setReassignQuestionId] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'wrong' | 'blank' | 'duda'>('all');
  const [aiExplanations, setAiExplanations] = useState<
    Record<string, CachedQuestionExplanation>
  >({});
  const [aiExplainLoadingId, setAiExplainLoadingId] = useState<string | null>(null);
  const [aiExplainErrorMap, setAiExplainErrorMap] = useState<Record<string, string>>({});

  const handleRequestAiExplanation = async (
    question: StudyQuestion,
    userAnswerIdx: number | null
  ) => {
    if (aiExplainLoadingId === question.id) return;

    const cacheKey = getExplanationKeyForStudyQuestion(question);
    const cached = loadCachedAiExplanation(cacheKey);
    if (cached) {
      setAiExplanations((prev) => ({ ...prev, [question.id]: cached }));
      setAiExplainErrorMap((prev) => {
        if (!prev[question.id]) return prev;
        const next = { ...prev };
        delete next[question.id];
        return next;
      });
      return;
    }

    setAiExplainLoadingId(question.id);
    setAiExplainErrorMap((prev) => {
      const next = { ...prev };
      delete next[question.id];
      return next;
    });

    try {
      const correctIdx = getCorrectOptionIndex(question.opciones);
      const userAnswerLetter = optionIndexToLetter(userAnswerIdx);
      const resp = await fetch('/api/study/explain-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionId: question.id,
          bloque: question.bloque,
          tema: question.tema,
          enunciado: question.enunciado,
          opciones: question.opciones.map((o) => o.texto),
          correcta: correctIdx,
          userAnswer: userAnswerLetter,
          ref: question.retroalimentacion.slice(0, 220),
        }),
      });
      const rawText = await resp.text();
      let json: { ok?: boolean; data?: unknown; error?: string } = {};
      try {
        json = JSON.parse(rawText) as { ok?: boolean; data?: unknown; error?: string };
      } catch {
        if (resp.status === 504 || resp.status === 408) {
          throw new Error('El servicio IA tardó demasiado en responder (504). Pulsa «Reintentar».');
        }
        throw new Error(
          `El servicio IA devolvió una respuesta inesperada (HTTP ${resp.status}). Pulsa «Reintentar».`
        );
      }

      const clean = sanitizeCachedExplanation(json.data, cacheKey);
      if (!resp.ok || !json.ok || !clean) {
        throw new Error(json.error || 'No se pudo generar la explicación con IA.');
      }

      const finalEntry: CachedQuestionExplanation = {
        ...clean,
        questionKey: cacheKey,
      };
      saveCachedAiExplanation(finalEntry);
      setAiExplanations((prev) => ({ ...prev, [question.id]: finalEntry }));
    } catch (err) {
      setAiExplainErrorMap((prev) => ({
        ...prev,
        [question.id]:
          err instanceof Error
            ? err.message
            : 'No se pudo conectar con Gemini IA. Reinténtalo ahora.',
      }));
    } finally {
      setAiExplainLoadingId(null);
    }
  };

  // RESULTS SCREEN
  if (quiz.finished && quiz.result) {
    const r = quiz.result;
    const isStrongScore = r.score >= 5;
    const dudaDelta = Number((r.score - r.scoreNoDudas).toFixed(2));

    const filteredItems = quiz.questions
      .map((q, i) => ({
        q,
        i,
        ans: quiz.answers[i],
        duda: quiz.dudas[i],
      }))
      .filter((item) => {
        if (reviewFilter === 'wrong')
          return item.ans !== null && item.ans !== getCorrectOptionIndex(item.q.opciones);
        if (reviewFilter === 'blank') return item.ans === null;
        if (reviewFilter === 'duda') return item.duda;
        return true;
      });

    return (
      <div className="space-y-5">
        {/* Top Score Summary */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-400">
                {r.label} · {r.mode === 'simulacro' ? 'Simulacro DGP' : 'Modo Estudio'} · Tiempo {formatTimer(r.timeSpent)}
              </p>
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`font-mono-num text-4xl sm:text-5xl font-bold ${
                    isStrongScore ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {r.score.toFixed(2)}
                </span>
                <span className="text-sm font-semibold text-slate-400">/ 10</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onShareToRaul && (
                <button
                  type="button"
                  data-testid="results-share-quiz-raul-btn"
                  onClick={onShareToRaul}
                  className="min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> Enviar test a Raúl
                </button>
              )}
              {r.wrong > 0 && (
                <button
                  type="button"
                  onClick={onRetryFailed}
                  className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Repasar {r.wrong} fallos
                </button>
              )}
              <button
                type="button"
                onClick={onExitQuiz}
                className="min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Volver a Estudio
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 text-center">
              <div className="text-[11px] text-slate-400 font-semibold">Aciertos</div>
              <div className="font-mono-num text-xl font-bold text-emerald-400 mt-0.5">{r.correct}</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 text-center">
              <div className="text-[11px] text-slate-400 font-semibold">Fallos (−0,5)</div>
              <div className="font-mono-num text-xl font-bold text-rose-400 mt-0.5">{r.wrong}</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 text-center">
              <div className="text-[11px] text-slate-400 font-semibold">En blanco</div>
              <div className="font-mono-num text-xl font-bold text-slate-300 mt-0.5">{r.blank}</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 text-center">
              <div className="text-[11px] text-slate-400 font-semibold">Precisión</div>
              <div className="font-mono-num text-xl font-bold text-sky-400 mt-0.5">
                {r.correct + r.wrong > 0 ? Math.round((r.correct / (r.correct + r.wrong)) * 100) : 0}%
              </div>
            </div>
          </div>

          {/* Clic Crítico Analysis */}
          {r.dudaCount > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-xs font-bold text-amber-300 inline-flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5" /> Análisis Clic Crítico ({r.dudaCount} dudosas respondidas)
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  Acertaste <strong>{r.dudaRight}</strong> y fallaste <strong>{r.dudaWrong}</strong> dudosas. Si las hubieras dejado en blanco tu nota sería{' '}
                  <strong className="font-mono-num text-white">{r.scoreNoDudas.toFixed(2)}</strong> (
                  <span className={dudaDelta >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {dudaDelta >= 0 ? `+${dudaDelta.toFixed(2)}` : dudaDelta.toFixed(2)} pts por arriesgar
                  </span>
                  ).
                </p>
              </div>
            </div>
          )}

          {/* Block breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['A', 'B', 'C'] as StudyBlockId[]).map((b) => {
              const st = r.blockStats[b];
              if (!st || st.t === 0) return null;
              const pct = Math.round((st.c / st.t) * 100);
              return (
                <div key={b} className="rounded-xl bg-[#090e17] border border-[#223047] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">Bloque {b} · {BLOQUE_INFO[b].short}</span>
                    <span className="font-mono-num text-sky-400 font-bold">{pct}%</span>
                  </div>
                  <div className="text-[11px] font-mono-num text-slate-400">
                    {st.c} ok · {st.w} fallos · {st.b} blanco ({st.t} preg.)
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Detailed Question Review */}
        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-bold text-white">
              Revisión de respuestas ({filteredItems.length})
            </h2>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]">
              {(
                [
                  { id: 'all', label: `Todas (${quiz.questions.length})` },
                  { id: 'wrong', label: `Fallos (${r.wrong})` },
                  { id: 'blank', label: `Blanco (${r.blank})` },
                  { id: 'duda', label: `Dudosas (${quiz.dudas.filter(Boolean).length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setReviewFilter(f.id)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    reviewFilter === f.id
                      ? 'bg-[#1a273d] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {filteredItems.map(({ q, i, ans, duda }) => {
              const corrIdx = getCorrectOptionIndex(q.opciones);
              const boeBlock = getBoeBlockForQuestion(q);
              const resolvedNum = resolveQuestionTopicNumber(q);
              const isCorrect = ans === corrIdx;
              const isBlank = ans === null;
              const isStillWrong = Boolean(wrongMap[q.id]);
              return (
                <article
                  key={`${q.id}_${i}`}
                  className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num font-bold text-slate-300">#{i + 1}</span>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold inline-flex items-center gap-1 ${
                          q.bloque === 'TEORIA' && resolvedNum === 0
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-[#172234] text-sky-300'
                        }`}
                      >
                        {q.bloque === 'TEORIA'
                          ? resolvedNum >= 1
                            ? `Tema ${resolvedNum} · Bloque ${boeBlock ?? 'A'}`
                            : 'Sin clasificar (0)'
                          : q.bloque}
                        {q.topicLocked && (
                          <span
                            data-testid="topic-locked-badge"
                            title="Tema fijado manualmente"
                            className="inline-flex items-center text-emerald-300"
                          >
                            <Lock className="w-3 h-3" aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      {onReassignQuestionTopic && (
                        <button
                          type="button"
                          data-testid="review-reassign-topic-btn"
                          onClick={() => {
                            setConfirmInvalidId(null);
                            setReassignQuestionId(reassignQuestionId === q.id ? null : q.id);
                          }}
                          aria-label={`Cambiar tema de la pregunta ${i + 1}`}
                          title="Cambiar tema y fijarlo manualmente"
                          className={`min-h-[26px] px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            reassignQuestionId === q.id
                              ? 'border-sky-300 bg-sky-400 text-slate-950'
                              : 'border-sky-400/40 bg-sky-400/10 hover:bg-sky-400/20 text-sky-300'
                          }`}
                        >
                          <FolderInput className="w-3 h-3" aria-hidden="true" /> Cambiar tema
                        </button>
                      )}
                      <span
                        className={`font-bold ${
                          isCorrect
                            ? 'text-emerald-400'
                            : isBlank
                            ? 'text-slate-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {isCorrect ? 'Acierto' : isBlank ? 'En blanco' : 'Fallo'}
                      </span>
                      {duda && <span className="text-amber-300 font-semibold">· Dudosa</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!isCorrect && isStillWrong && (
                        <button
                          type="button"
                          onClick={() => onMarkDominated(q.id)}
                          className="min-h-[30px] px-2.5 rounded-lg bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Dominada
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleFav(q.id)}
                        aria-label={`Marcar pregunta ${i + 1} como favorita`}
                        className={`p-1.5 rounded-lg border cursor-pointer ${
                          favMap[q.id]
                            ? 'border-amber-400/50 text-amber-300 bg-amber-400/10'
                            : 'border-[#223047] text-slate-500 hover:text-amber-300'
                        }`}
                      >
                        <Star className="w-3.5 h-3.5" />
                      </button>
                      {onEditQuestion && (
                        <button
                          type="button"
                          data-testid="review-edit-question-btn"
                          onClick={() => onEditQuestion(q)}
                          aria-label={`Editar pregunta ${i + 1}`}
                          title="Editar esta pregunta directamente"
                          className="min-h-[30px] px-2.5 rounded-lg border border-sky-400/40 bg-sky-400/10 hover:bg-sky-400/20 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" /> Editar
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="review-exclude-defective-btn"
                        onClick={() => {
                          setReassignQuestionId(null);
                          setConfirmInvalidId(confirmInvalidId === q.id ? null : q.id);
                        }}
                        aria-label={`Descartar pregunta ${i + 1} como defectuosa`}
                        title="Descartar pregunta defectuosa (no volverá a salir en tests ni PDFs)"
                        className="min-h-[30px] px-2 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Ban className="w-3 h-3" /> Descartar defectuosa
                      </button>
                    </div>
                  </div>

                  {reassignQuestionId === q.id && onReassignQuestionTopic && (
                    <InlineTopicReassignPanel
                      key={`${q.id}_${q.bloque}_${q.tema ?? 'null'}`}
                      question={q}
                      quiz={quiz}
                      onCancel={() => setReassignQuestionId(null)}
                      onConfirm={async (target, removeIfOutOfScope) => {
                        await onReassignQuestionTopic(q, target, { removeIfOutOfScope });
                        setReassignQuestionId(null);
                      }}
                    />
                  )}

                  {confirmInvalidId === q.id && (
                    <div className="rounded-lg bg-amber-500/12 border border-amber-500/45 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
                      <span>
                        ¿Marcar esta pregunta como <strong>defectuosa</strong>? No volverá a salir en tests ni PDFs y podrás restaurarla en Banco → Descartadas.
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmInvalidId(null)}
                          className="px-2.5 py-1 rounded-md bg-[#111927] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          data-testid="review-confirm-exclude-btn"
                          onClick={() => {
                            setConfirmInvalidId(null);
                            void onReportInvalidQuestion(q);
                          }}
                          className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Ban className="w-3 h-3" /> Sí, descartar
                        </button>
                      </div>
                    </div>
                  )}

                  <p className="text-sm font-semibold text-white leading-relaxed">
                    <FormattedQuestionText text={q.enunciado} />
                  </p>

                  <div className="space-y-1.5">
                    {q.opciones.map((opt, optIdx) => {
                      const isRightOpt = opt.esCorrecta;
                      const isChosenWrong = ans === optIdx && !isRightOpt;
                      return (
                        <div
                          key={optIdx}
                          className={`rounded-lg px-3 py-2 text-xs border ${
                            isRightOpt
                              ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-100 font-semibold'
                              : isChosenWrong
                              ? 'bg-rose-500/15 border-rose-400/50 text-rose-200'
                              : 'bg-[#111927] border-[#223047] text-slate-400'
                          }`}
                        >
                          <strong className="mr-2">{['A', 'B', 'C'][optIdx]})</strong>
                          <FormattedQuestionText text={opt.texto} />
                        </div>
                      );
                    })}
                  </div>

                  {(q.retroalimentacion || q.notaActualizacion) && (
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-3 text-xs text-slate-300 leading-relaxed space-y-1">
                      {q.retroalimentacion && <p>{q.retroalimentacion}</p>}
                      {q.notaActualizacion && (
                        <p className="text-[11px] text-amber-300">
                          Nota BOE: {q.notaActualizacion}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Explicación IA detallada (4 bloques + caché local) */}
                  <AiQuestionExplanationCard
                    questionId={q.id}
                    userAnswer={optionIndexToLetter(ans)}
                    explanation={aiExplanations[q.id] ?? null}
                    loading={aiExplainLoadingId === q.id}
                    error={aiExplainErrorMap[q.id] ?? null}
                    onRequest={() => void handleRequestAiExplanation(q, ans)}
                  />
                </article>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // ACTIVE QUIZ SCREEN
  const q = quiz.questions[quiz.idx];
  const activeTopicNum = resolveQuestionTopicNumber(q);
  const temaInfo = q.bloque === 'TEORIA' && activeTopicNum >= 1 ? getTemaInfo(activeTopicNum) : null;
  const boeBlock = getBoeBlockForQuestion(q);
  const activeCorrectIdx = getCorrectOptionIndex(q.opciones);
  const activeCorrectLetter = getCorrectOptionLetter(q.opciones);
  const chosen = quiz.answers[quiz.idx];
  const isDuda = quiz.dudas[quiz.idx];
  const isFav = Boolean(favMap[q.id]);
  const answeredCount = quiz.answers.filter((a) => a !== null).length;
  const showStudyFeedback = quiz.mode === 'estudio' && chosen !== null;

  return (
    <div className="space-y-4">
      {/* Top Quiz Bar */}
      <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setConfirmExit(true)}
            className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> Salir
          </button>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">{quiz.label}</div>
            <div className="text-[11px] font-mono-num text-slate-400">
              Pregunta {quiz.idx + 1}/{quiz.questions.length} · Respondidas {answeredCount}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {quiz.timeLimitSec > 0 && (
            <div
              className={`min-h-[38px] px-3 rounded-xl border font-mono-num text-xs font-bold inline-flex items-center gap-1.5 ${
                quiz.timeLeftSec <= 60
                  ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                  : 'bg-[#090e17] border-[#223047] text-sky-300'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {formatTimer(quiz.timeLeftSec)}
            </div>
          )}
          <button
            type="button"
            onClick={() => setConfirmFinish(true)}
            className="min-h-[38px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" /> Corregir test
          </button>
        </div>
      </div>

      {/* Inline confirm bars (no window.confirm) */}
      {confirmExit && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
          <span>¿Abandonar este test sin guardar el resultado?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmExit(false)}
              className="px-3 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
            >
              Seguir
            </button>
            <button
              type="button"
              onClick={onExitQuiz}
              className="px-3 py-1.5 rounded-lg bg-rose-500 text-white font-bold cursor-pointer"
            >
              Sí, salir
            </button>
          </div>
        </div>
      )}

      {confirmFinish && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/40 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
          <span>
            Respondidas <strong>{answeredCount}/{quiz.questions.length}</strong> ({quiz.questions.length - answeredCount} en blanco). ¿Corregir ahora con fórmula oficial DGP?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmFinish(false)}
              className="px-3 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
            >
              Revisar
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmFinish(false);
                onFinishQuiz();
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-400 text-slate-950 font-bold cursor-pointer"
            >
              Corregir ahora
            </button>
          </div>
        </div>
      )}

      {/* Main Quiz Card + Navigator Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`text-xs font-semibold inline-flex items-center gap-1.5 ${
                  q.bloque === 'TEORIA' && activeTopicNum === 0
                    ? 'text-amber-300'
                    : 'text-sky-400'
                }`}
              >
                {q.bloque === 'TEORIA'
                  ? activeTopicNum >= 1 && temaInfo
                    ? `Tema ${activeTopicNum} · Bloque ${boeBlock ?? 'A'} — ${temaInfo.titulo}`
                    : 'Sin clasificar (0) · Revisar'
                  : q.bloque}
                {q.topicLocked && (
                  <span
                    data-testid="topic-locked-badge"
                    title="Tema fijado manualmente"
                    className="inline-flex items-center text-emerald-400"
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                )}
              </span>
              {onReassignQuestionTopic && (
                <button
                  type="button"
                  data-testid="quiz-reassign-topic-btn"
                  onClick={() => {
                    setConfirmInvalidId(null);
                    setReassignQuestionId(reassignQuestionId === q.id ? null : q.id);
                  }}
                  aria-label="Cambiar tema de esta pregunta"
                  title="Cambiar tema y fijarlo manualmente"
                  className={`min-h-[28px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    reassignQuestionId === q.id
                      ? 'bg-sky-400 border-sky-300 text-slate-950'
                      : 'bg-sky-500/10 border-sky-400/40 text-sky-300 hover:bg-sky-500/20'
                  }`}
                >
                  <FolderInput className="w-3 h-3" aria-hidden="true" />
                  <span>Cambiar tema</span>
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleDuda}
                className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  isDuda
                    ? 'bg-amber-400/15 border-amber-400 text-amber-300'
                    : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
                }`}
              >
                <Flag className="w-3.5 h-3.5" /> {isDuda ? 'Dudosa marcada' : 'Marcar dudosa'}
              </button>
              <button
                type="button"
                onClick={() => onToggleFav(q.id)}
                aria-label="Marcar pregunta como favorita"
                className={`min-h-[34px] px-2.5 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                  isFav
                    ? 'bg-amber-400/15 border-amber-400 text-amber-300'
                    : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-amber-300'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
              </button>
              {onEditQuestion && (
                <button
                  type="button"
                  data-testid="quiz-edit-question-btn"
                  onClick={() => onEditQuestion(q)}
                  aria-label="Editar esta pregunta"
                  title="Editar enunciado, opciones, respuesta correcta o tema"
                  className="min-h-[34px] px-2.5 rounded-lg border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Editar</span>
                </button>
              )}
              <button
                type="button"
                data-testid="quiz-exclude-defective-btn"
                onClick={() => {
                  setReassignQuestionId(null);
                  setConfirmInvalidId(confirmInvalidId === q.id ? null : q.id);
                }}
                aria-label="Descartar pregunta defectuosa"
                title="Descartar pregunta defectuosa (no volverá a salir en tests ni PDFs)"
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  confirmInvalidId === q.id
                    ? 'bg-amber-400 border-amber-300 text-slate-950'
                    : 'bg-amber-500/10 border-amber-500/40 text-amber-200 hover:bg-amber-500/20'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Descartar defectuosa</span>
              </button>
            </div>
          </div>

          {reassignQuestionId === q.id && onReassignQuestionTopic && (
            <InlineTopicReassignPanel
              key={`${q.id}_${q.bloque}_${q.tema ?? 'null'}`}
              question={q}
              quiz={quiz}
              onCancel={() => setReassignQuestionId(null)}
              onConfirm={async (target, removeIfOutOfScope) => {
                await onReassignQuestionTopic(q, target, { removeIfOutOfScope });
                setReassignQuestionId(null);
              }}
            />
          )}

          {confirmInvalidId === q.id && (
            <div
              role="alert"
              className="rounded-xl bg-amber-500/12 border border-amber-500/45 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"
            >
              <span>
                ¿Marcar esta pregunta como <strong>defectuosa</strong>? No volverá a salir en tests ni PDFs (puedes restaurarla en Banco → Descartadas).
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmInvalidId(null)}
                  className="px-3 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  data-testid="quiz-confirm-exclude-btn"
                  onClick={() => {
                    setConfirmInvalidId(null);
                    void onReportInvalidQuestion(q);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" /> Sí, descartar
                </button>
              </div>
            </div>
          )}

          <h2 className="text-base sm:text-lg font-bold text-white leading-relaxed">
            <FormattedQuestionText text={q.enunciado} />
          </h2>

          <div className="space-y-2.5">
            {q.opciones.map((opt, optIdx) => {
              const isSelected = chosen === optIdx;
              let cardClass = 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-slate-500';
              let badgeClass = 'bg-[#111927] border-[#223047] text-slate-300';

              if (showStudyFeedback) {
                if (opt.esCorrecta) {
                  cardClass = 'bg-emerald-500/15 border-emerald-400 text-white';
                  badgeClass = 'bg-emerald-400 border-emerald-400 text-slate-950';
                } else if (isSelected) {
                  cardClass = 'bg-rose-500/15 border-rose-400 text-rose-100';
                  badgeClass = 'bg-rose-500 border-rose-500 text-white';
                }
              } else if (isSelected) {
                cardClass = 'bg-sky-400/15 border-sky-400 text-white';
                badgeClass = 'bg-sky-400 border-sky-400 text-slate-950';
              }

              return (
                <button
                  key={optIdx}
                  type="button"
                  disabled={showStudyFeedback}
                  aria-label={`Opción ${['A', 'B', 'C'][optIdx]}: ${stripInlineFormatTags(opt.texto)}`}
                  onClick={() => onSelectOption(optIdx)}
                  className={`w-full rounded-xl border p-3.5 flex items-start gap-3 text-left transition-colors cursor-pointer disabled:cursor-default ${cardClass}`}
                >
                  <span
                    className={`w-7 h-7 rounded-lg border font-bold text-xs flex items-center justify-center shrink-0 ${badgeClass}`}
                  >
                    {['A', 'B', 'C'][optIdx]}
                  </span>
                  <span className="text-sm leading-snug pt-0.5">
                    <FormattedQuestionText text={opt.texto} />
                  </span>
                </button>
              );
            })}
          </div>

          {quiz.mode === 'simulacro' && chosen !== null && (
            <p className="text-[11px] text-slate-400">
              Consejo DGP: vuelve a tocar la opción marcada si prefieres dejarla en blanco para evitar penalización (−0,5).
            </p>
          )}

          {showStudyFeedback && (
            <div
              className={`rounded-xl border p-4 text-xs leading-relaxed space-y-2.5 ${
                chosen === activeCorrectIdx
                  ? 'bg-emerald-500/10 border-emerald-400/40 text-emerald-100'
                  : 'bg-rose-500/10 border-rose-400/40 text-rose-100'
              }`}
            >
              <div>
                <div className="font-bold mb-1">
                  {chosen === activeCorrectIdx
                    ? 'Respuesta correcta'
                    : `Incorrecta · La correcta es ${activeCorrectLetter}`}
                </div>
                <p className="text-slate-200">
                  {q.retroalimentacion || 'Sin explicación adicional.'}
                </p>
                {q.notaActualizacion && (
                  <p className="text-[11px] text-amber-300 mt-1">
                    Nota BOE: {q.notaActualizacion}
                  </p>
                )}
              </div>

              <AiQuestionExplanationCard
                questionId={q.id}
                userAnswer={optionIndexToLetter(chosen)}
                explanation={aiExplanations[q.id] ?? null}
                loading={aiExplainLoadingId === q.id}
                error={aiExplainErrorMap[q.id] ?? null}
                onRequest={() => void handleRequestAiExplanation(q, chosen)}
                compact
              />
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[#223047]">
            <button
              type="button"
              disabled={quiz.idx === 0}
              onClick={() => onJumpTo(quiz.idx - 1)}
              className="min-h-[42px] px-4 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Anterior
            </button>

            {quiz.idx < quiz.questions.length - 1 ? (
              <button
                type="button"
                onClick={() => onJumpTo(quiz.idx + 1)}
                className="min-h-[42px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                Siguiente <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmFinish(true)}
                className="min-h-[42px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                Finalizar y corregir <Check className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>

        {/* Navigator Grid */}
        <aside className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-white">Mapa del examen</span>
            <span className="font-mono-num text-slate-400">
              {answeredCount}/{quiz.questions.length}
            </span>
          </div>
          <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-5 gap-1.5 max-h-72 overflow-y-auto pr-1">
            {quiz.questions.map((item, i) => {
              const a = quiz.answers[i];
              const isCurrent = i === quiz.idx;
              const flagged = quiz.dudas[i];
              let cls = 'bg-[#090e17] border-[#223047] text-slate-400';
              if (a !== null) {
                if (quiz.mode === 'estudio') {
                  cls =
                    a === getCorrectOptionIndex(item.opciones)
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                      : 'bg-rose-500/20 border-rose-400 text-rose-300';
                } else {
                  cls = 'bg-sky-400/20 border-sky-400 text-sky-200';
                }
              }
              return (
                <button
                  key={`${item.id}_${i}`}
                  type="button"
                  onClick={() => onJumpTo(i)}
                  aria-label={`Ir a la pregunta ${i + 1}`}
                  className={`relative h-9 rounded-lg border font-mono-num text-xs font-bold cursor-pointer ${cls} ${
                    isCurrent ? 'ring-2 ring-amber-400 text-white' : ''
                  }`}
                >
                  {i + 1}
                  {flagged && (
                    <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400" />
                  )}
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
};
