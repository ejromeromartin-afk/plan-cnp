export const LONG_PRESS_DURATION_MS = 260;
export const LONG_PRESS_MOVE_TOLERANCE_PX = 8;

export interface VerticalRect {
  top: number;
  height: number;
}

/**
 * Returns true if pointer moved beyond the touch-scroll tolerance before the long-press timer fired.
 * When true, the long-press must cancel immediately so native vertical scrolling works smoothly.
 */
export function shouldCancelLongPress(
  startX: number,
  startY: number,
  currX: number,
  currY: number,
  tolerancePx = LONG_PRESS_MOVE_TOLERANCE_PX
): boolean {
  const dx = currX - startX;
  const dy = currY - startY;
  return dx * dx + dy * dy > tolerancePx * tolerancePx;
}

/**
 * Computes the target index in a vertical list of items for a given viewport pointerY coordinate.
 * Compares pointerY against each item's vertical midpoint so reordering feels natural and immediate.
 */
export function computeDropTargetIndex(
  pointerY: number,
  rects: readonly VerticalRect[],
  draggingIndex: number
): number {
  const n = rects.length;
  if (n <= 1) return 0;
  const safeDragging = Math.max(0, Math.min(n - 1, draggingIndex));

  let target = safeDragging;
  if (pointerY <= rects[0].top + rects[0].height / 2) {
    return 0;
  }
  if (pointerY >= rects[n - 1].top + rects[n - 1].height / 2) {
    return n - 1;
  }

  for (let i = 0; i < n; i++) {
    const mid = rects[i].top + rects[i].height / 2;
    if (pointerY < mid) {
      target = i > safeDragging ? i - 1 : i;
      break;
    }
    target = i;
  }

  return Math.max(0, Math.min(n - 1, target));
}

export interface EntryBlockSlice {
  firstBlockIndex: number;
  blockCount: number;
}

/**
 * Maps a drag-and-drop between two rendered entries (which may be grouped consecutive slices)
 * into the underlying day-array indices `{ fromIndex, toIndex, blockCount }`.
 */
export function mapEntryReorderToBlockRange(
  entries: readonly EntryBlockSlice[],
  fromEntryIdx: number,
  toEntryIdx: number
): { fromIndex: number; toIndex: number; blockCount: number } | null {
  if (
    fromEntryIdx === toEntryIdx ||
    fromEntryIdx < 0 ||
    toEntryIdx < 0 ||
    fromEntryIdx >= entries.length ||
    toEntryIdx >= entries.length
  ) {
    return null;
  }

  const source = entries[fromEntryIdx];
  const target = entries[toEntryIdx];
  const blockCount = Math.max(1, source.blockCount);
  const fromIndex = source.firstBlockIndex;

  // Compute the insertion index in the array AFTER removing the `blockCount` source blocks:
  // If moving downward, we want the moved slice to land right AFTER the target entry.
  // If moving upward, we want it to land right BEFORE the target entry.
  if (toEntryIdx > fromEntryIdx) {
    const targetEndExclusive = target.firstBlockIndex + Math.max(1, target.blockCount);
    const insertIndexAfterRemoval = targetEndExclusive - blockCount;
    return {
      fromIndex,
      toIndex: Math.max(0, insertIndexAfterRemoval),
      blockCount,
    };
  }

  return {
    fromIndex,
    toIndex: target.firstBlockIndex,
    blockCount,
  };
}
