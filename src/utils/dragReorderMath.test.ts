import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDropTargetIndex,
  mapEntryReorderToBlockRange,
  shouldCancelLongPress,
  type VerticalRect,
} from './dragReorderMath';

test('shouldCancelLongPress preserves scroll when finger moves beyond threshold and keeps press when steady', () => {
  assert.equal(shouldCancelLongPress(100, 200, 102, 204), false);
  assert.equal(shouldCancelLongPress(100, 200, 100, 208), false);
  assert.equal(shouldCancelLongPress(100, 200, 100, 209), true);
  assert.equal(shouldCancelLongPress(100, 200, 106, 206), true);
});

test('computeDropTargetIndex resolves exact drop slot moving down and up', () => {
  const rects: VerticalRect[] = [
    { top: 100, height: 60 }, // mid 130
    { top: 170, height: 60 }, // mid 200
    { top: 240, height: 60 }, // mid 270
    { top: 310, height: 60 }, // mid 340
  ];

  // Dragging item 0 downward
  assert.equal(computeDropTargetIndex(120, rects, 0), 0);
  assert.equal(computeDropTargetIndex(210, rects, 0), 1);
  assert.equal(computeDropTargetIndex(280, rects, 0), 2);
  assert.equal(computeDropTargetIndex(360, rects, 0), 3);

  // Dragging item 3 upward
  assert.equal(computeDropTargetIndex(350, rects, 3), 3);
  assert.equal(computeDropTargetIndex(260, rects, 3), 2);
  assert.equal(computeDropTargetIndex(190, rects, 3), 1);
  assert.equal(computeDropTargetIndex(110, rects, 3), 0);
});

test('mapEntryReorderToBlockRange maps ungrouped and grouped entries cleanly', () => {
  // Ungrouped 3 entries
  const ungrouped = [
    { firstBlockIndex: 0, blockCount: 1 },
    { firstBlockIndex: 1, blockCount: 1 },
    { firstBlockIndex: 2, blockCount: 1 },
  ];
  assert.deepEqual(mapEntryReorderToBlockRange(ungrouped, 0, 2), {
    fromIndex: 0,
    toIndex: 2,
    blockCount: 1,
  });
  assert.deepEqual(mapEntryReorderToBlockRange(ungrouped, 2, 0), {
    fromIndex: 2,
    toIndex: 0,
    blockCount: 1,
  });
  assert.equal(mapEntryReorderToBlockRange(ungrouped, 1, 1), null);

  // Grouped: entry 0 has 2 blocks [0,1], entry 1 has 1 block [2], entry 2 has 2 blocks [3,4]
  const grouped = [
    { firstBlockIndex: 0, blockCount: 2 },
    { firstBlockIndex: 2, blockCount: 1 },
    { firstBlockIndex: 3, blockCount: 2 },
  ];
  // Move entry 0 ([0,1]) below entry 1 ([2]) -> new order [2, 0, 1, 3, 4], so insert at index 1
  assert.deepEqual(mapEntryReorderToBlockRange(grouped, 0, 1), {
    fromIndex: 0,
    toIndex: 1,
    blockCount: 2,
  });
  // Move entry 2 ([3,4]) above entry 0 ([0,1]) -> insert at index 0
  assert.deepEqual(mapEntryReorderToBlockRange(grouped, 2, 0), {
    fromIndex: 3,
    toIndex: 0,
    blockCount: 2,
  });
});
