import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  HelpCircle,
  Lightbulb,
  Loader2,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  buildDiagnosisBlock,
  getDistractorLetters,
  type CachedQuestionExplanation,
  type OptionLetter,
} from '../utils/studyAiExplanation';

interface AiQuestionExplanationCardProps {
  questionId: string;
  userAnswer: OptionLetter | null;
  explanation: CachedQuestionExplanation | null;
  loading: boolean;
  error: string | null;
  onRequest: () => void;
  compact?: boolean;
}

export const AiQuestionExplanationCard: React.FC<AiQuestionExplanationCardProps> = ({
  questionId,
  userAnswer,
  explanation,
  loading,
  error,
  onRequest,
  compact = false,
}) => {
  if (!explanation) {
    return (
      <div className="space-y-2" data-testid={`ai-explain-box-${questionId}`}>
        <button
          type="button"
          disabled={loading}
          onClick={onRequest}
          data-testid={`ai-explain-btn-${questionId}`}
          className="min-h-[36px] px-3.5 rounded-lg bg-amber-400/15 border border-amber-400/45 text-amber-200 hover:bg-amber-400 hover:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-65 disabled:cursor-wait"
        >
          {loading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Analizando pregunta...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Explicación IA</span>
            </>
          )}
        </button>

        {error && (
          <div
            role="alert"
            data-testid={`ai-explain-error-${questionId}`}
            className="rounded-lg bg-rose-500/10 border border-rose-500/35 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              <span>{error}</span>
            </span>
            <button
              type="button"
              onClick={onRequest}
              data-testid={`ai-explain-retry-${questionId}`}
              className="min-h-[28px] px-2.5 rounded-md bg-rose-500/20 border border-rose-400/50 hover:bg-rose-400 hover:text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Reintentar
            </button>
          </div>
        )}
      </div>
    );
  }

  const diagnosis = buildDiagnosisBlock(explanation, userAnswer);
  const distractors = getDistractorLetters(explanation.correctOption);
  const hasStructuredDistractors = distractors.some(
    (letter) => explanation.whyOptionWrong[letter]?.trim().length > 0
  );

  const diagStyles =
    diagnosis.status === 'correct'
      ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-100'
      : diagnosis.status === 'wrong'
        ? 'bg-rose-500/12 border-rose-400/40 text-rose-100'
        : 'bg-amber-500/10 border-amber-400/35 text-amber-100';

  const DiagIcon =
    diagnosis.status === 'correct'
      ? CheckCircle2
      : diagnosis.status === 'wrong'
        ? XCircle
        : HelpCircle;

  const diagIconColor =
    diagnosis.status === 'correct'
      ? 'text-emerald-400'
      : diagnosis.status === 'wrong'
        ? 'text-rose-400'
        : 'text-amber-300';

  return (
    <div
      data-testid={`ai-explain-card-${questionId}`}
      className={`rounded-xl bg-[#0b1220] border border-amber-400/35 ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      } text-xs leading-relaxed`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1f2c42]">
        <div className="font-bold text-amber-300 inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Explicación IA</span>
        </div>
        {explanation.reference && (
          <span className="text-[11px] font-semibold text-sky-300 inline-flex items-center gap-1">
            <BookOpen className="w-3 h-3 shrink-0" />
            <span>{explanation.reference}</span>
          </span>
        )}
      </div>

      {/* Block 1: Diagnóstico de tu respuesta */}
      <div
        data-testid={`ai-explain-diagnosis-${questionId}`}
        className={`rounded-lg border p-2.5 space-y-1 ${diagStyles}`}
      >
        <div className="font-bold flex items-center gap-1.5 text-[11.5px]">
          <DiagIcon className={`w-3.5 h-3.5 shrink-0 ${diagIconColor}`} />
          <span>1. Diagnóstico de tu respuesta · {diagnosis.heading}</span>
        </div>
        <p className="text-slate-100/95">{diagnosis.body}</p>
      </div>

      {/* Block 2: Por qué es correcta la opción oficial */}
      <div className="space-y-1" data-testid={`ai-explain-correct-${questionId}`}>
        <div className="font-bold text-emerald-300 text-[11.5px]">
          2. Por qué es correcta la opción {explanation.correctOption}
        </div>
        <p className="text-slate-200 whitespace-pre-line">{explanation.whyCorrect}</p>
      </div>

      {/* Block 3: Descarte del resto de opciones */}
      {hasStructuredDistractors && (
        <div className="space-y-1.5" data-testid={`ai-explain-distractors-${questionId}`}>
          <div className="font-bold text-slate-200 text-[11.5px]">
            3. Descarte del resto de opciones
          </div>
          <ul className="space-y-1.5 pl-0.5">
            {distractors.map((letter) => {
              const reason = explanation.whyOptionWrong[letter]?.trim();
              if (!reason) return null;
              const wasUserPick = userAnswer === letter;
              return (
                <li
                  key={letter}
                  className={`rounded-lg border px-2.5 py-1.5 ${
                    wasUserPick
                      ? 'bg-rose-500/10 border-rose-400/35 text-rose-100'
                      : 'bg-[#111927] border-[#223047] text-slate-300'
                  }`}
                >
                  <strong className={wasUserPick ? 'text-rose-300 mr-1.5' : 'text-slate-200 mr-1.5'}>
                    Opción {letter}
                    {wasUserPick ? ' (tu respuesta)' : ''}:
                  </strong>
                  <span>{reason}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Block 4: Regla rápida / truco de examen */}
      {explanation.examTip && (
        <div
          data-testid={`ai-explain-tip-${questionId}`}
          className="rounded-lg bg-sky-500/10 border border-sky-400/30 px-3 py-2 text-sky-100 flex items-start gap-2"
        >
          <Lightbulb className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold text-amber-300 mr-1">4. Regla rápida de examen:</span>
            <span>{explanation.examTip}</span>
          </div>
        </div>
      )}
    </div>
  );
};
