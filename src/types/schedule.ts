import type { DayKey } from './training';

export type ScheduleCategory =
  | 'entreno'
  | 'estudio'
  | 'comida'
  | 'trayecto'
  | 'ducha'
  | 'personal'
  | 'descanso';

export type ScheduleBlockStatus = 'pending' | 'done' | 'missed';

export interface ScheduleBlock {
  id: string;
  start: string; // HH:MM
  end: string; // HH:MM
  title: string;
  category: ScheduleCategory;
  note: string;
  done: boolean;
  status?: ScheduleBlockStatus;
}

export interface DailyScheduleHistoryEntry {
  date: string; // YYYY-MM-DD
  total: number;
  done: number;
  missed: number;
  blocks: Record<string, 'done' | 'missed'>;
}

export interface WeeklyScheduleData {
  days: Record<DayKey, ScheduleBlock[]>;
  aiSummary: string;
  dailyHistory: Record<string, DailyScheduleHistoryEntry>;
}

export interface AiScheduleDayProposal {
  dayKey: DayKey;
  blocks: ScheduleBlock[];
}

export interface AiScheduleProposal {
  summary: string;
  days: Record<DayKey, ScheduleBlock[]>;
}
