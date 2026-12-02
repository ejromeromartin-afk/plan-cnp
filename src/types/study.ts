export type StudyBlockId = 'A' | 'B' | 'C';

export type StudyMode = 'simulacro' | 'estudio';

export type StudyScope = 'general' | 'bloque' | 'temas' | 'fallos' | 'favs' | 'novistas';

export type StudyTimerMode = 'none' | 'oficial' | 'custom';

export interface TemarioItem {
  num: number;
  bloque: StudyBlockId;
  titulo: string;
  norm: string;
}

export interface StudyQuestion {
  id: string;
  tema: number;
  bloque: StudyBlockId;
  enunciado: string;
  opciones: [string, string, string];
  correcta: 0 | 1 | 2;
  ref: string;
  exp: string;
  fuente: string;
  ts: number;
  isBase?: boolean;
}

export interface QuestionStat {
  seen: number;
  ok: number;
}

export interface BlockStatEntry {
  c: number;
  w: number;
  b: number;
  t: number;
}

export interface StudyHistoryRecord {
  id: string;
  date: string;
  label: string;
  mode: StudyMode;
  total: number;
  correct: number;
  wrong: number;
  blank: number;
  score: number;
  scoreNoDudas: number;
  dudaCount: number;
  dudaRight: number;
  dudaWrong: number;
  timeSpent: number;
  blockStats: Record<StudyBlockId, BlockStatEntry>;
}

export interface StudyStateData {
  cutoff: number;
  wrongMap: Record<string, boolean>;
  favMap: Record<string, boolean>;
  qStats: Record<string, QuestionStat>;
  deletedQMap: Record<string, boolean>;
}

export interface StudyQuizConfig {
  scope: StudyScope;
  bloque: StudyBlockId;
  temas: number[];
  count: number; // 0 = all available
  mode: StudyMode;
  timerMode: StudyTimerMode;
  customMins: number;
}

export interface ActiveStudyQuiz {
  questions: StudyQuestion[];
  answers: Array<number | null>;
  dudas: boolean[];
  idx: number;
  mode: StudyMode;
  label: string;
  startTime: number;
  timeLimitSec: number;
  timeLeftSec: number;
  finished: boolean;
  result?: StudyHistoryRecord;
}
