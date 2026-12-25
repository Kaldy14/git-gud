import { describe, expect, it } from 'vitest';

import { mountedRowIndexes, windowedRowOffsets, windowedRowRange } from './windowedRowRange';

const rows = Array.from({ length: 5000 }, (_, index) => index);
const offsets = windowedRowOffsets(rows, (row) => (row % 10 === 0 ? 32 : 36));

describe('windowed row range', () => {
  it('sums mixed row heights into offsets', () => {
    expect(offsets).toHaveLength(5001);
    expect(offsets.slice(0, 4)).toEqual([0, 32, 68, 104]);
    expect(offsets.at(-1)).toBe(500 * 32 + 4500 * 36);
  });

  it('covers the viewport at the top, in the middle and at the end', () => {
    for (const viewportTop of [0, 40_000, offsets.at(-1)! - 700]) {
      const { start, end } = windowedRowRange(offsets, viewportTop, 700);
      expect(offsets[start]).toBeLessThanOrEqual(viewportTop);
      expect(offsets[end]).toBeGreaterThanOrEqual(Math.min(viewportTop + 700, offsets.at(-1)!));
      expect(end - start).toBeLessThan(70);
    }
  });

  it('stays in bounds when the list is above or below the viewport', () => {
    expect(windowedRowRange(offsets, -100_000, 700)).toEqual({ start: 0, end: 8 });
    expect(windowedRowRange(offsets, 1_000_000, 700)).toEqual({ start: 4992, end: 5000 });
  });

  it('keeps the range stable while scrolling inside one block of rows', () => {
    expect(windowedRowRange(offsets, 40_000, 700)).toEqual(windowedRowRange(offsets, 40_010, 700));
  });
});

describe('mounted rows', () => {
  it('keeps the focused row mounted, in document order, outside the range', () => {
    expect(mountedRowIndexes({ start: 8, end: 11 }, 5000, 2)).toEqual([2, 8, 9, 10]);
    expect(mountedRowIndexes({ start: 8, end: 11 }, 5000, 40)).toEqual([8, 9, 10, 40]);
    expect(mountedRowIndexes({ start: 8, end: 11 }, 5000, 9)).toEqual([8, 9, 10]);
    expect(mountedRowIndexes({ start: 8, end: 11 }, 5000, -1)).toEqual([8, 9, 10]);
  });

  it('drops indexes that a shorter list no longer has', () => {
    expect(mountedRowIndexes({ start: 0, end: 48 }, 3, 20)).toEqual([0, 1, 2]);
  });
});
