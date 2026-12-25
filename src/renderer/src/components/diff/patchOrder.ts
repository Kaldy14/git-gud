import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs';

/**
 * Keeps each block as Git writes it: removed lines first, then added lines. By default Pierre moves
 * similar lines next to each other, and a range selected over that order can run backwards for
 * GitHub's review comment API. Pass this to every Pierre parse call.
 */
export const PATCH_ORDER = { disableLineMatching: true } as const;

/** Parses a patch that holds exactly one file. */
export function parseSinglePatch(patch: string): FileDiffMetadata {
  const files = parsePatchFiles(patch, PATCH_ORDER).flatMap((entry) => entry.files);
  if (files.length !== 1) throw new Error(`Expected a patch with one file, got ${files.length}.`);
  return files[0]!;
}
