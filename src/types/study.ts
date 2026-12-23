import type { SimulacroCoachPrefs } from '../utils/officialPdfSimulacros';

export const STUDY_SCHEMA_VERSION = 2;
export const CURRENT_AUDIT_VERSION = '2026-v2';
export const CURRENT_TOPIC_AUDIT_VERSION = 'topics-2026-v1';

export type StudyBlockId = 'A' | 'B' | 'C';

export type StudyQuestionBlock = 'TEORIA' | 'INGLES' | 'PSICOTECNICOS';

export interface StudyQuestionOption {
  texto: string;
  esCorrecta: boolean;
}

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
  bloque: StudyQuestionBlock;
  tema: number | null;
  topicNumber?: number;
  topicName?: string;
  topicLocked?: boolean;
  enunciado: string;
  opciones: [StudyQuestionOption, StudyQuestionOption, StudyQuestionOption];
  permitirBarajado: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  notaActualizacion?: string;
  auditVersion?: string;
  topicVerifiedVersion?: string;
  origen: string;
  fuente?: string;
  ref?: string;
  syncSource?: 'drive_apps_script';
  ts?: number;
}

export type StudySourceFilter = 'all' | 'drive';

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

export type StudyExamType = 'SIMULACRO_100' | 'TEST_TEMA';

export interface StudyHistoryRecord {
  id: string;
  date: string;
  label: string;
  mode: StudyMode;
  examType?: StudyExamType;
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
  reportId?: string;
}

export interface DriveTemarioTopicEntry {
  fileId: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  size?: string;
}

export interface DriveTemarioIndex {
  folderId: string;
  folderName: string;
  lastSyncedAt: string;
  topics: Record<string, DriveTemarioTopicEntry>;
}

export interface StudyTopicTouchStored {
  lastTs: number;
  touches: number;
  avgAcc: number;
  lastSource: 'test' | 'pdf' | 'manual' | 'tema_leido' | 'horario';
}

export interface StudyStateData {
  cutoff: number;
  wrongMap: Record<string, boolean>;
  favMap: Record<string, boolean>;
  qStats: Record<string, QuestionStat>;
  deletedQMap: Record<string, boolean>;
  readTopics?: Record<string, boolean>;
  topicTouches?: Record<string, StudyTopicTouchStored>;
  driveTemarioIndex?: DriveTemarioIndex | null;
  printableSimCounter?: number;
  simulacroCoachPrefs?: SimulacroCoachPrefs;
}

export interface StudyQuizConfig {
  scope: StudyScope;
  bloque: StudyBlockId;
  temas: number[];
  count: number; // 0 = all available
  mode: StudyMode;
  timerMode: StudyTimerMode;
  customMins: number;
  sourceFilter?: StudySourceFilter;
}

export interface ActiveStudyQuiz {
  questions: StudyQuestion[];
  answers: Array<number | null>;
  dudas: boolean[];
  idx: number;
  mode: StudyMode;
  label: string;
  scope?: StudyScope;
  targetBloque?: StudyBlockId;
  targetTemas?: number[];
  startTime: number;
  timeLimitSec: number;
  timeLeftSec: number;
  finished: boolean;
  result?: StudyHistoryRecord;
}
