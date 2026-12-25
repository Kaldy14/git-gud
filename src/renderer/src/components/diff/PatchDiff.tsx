import { useMemo } from 'react';
import { FileDiff, type PatchDiffProps } from '@pierre/diffs/react';

import { parseSinglePatch } from './patchOrder';

/** Pierre's own `PatchDiff` has no way to keep the patch's line order (see `PATCH_ORDER`). */
export function PatchDiff<LAnnotation = undefined>({ patch, ...props }: PatchDiffProps<LAnnotation, undefined>) {
  const fileDiff = useMemo(() => parseSinglePatch(patch), [patch]);
  return <FileDiff<LAnnotation> fileDiff={fileDiff} {...props} />;
}
