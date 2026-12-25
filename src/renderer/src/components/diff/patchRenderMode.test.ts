import { describe, expect, it } from 'vitest';

import { patchRenderMode } from './patchRenderMode';

describe('patchRenderMode', () => {
  it('escalates with the number of patch lines', () => {
    expect(patchRenderMode('')).toBe('direct');
    expect(patchRenderMode('+line\n'.repeat(400))).toBe('direct');
    expect(patchRenderMode('+line\n'.repeat(401))).toBe('workers');
    expect(patchRenderMode('+line\n'.repeat(2000))).toBe('workers');
    expect(patchRenderMode('+line\n'.repeat(2001))).toBe('windowed');
  });
});
