import {
  BLOQUE_INFO,
  getCanonicalTopicName,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type ActiveStudyQuiz,
  type StudyHistoryRecord,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study';
import {
  evaluateStudyQuiz,
  removeQuestionFromActiveQuiz,
} from './studyEngine';
import {
  getBoeBlockForQuestion,
  resolveQuestionTopicNumber,
} from './studyQuestionV2';

export interface QuestionTopicTarget {
  bloque: StudyQuestionBlock;
  tema: number | null;
}

export interface QuizUpdateEvaluation {
  record: StudyHistoryRecord;
  wrongIds: string[];
  correctIds: string[];
}

export interface ApplyQuestionUpdateResult {
  nextQuiz: ActiveStudyQuiz | null;
  removedFromQuiz: boolean;
  recalculatedEval: QuizUpdateEvaluation | null;
}

/**
 * Checks whether a question (by its bloque + tema) still belongs inside the
 * scope of the currently running quiz (e.g. a single-topic or block-filtered test).
 */
export function doesQuestionMatchQuizScope(
  target: QuestionTopicTarget,
  quiz: Pick<ActiveStudyQuiz, 'scope' | 'targetBloque' | 'targetTemas'>
): boolean {
  if (!quiz.scope || quiz.scope === 'general' || quiz.scope === 'fallos' || quiz.scope === 'favs' || quiz.scope === 'novistas') {
    return true;
  }
  if (quiz.scope === 'temas') {
    if (!quiz.targetTemas || quiz.targetTemas.length === 0) return true;
    const exactNum = resolveQuestionTopicNumber({
      bloque: target.bloque,
      tema: target.tema,
    });
    return (
      target.bloque === 'TEORIA' &&
      exactNum >= 1 &&
      exactNum <= 45 &&
      quiz.targetTemas.map(Number).includes(exactNum)
    );
  }
  if (quiz.scope === 'bloque') {
    if (!quiz.targetBloque) return true;
    const boe = getBoeBlockForQuestion({ bloque: target.bloque, tema: target.tema });
    return boe === quiz.targetBloque;
  }
  return true;
}

/**
 * Returns an updated copy of `question` reassigned to the chosen block/topic,
 * synchronizing `tema`, `topicNumber`, `topicName`, and locking it (`topicLocked: true`)
 * so future automatic audits never overwrite the user's manual classification.
 */
export function applyQuestionTopicMove(
  question: StudyQuestion,
  target: QuestionTopicTarget
): StudyQuestion {
  const safeTema =
    target.bloque === 'TEORIA'
      ? typeof target.tema === 'number' &&
        Number.isInteger(target.tema) &&
        target.tema >= 0 &&
        target.tema <= 45
        ? target.tema
        : UNCLASSIFIED_TOPIC_NUMBER
      : null;

  const topicNumber = target.bloque === 'TEORIA' ? (safeTema ?? UNCLASSIFIED_TOPIC_NUMBER) : 0;
  const topicName =
    target.bloque === 'INGLES'
      ? 'Inglés'
      : target.bloque === 'PSICOTECNICOS'
        ? 'Psicotécnicos'
        : getCanonicalTopicName(topicNumber);

  return {
    ...question,
    bloque: target.bloque,
    tema: safeTema,
    topicNumber,
    topicName,
    topicLocked: true,
    topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
  };
}

/**
 * Human-readable destination label used in inline selectors and toasts.
 */
export function formatQuestionDestinationLabel(
  bloque: StudyQuestionBlock,
  tema: number | null
): string {
  if (bloque === 'INGLES') return 'Inglés';
  if (bloque === 'PSICOTECNICOS') return 'Psicotécnicos';
  if (tema === null || tema === 0) return UNCLASSIFIED_TOPIC_NAME;
  const info = TEMARIO.find((t) => t.num === tema);
  if (!info) return `Tema ${tema}`;
  return `Tema ${info.num} (Bloque ${info.bloque} · ${BLOQUE_INFO[info.bloque].short})`;
}

/**
 * Applies an updated or reassigned question to `activeQuiz`:
 * - If the quiz is in progress and `removeIfOutOfScope` is true and the updated
 *   question no longer matches the quiz's topic/block scope, removes it cleanly
 *   while preserving `answers`, `dudas`, and `idx` alignment.
 * - Otherwise updates the question in place.
 * - If the quiz is already finished, recalculates score and `blockStats` live
 *   while preserving the original history `record.id` and `record.date` so the
 *   saved history record can be updated in place.
 */
export function applyQuestionUpdateToActiveQuiz(
  quiz: ActiveStudyQuiz,
  updatedQuestion: StudyQuestion,
  options?: { removeIfOutOfScope?: boolean }
): ApplyQuestionUpdateResult {
  const shouldRemove =
    !quiz.finished &&
    Boolean(options?.removeIfOutOfScope) &&
    !doesQuestionMatchQuizScope(
      { bloque: updatedQuestion.bloque, tema: updatedQuestion.tema },
      quiz
    );

  if (shouldRemove) {
    const pruned = removeQuestionFromActiveQuiz(quiz, updatedQuestion.id);
    return {
      nextQuiz: pruned,
      removedFromQuiz: true,
      recalculatedEval: null,
    };
  }

  const nextQuestions = quiz.questions.map((item) =>
    item.id === updatedQuestion.id ? updatedQuestion : item
  );

  if (quiz.finished) {
    const evaluated = evaluateStudyQuiz({
      questions: nextQuestions,
      answers: quiz.answers,
      dudas: quiz.dudas,
      label: quiz.label,
      mode: quiz.mode,
      timeSpentSec: quiz.result?.timeSpent ?? 0,
    });
    const preservedRecord: StudyHistoryRecord = {
      ...evaluated.record,
      id: quiz.result?.id ?? evaluated.record.id,
      date: quiz.result?.date ?? evaluated.record.date,
    };
    return {
      nextQuiz: {
        ...quiz,
        questions: nextQuestions,
        result: preservedRecord,
      },
      removedFromQuiz: false,
      recalculatedEval: {
        record: preservedRecord,
        wrongIds: evaluated.wrongIds,
        correctIds: evaluated.correctIds,
      },
    };
  }

  return {
    nextQuiz: {
      ...quiz,
      questions: nextQuestions,
    },
    removedFromQuiz: false,
    recalculatedEval: null,
  };
}
