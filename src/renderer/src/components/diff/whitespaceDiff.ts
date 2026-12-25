import type { FileDiffOptions } from '@pierre/diffs';

const WHITESPACE_ONLY_ATTRIBUTE = 'data-whitespace-only-change';

export const WHITESPACE_ONLY_DIFF_CSS = `
  [data-diff-type="single"] [${WHITESPACE_ONLY_ATTRIBUTE}="deletion"] {
    display: none;
  }

  [data-diff-type="single"] [${WHITESPACE_ONLY_ATTRIBUTE}="addition"]:not([data-selected-line]) {
    --diffs-computed-diff-line-bg: var(--diffs-bg);
    --diffs-computed-selected-line-bg: var(--diffs-bg);
    --diffs-line-bg: var(--diffs-bg);
  }

  [data-diff-type="single"] [${WHITESPACE_ONLY_ATTRIBUTE}="addition"][data-column-number] {
    color: var(--diffs-fg-number);
  }

  [data-diff-type="single"] [${WHITESPACE_ONLY_ATTRIBUTE}="addition"] [data-diff-span] {
    background-color: light-dark(
      color-mix(in lab, var(--diffs-bg) 65%, var(--diffs-addition-base)),
      color-mix(in lab, var(--diffs-bg) 58%, var(--diffs-addition-base))
    );
  }
`;

export function createWhitespaceOnlyDiffPostRender<LAnnotation>():
NonNullable<FileDiffOptions<LAnnotation, undefined>['onPostRender']> {
  return (node, _instance, phase) => {
    const root = node.shadowRoot;

    if (!root) {
      return;
    }

    for (const row of root.querySelectorAll<HTMLElement>(`[${WHITESPACE_ONLY_ATTRIBUTE}]`)) {
      row.removeAttribute(WHITESPACE_ONLY_ATTRIBUTE);
    }

    if (phase === 'unmount' || !root.querySelector('[data-diff-type="single"]')) {
      return;
    }

    // Single pass over all indexed rows builds both the split-line pairing and gutter/content lookup.
    const rowsByKey = new Map<string, HTMLElement[]>();
    const additionsBySplitIndex = new Map<string, HTMLElement>();
    const deletionRows: HTMLElement[] = [];

    for (const row of root.querySelectorAll<HTMLElement>('[data-line-type][data-line-index]')) {
      const lineType = row.dataset.lineType;
      const lineIndex = row.dataset.lineIndex;
      if (!lineIndex || (lineType !== 'change-addition' && lineType !== 'change-deletion')) {
        continue;
      }

      const key = `${lineType}\0${lineIndex}`;
      const bucket = rowsByKey.get(key);
      if (bucket) {
        bucket.push(row);
      } else {
        rowsByKey.set(key, [row]);
      }

      if (row.getAttribute('data-line') !== null) {
        if (lineType === 'change-addition') {
          const splitIndex = getSplitLineIndex(lineIndex);
          if (splitIndex) {
            additionsBySplitIndex.set(splitIndex, row);
          }
        } else {
          deletionRows.push(row);
        }
      }
    }

    for (let i = 0; i < deletionRows.length; i += 1) {
      const deletion = deletionRows[i]!;
      const deletionIndex = deletion.dataset.lineIndex;
      const splitIndex = deletionIndex ? getSplitLineIndex(deletionIndex) : undefined;
      const addition = splitIndex ? additionsBySplitIndex.get(splitIndex) : undefined;

      if (!addition || !isWhitespaceOnlyLineChange(deletion.textContent ?? '', addition.textContent ?? '')) {
        continue;
      }

      const additionIndex = addition.dataset.lineIndex;
      if (deletionIndex) {
        const delBucket = rowsByKey.get(`change-deletion\0${deletionIndex}`);
        if (delBucket) {
          for (let j = 0; j < delBucket.length; j += 1) {
            delBucket[j]!.setAttribute(WHITESPACE_ONLY_ATTRIBUTE, 'deletion');
          }
        }
      }
      if (additionIndex) {
        const addBucket = rowsByKey.get(`change-addition\0${additionIndex}`);
        if (addBucket) {
          for (let j = 0; j < addBucket.length; j += 1) {
            addBucket[j]!.setAttribute(WHITESPACE_ONLY_ATTRIBUTE, 'addition');
          }
        }
      }
    }
  };
}

export function isWhitespaceOnlyLineChange(before: string, after: string): boolean {
  return before !== after && removeWhitespace(before) === removeWhitespace(after);
}

function removeWhitespace(value: string): string {
  return value.replace(/\s/gu, '');
}

function getSplitLineIndex(lineIndex: string): string | undefined {
  const comma = lineIndex.lastIndexOf(',');
  return comma === -1 ? lineIndex : lineIndex.slice(comma + 1);
}
