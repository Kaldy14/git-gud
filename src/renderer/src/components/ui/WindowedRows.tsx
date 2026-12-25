import type { FocusEvent, ReactElement, ReactNode } from 'react';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import {
  INITIAL_WINDOWED_ROW_RANGE,
  mountedRowIndexes,
  WINDOWED_ROWS_THRESHOLD,
  windowedRowOffsets,
  windowedRowRange
} from '@renderer/components/ui/windowedRowRange';

type WindowedRowsProps<Row> = {
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** Exact rendered height; rows are positioned from it, so it must match the row's CSS. */
  rowHeight: (row: Row) => number;
  renderRow: (row: Row) => ReactNode;
};

/**
 * Mounts only the rows near the viewport of the closest scrolling ancestor. A changed-files list
 * can hold thousands of rows, and every mounted row slows down each frame of the whole window.
 */
export function WindowedRows<Row>(props: WindowedRowsProps<Row>): ReactElement {
  return props.rows.length > WINDOWED_ROWS_THRESHOLD
    ? <WindowedRowsViewport {...props} />
    : <>{props.rows.map((row) => <Fragment key={props.rowKey(row)}>{props.renderRow(row)}</Fragment>)}</>;
}

function WindowedRowsViewport<Row>({ rows, rowKey, rowHeight, renderRow }: WindowedRowsProps<Row>): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState(INITIAL_WINDOWED_ROW_RANGE);
  const [focusedKey, setFocusedKey] = useState<string>();
  const offsets = useMemo(() => windowedRowOffsets(rows, rowHeight), [rowHeight, rows]);
  const syncRangeRef = useRef<() => void>(() => undefined);
  const focusedIndex = useMemo(
    () => focusedKey === undefined ? -1 : rows.findIndex((row) => rowKey(row) === focusedKey),
    [focusedKey, rowKey, rows]
  );

  // Runs after every render: a section collapsing above the list moves it without a scroll event.
  useLayoutEffect(() => {
    syncRangeRef.current = () => {
      const container = containerRef.current;
      const scroller = container && closestScroller(container);

      if (!container || !scroller) return;

      const viewportTop = scroller.getBoundingClientRect().top - container.getBoundingClientRect().top;
      const next = windowedRowRange(offsets, viewportTop, scroller.clientHeight);
      setRange((current) => current.start === next.start && current.end === next.end ? current : next);
    };
    syncRangeRef.current();
  });

  useLayoutEffect(() => {
    const scroller = containerRef.current && closestScroller(containerRef.current);

    if (!scroller) return;

    // Commit before the frame paints, so a fast scroll never shows an empty list.
    const syncBeforePaint = (): void => flushSync(() => syncRangeRef.current());
    const observer = new ResizeObserver(() => syncRangeRef.current());
    scroller.addEventListener('scroll', syncBeforePaint, { passive: true });
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncBeforePaint);
      observer.disconnect();
    };
  }, []);

  function handleFocus(event: FocusEvent<HTMLDivElement>): void {
    // React also bubbles focus from a row's context menu, which is portalled outside the list.
    const row = containerRef.current?.contains(event.target)
      ? event.target.closest<HTMLElement>('[data-windowed-row]')
      : null;
    if (row) setFocusedKey(row.dataset.windowedRow);
  }

  const indexes = mountedRowIndexes(range, rows.length, focusedIndex);

  return (
    <div
      ref={containerRef}
      style={{ height: offsets[rows.length] }}
      onFocus={handleFocus}
      onBlur={() => setFocusedKey(undefined)}
    >
      {indexes.map((index, position) => {
        const row = rows[index]!;
        const key = rowKey(row);
        const previousEnd = position > 0 ? offsets[indexes[position - 1]! + 1]! : 0;
        const gap = offsets[index]! - previousEnd;

        return (
          <div key={key} data-windowed-row={key} style={gap > 0 ? { paddingTop: gap } : undefined}>
            {renderRow(row)}
          </div>
        );
      })}
    </div>
  );
}

function closestScroller(element: HTMLElement): HTMLElement | undefined {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }

  return undefined;
}
