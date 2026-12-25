/**
 * How a patch gets on screen. Colouring takes about a millisecond per line and mounting is not free either:
 * - `direct` colours on the main thread, so a short diff appears finished.
 * - `workers` shows plain lines at once and colours them when the worker pool is done.
 * - `windowed` also mounts only the lines near the viewport.
 */
export type PatchRenderMode = 'direct' | 'workers' | 'windowed';

const WORKER_LINE_COUNT = 400;
const WINDOWED_LINE_COUNT = 2000;

export function patchRenderMode(patch: string): PatchRenderMode {
  let lineCount = 0;

  for (let index = patch.indexOf('\n'); index !== -1; index = patch.indexOf('\n', index + 1)) {
    lineCount += 1;
    if (lineCount > WINDOWED_LINE_COUNT) return 'windowed';
  }

  return lineCount > WORKER_LINE_COUNT ? 'workers' : 'direct';
}
