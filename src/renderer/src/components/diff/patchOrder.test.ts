import { describe, expect, it } from 'vitest';
import type { FileDiffMetadata } from '@pierre/diffs';

import { parseSinglePatch } from './patchOrder';

const patch = [
  'diff --git a/client.ts b/client.ts',
  '--- a/client.ts',
  '+++ b/client.ts',
  '@@ -1,3 +1,5 @@',
  ' export async function search(query: string) {',
  "-  const response = await fetch('/search?q=' + query);",
  '+  // Encode the query so special characters survive.',
  "+  const url = '/search?q=' + encodeURIComponent(query);",
  '+  const response = await fetch(url);',
  '   return response.json();',
  ''
].join('\n');

function changeBlocks(diff: FileDiffMetadata): { deletions: number; additions: number }[] {
  return diff.hunks.flatMap((hunk) =>
    hunk.hunkContent.flatMap((content) =>
      content.type === 'change' ? [{ deletions: content.deletions, additions: content.additions }] : []
    )
  );
}

describe('patch order', () => {
  it('keeps every removed line of a block before its added lines', () => {
    expect(changeBlocks(parseSinglePatch(patch))).toEqual([{ deletions: 1, additions: 3 }]);
  });

  it('refuses a patch with more than one file', () => {
    expect(() => parseSinglePatch(`${patch}${patch.replaceAll('client.ts', 'other.ts')}`)).toThrow();
  });
});
