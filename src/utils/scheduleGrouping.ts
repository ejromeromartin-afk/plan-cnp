import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
} from '../types/schedule';
import { getBlockStatus } from './scheduleMetrics';
import { sortScheduleBlocks, timeToMinutes } from './scheduleUtils';

export interface GroupedScheduleEntry {
  key: string;
  blocks: ScheduleBlock[];
  start: string;
  end: string;
  durationMin: number;
  durationLabel: string;
  title: string;
  category: ScheduleCategory;
  note: string;
  status: ScheduleBlockStatus;
  doneCount: number;
  missedCount: number;
  isGrouped: boolean;
  firstBlockIndex: number;
}

export interface DayCompletionSummary {
  done: number;
  missed: number;
  pending: number;
  total: number;
  pct: number;
}

export function normalizeScheduleTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function formatDurationMinutes(totalMin: number): string {
  const safeMin = Math.max(0, Math.round(totalMin));
  if (safeMin === 0) return '0m';
  const hours = Math.floor(safeMin / 60);
  const mins = safeMin % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatCompactDuration(start: string, end: string): string {
  const diff = timeToMinutes(end) - timeToMinutes(start);
  return formatDurationMinutes(diff > 0 ? diff : 0);
}

function buildEntry(blocks: ScheduleBlock[], firstBlockIndex: number): GroupedScheduleEntry {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  const durationMin = Math.max(0, timeToMinutes(last.end) - timeToMinutes(first.start));

  let doneCount = 0;
  let missedCount = 0;
  const uniqueNotes: string[] = [];
  const seenNotes = new Set<string>();

  for (const b of blocks) {
    const st = getBlockStatus(b);
    if (st === 'done') doneCount += 1;
    else if (st === 'missed') missedCount += 1;

    const cleanNote = (b.note || '').trim();
    if (cleanNote && !seenNotes.has(cleanNote.toLowerCase())) {
      seenNotes.add(cleanNote.toLowerCase());
      uniqueNotes.push(cleanNote);
    }
  }

  let status: ScheduleBlockStatus = 'pending';
  if (blocks.length > 0 && doneCount === blocks.length) {
    status = 'done';
  } else if (blocks.length > 0 && missedCount === blocks.length) {
    status = 'missed';
  }

  return {
    key: blocks.map((b) => b.id).join('__'),
    blocks,
    start: first.start,
    end: last.end,
    durationMin,
    durationLabel: formatDurationMinutes(durationMin),
    title: first.title,
    category: first.category,
    note: uniqueNotes.join(' · '),
    status,
    doneCount,
    missedCount,
    isGrouped: blocks.length > 1,
    firstBlockIndex,
  };
}

function canMergeConsecutive(prev: ScheduleBlock, curr: ScheduleBlock): boolean {
  if (prev.category !== curr.category) return false;
  if (normalizeScheduleTitle(prev.title) !== normalizeScheduleTitle(curr.title)) return false;
  return timeToMinutes(prev.end) === timeToMinutes(curr.start);
}

/**
 * Groups consecutive contiguous schedule blocks that share the same normalized
 * title and category when `enabled` is true. Preserves sorted chronological order.
 */
export function groupConsecutiveScheduleBlocks(
  blocks: ScheduleBlock[],
  enabled = true
): GroupedScheduleEntry[] {
  const sorted = sortScheduleBlocks(blocks);
  if (sorted.length === 0) return [];

  if (!enabled) {
    return sorted.map((blk, idx) => buildEntry([blk], idx));
  }

  const entries: GroupedScheduleEntry[] = [];
  let bucket: ScheduleBlock[] = [sorted[0]];
  let bucketStartIndex = 0;

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = bucket[bucket.length - 1];
    const curr = sorted[i];
    if (canMergeConsecutive(prev, curr)) {
      bucket.push(curr);
    } else {
      entries.push(buildEntry(bucket, bucketStartIndex));
      bucket = [curr];
      bucketStartIndex = i;
    }
  }
  entries.push(buildEntry(bucket, bucketStartIndex));

  return entries;
}

export function hasGroupableConsecutiveBlocks(blocks: ScheduleBlock[]): boolean {
  const sorted = sortScheduleBlocks(blocks);
  for (let i = 1; i < sorted.length; i += 1) {
    if (canMergeConsecutive(sorted[i - 1], sorted[i])) {
      return true;
    }
  }
  return false;
}

export function summarizeDayCompletion(blocks: ScheduleBlock[]): DayCompletionSummary {
  const total = blocks.length;
  let done = 0;
  let missed = 0;
  for (const b of blocks) {
    const st = getBlockStatus(b);
    if (st === 'done') done += 1;
    else if (st === 'missed') missed += 1;
  }
  const pending = Math.max(0, total - done - missed);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return { done, missed, pending, total, pct };
}
