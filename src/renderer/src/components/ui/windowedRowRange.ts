/** Lists up to this length render every row, so short lists keep plain document flow. */
export const WINDOWED_ROWS_THRESHOLD = 120;

const OVERSCAN_PX = 480;
// Snapping the range to blocks means a scrolled pixel rarely changes what is mounted.
const RANGE_BLOCK = 8;

export type WindowedRowRange = { start: number; end: number };

export const INITIAL_WINDOWED_ROW_RANGE: WindowedRowRange = { start: 0, end: 48 };

/** Running top offset of every row, plus the total height as the last entry. */
export function windowedRowOffsets<Row>(rows: readonly Row[], rowHeight: (row: Row) => number): number[] {
  const offsets = new Array<number>(rows.length + 1);
  offsets[0] = 0;

  for (let index = 0; index < rows.length; index += 1) {
    offsets[index + 1] = offsets[index]! + rowHeight(rows[index]!);
  }

  return offsets;
}

/** Rows to mount for a viewport, given in the list's own coordinates. `end` is exclusive. */
export function windowedRowRange(
  offsets: readonly number[],
  viewportTop: number,
  viewportHeight: number
): WindowedRowRange {
  const rowCount = offsets.length - 1;
  const first = lastOffsetAtOrBefore(offsets, viewportTop - OVERSCAN_PX);
  const last = lastOffsetAtOrBefore(offsets, viewportTop + viewportHeight + OVERSCAN_PX);

  return {
    start: Math.floor(first / RANGE_BLOCK) * RANGE_BLOCK,
    end: Math.min(rowCount, Math.ceil((last + 1) / RANGE_BLOCK) * RANGE_BLOCK)
  };
}

/** Mounted rows in document order. The focused row stays mounted so scrolling never drops keyboard focus. */
export function mountedRowIndexes(
  { start, end }: WindowedRowRange,
  rowCount: number,
  focusedIndex: number
): number[] {
  const indexes: number[] = [];
  const last = Math.min(end, rowCount);

  if (focusedIndex >= 0 && focusedIndex < start) indexes.push(focusedIndex);
  for (let index = start; index < last; index += 1) indexes.push(index);
  if (focusedIndex >= last && focusedIndex < rowCount) indexes.push(focusedIndex);

  return indexes;
}

function lastOffsetAtOrBefore(offsets: readonly number[], position: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (offsets[middle]! <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return low;
}
