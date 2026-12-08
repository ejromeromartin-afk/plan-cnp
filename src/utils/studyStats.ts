import type { StudyExamType, StudyHistoryRecord } from '../types/study';

export interface GeneralSimulacroRecordLike {
  label: string;
  mode?: string;
  examType?: StudyExamType;
  total: number;
  score: number;
  correct?: number;
  date?: string;
}

/**
 * Determines whether a study history entry is an official general 100-question simulacro
 * (excluding single-topic / partial topic tests).
 * Honors explicit `examType` tags (`SIMULACRO_100` vs `TEST_TEMA`) whenever present.
 */
export function isGeneral100Simulacro(rec: GeneralSimulacroRecordLike): boolean {
  if (!rec) return false;
  if (rec.examType === 'SIMULACRO_100') return true;
  if (rec.examType === 'TEST_TEMA') return false;

  if (typeof rec.total !== 'number' || rec.total < 100) return false;
  const labelNorm = (rec.label || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  // Exclude explicit by-topic, single-block, error-review, or favorites tests even if >= 100q
  if (
    /^tema\s+\d+/.test(labelNorm) ||
    /\bpor\s+temas?\b/.test(labelNorm) ||
    /\bbloque\s+[abc]\b/.test(labelNorm) ||
    /\bfallos\b/.test(labelNorm) ||
    /\bfavoritas?\b/.test(labelNorm)
  ) {
    return false;
  }

  // Must be a simulacro mode or explicitly labeled general/simulacro/oficial
  if (rec.mode === 'simulacro') return true;
  if (/\b(simulacro|general|oficial|examen)\b/.test(labelNorm)) return true;
  return false;
}

/**
 * Classifies any saved study attempt strictly into `SIMULACRO_100` or `TEST_TEMA`.
 */
export function classifyStudyExamType(rec: GeneralSimulacroRecordLike): StudyExamType {
  return isGeneral100Simulacro(rec) ? 'SIMULACRO_100' : 'TEST_TEMA';
}

/**
 * Splits study test records into two mutually exclusive arrays so 100-question simulacros
 * and by-topic tests can never be mixed in charts or summaries.
 */
export function splitCoachTestsByExamType<T extends GeneralSimulacroRecordLike>(
  tests: T[]
): { simulacros100: T[]; topicTests: T[] } {
  const simulacros100: T[] = [];
  const topicTests: T[] = [];
  for (const item of tests) {
    if (classifyStudyExamType(item) === 'SIMULACRO_100') {
      simulacros100.push(item);
    } else {
      topicTests.push(item);
    }
  }
  return { simulacros100, topicTests };
}

export interface GeneralSimulacroStats<T extends GeneralSimulacroRecordLike = StudyHistoryRecord> {
  generalSimulacros: T[];
  generalCount: number;
  topicTestsCount: number;
  totalTestsCount: number;
  avgScore: number;
  bestScore: number;
  passedCount: number;
}

/**
 * Computes Edupol average score, best score, and passed count STRICTLY from
 * general 100-question simulacros. Topic tests are counted separately.
 */
export function computeGeneralSimulacroStats<T extends GeneralSimulacroRecordLike>(
  history: T[],
  cutoff: number
): GeneralSimulacroStats<T> {
  const generalSimulacros = history.filter((rec) => isGeneral100Simulacro(rec));
  const generalCount = generalSimulacros.length;
  const totalTestsCount = history.length;
  const topicTestsCount = Math.max(0, totalTestsCount - generalCount);

  if (generalCount === 0) {
    return {
      generalSimulacros: [],
      generalCount: 0,
      topicTestsCount,
      totalTestsCount,
      avgScore: 0,
      bestScore: 0,
      passedCount: 0,
    };
  }

  const sum = generalSimulacros.reduce((acc, rec) => acc + rec.score, 0);
  const avgScore = Number((sum / generalCount).toFixed(2));
  const bestScore = Number(Math.max(...generalSimulacros.map((rec) => rec.score)).toFixed(2));
  const passedCount = generalSimulacros.filter((rec) => rec.score >= cutoff).length;

  return {
    generalSimulacros,
    generalCount,
    topicTestsCount,
    totalTestsCount,
    avgScore,
    bestScore,
    passedCount,
  };
}

/**
 * Fixed internal numeric value sent to Firestore (`studyState.cutoff` and `coachSnapshots.studyCutoff`)
 * solely to maintain backward compatibility with existing `firestore.rules` (which require a number in [1, 10]).
 * Never displayed or edited in the UI.
 */
export const INTERNAL_COMPAT_CUTOFF = 5;

export interface AllStudyTestsSummary {
  testsCount: number;
  avgScore: number;
  bestScore: number;
}

/**
 * Computes test count, average score (0–10), and best score across ALL completed tests
 * in `studyHistory` (simulacros, topic tests, "Test de hoy", and study-mode quizzes).
 */
export function computeAllStudyTestsSummary<T extends Pick<GeneralSimulacroRecordLike, 'score'>>(
  history: readonly T[]
): AllStudyTestsSummary {
  const valid = history.filter((rec) => rec && typeof rec.score === 'number' && Number.isFinite(rec.score));
  const testsCount = valid.length;
  if (testsCount === 0) {
    return { testsCount: 0, avgScore: 0, bestScore: 0 };
  }
  const sum = valid.reduce((acc, rec) => acc + Math.max(0, Math.min(10, rec.score)), 0);
  const best = Math.max(...valid.map((rec) => Math.max(0, Math.min(10, rec.score))));
  return {
    testsCount,
    avgScore: Number((sum / testsCount).toFixed(2)),
    bestScore: Number(best.toFixed(2)),
  };
}

export interface CoachStudyDisplayStats {
  testsCount: number;
  avgScore: number;
  hasTests: boolean;
}

/**
 * Resolves the study test counter and average score for the Coach Portal "Estudio" card.
 * If an older snapshot has `studyTestsCount === 0` while `recentTests` contains completed tests,
 * falls back to `recentTests` so "SIN TESTS" is never displayed when tests exist.
 */
export function resolveCoachStudyDisplayStats(snapshot: {
  studyTestsCount?: number;
  studyAvgScore?: number;
  recentTests?: ReadonlyArray<{ score: number }>;
}): CoachStudyDisplayStats {
  const recent = Array.isArray(snapshot.recentTests)
    ? snapshot.recentTests.filter((t) => t && typeof t.score === 'number' && Number.isFinite(t.score))
    : [];
  const rawCount =
    typeof snapshot.studyTestsCount === 'number' && Number.isFinite(snapshot.studyTestsCount)
      ? Math.max(0, Math.round(snapshot.studyTestsCount))
      : 0;
  const rawAvg =
    typeof snapshot.studyAvgScore === 'number' && Number.isFinite(snapshot.studyAvgScore)
      ? Math.max(0, Math.min(10, Number(snapshot.studyAvgScore.toFixed(2))))
      : 0;

  if (rawCount > 0) {
    const derivedAvg =
      rawAvg > 0
        ? rawAvg
        : recent.length > 0
          ? Number(
              (
                recent.reduce((acc, t) => acc + Math.max(0, Math.min(10, t.score)), 0) /
                recent.length
              ).toFixed(2)
            )
          : 0;
    return {
      testsCount: Math.max(rawCount, recent.length),
      avgScore: derivedAvg,
      hasTests: true,
    };
  }

  if (recent.length > 0) {
    const fallbackAvg = Number(
      (
        recent.reduce((acc, t) => acc + Math.max(0, Math.min(10, t.score)), 0) / recent.length
      ).toFixed(2)
    );
    return {
      testsCount: recent.length,
      avgScore: fallbackAvg,
      hasTests: true,
    };
  }

  return {
    testsCount: 0,
    avgScore: 0,
    hasTests: false,
  };
}

