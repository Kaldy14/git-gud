import type { FileDiffOptions } from '@pierre/diffs';

const DISSIMILAR_ATTRIBUTE = 'data-dissimilar-change';
// Pierre pairs the n-th removed line with the n-th added line of a change block, even when they
// share nothing (code replaced by a comment). Below this word-level similarity the pair is two
// unrelated lines, so word emphasis would only paint confetti across both of them.
const MIN_SIMILARITY = 0.5;
const MAX_TOKENS = 400;

export const DISSIMILAR_LINE_DIFF_CSS = `
  [data-line][${DISSIMILAR_ATTRIBUTE}] [data-diff-span] {
    background-color: transparent;
  }
`;

const lcsRowA = new Uint16Array(MAX_TOKENS + 1);
const lcsRowB = new Uint16Array(MAX_TOKENS + 1);

/** Word-level similarity (0..1) of two lines: twice the longest common token run over both lengths. */
export function lineSimilarity(before: string, after: string): number {
  const a = tokenize(before);
  const b = tokenize(after);

  if (a.length === 0 && b.length === 0) {
    return 1;
  }

  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    return 1;
  }

  return computeTokenSimilarity(a, b);
}

function computeTokenSimilarity(a: readonly string[], b: readonly string[]): number {
  const aLen = a.length;
  const bLen = b.length;
  if (aLen === 0 || bLen === 0) {
    return 0;
  }

  // Longest common subsequence over tokens, reusing two static typed-array rows.
  let previous = lcsRowA;
  let current = lcsRowB;
  previous.fill(0, 0, bLen + 1);

  for (let i = 0; i < aLen; i += 1) {
    const token = a[i]!;
    current[0] = 0;

    for (let j = 0; j < bLen; j += 1) {
      if (token === b[j]) {
        current[j + 1] = previous[j]! + 1;
      } else {
        const up = previous[j + 1]!;
        const left = current[j]!;
        current[j + 1] = up >= left ? up : left;
      }
    }

    const swap = previous;
    previous = current;
    current = swap;
  }

  return (2 * previous[bLen]!) / (aLen + bLen);
}

/** Exact < MIN_SIMILARITY check with O(1) length-ratio and O(N) multiset-overlap early exits. */
function isDissimilarPair(before: string, after: string): boolean {
  const a = tokenize(before);
  const b = tokenize(after);
  const aLen = a.length;
  const bLen = b.length;

  if ((aLen === 0 && bLen === 0) || aLen > MAX_TOKENS || bLen > MAX_TOKENS) {
    return false;
  }

  const totalLen = aLen + bLen;
  // LCS <= min(aLen, bLen); reject immediately when even a full match of the shorter line falls below MIN_SIMILARITY.
  if (2 * Math.min(aLen, bLen) < MIN_SIMILARITY * totalLen) {
    return true;
  }

  // LCS <= multiset token intersection; reject in O(aLen + bLen) without running O(aLen * bLen) DP.
  const counts = new Map<string, number>();
  const [shorter, longer] = aLen <= bLen ? [a, b] : [b, a];
  for (let i = 0; i < shorter.length; i += 1) {
    const tok = shorter[i]!;
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }
  let multisetOverlap = 0;
  for (let i = 0; i < longer.length; i += 1) {
    const tok = longer[i]!;
    const remaining = counts.get(tok);
    if (remaining && remaining > 0) {
      multisetOverlap += 1;
      counts.set(tok, remaining - 1);
    }
  }
  if (2 * multisetOverlap < MIN_SIMILARITY * totalLen) {
    return true;
  }

  return computeTokenSimilarity(a, b) < MIN_SIMILARITY;
}

function tokenize(line: string): string[] {
  return line.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
}

export function createDissimilarLineDiffPostRender<LAnnotation>():
NonNullable<FileDiffOptions<LAnnotation, undefined>['onPostRender']> {
  return (node, _instance, phase) => {
    const root = node.shadowRoot;

    if (!root) {
      return;
    }

    for (const row of root.querySelectorAll<HTMLElement>(`[${DISSIMILAR_ATTRIBUTE}]`)) {
      row.removeAttribute(DISSIMILAR_ATTRIBUTE);
    }

    if (phase === 'unmount') {
      return;
    }

    // Single pass indexes all change rows (both code and gutter) for O(1) marking.
    const rowsByKey = new Map<string, HTMLElement[]>();
    const additions = new Map<string, HTMLElement>();
    const deletions: HTMLElement[] = [];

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
          const comma = lineIndex.lastIndexOf(',');
          const splitIndex = comma === -1 ? lineIndex : lineIndex.slice(comma + 1);
          if (splitIndex) {
            additions.set(splitIndex, row);
          }
        } else {
          deletions.push(row);
        }
      }
    }

    for (let i = 0; i < deletions.length; i += 1) {
      const deletion = deletions[i]!;
      const deletionIndex = deletion.dataset.lineIndex;
      if (!deletionIndex) continue;
      const comma = deletionIndex.lastIndexOf(',');
      const splitIndex = comma === -1 ? deletionIndex : deletionIndex.slice(comma + 1);
      const addition = splitIndex ? additions.get(splitIndex) : undefined;

      if (!addition || !deletion.querySelector('[data-diff-span]')) {
        continue;
      }

      if (isDissimilarPair(deletion.textContent ?? '', addition.textContent ?? '')) {
        const delBucket = rowsByKey.get(`change-deletion\0${deletionIndex}`);
        if (delBucket) {
          for (let j = 0; j < delBucket.length; j += 1) {
            delBucket[j]!.setAttribute(DISSIMILAR_ATTRIBUTE, '');
          }
        }
        const additionIndex = addition.dataset.lineIndex;
        if (additionIndex) {
          const addBucket = rowsByKey.get(`change-addition\0${additionIndex}`);
          if (addBucket) {
            for (let j = 0; j < addBucket.length; j += 1) {
              addBucket[j]!.setAttribute(DISSIMILAR_ATTRIBUTE, '');
            }
          }
        }
      }
    }
  };
}
