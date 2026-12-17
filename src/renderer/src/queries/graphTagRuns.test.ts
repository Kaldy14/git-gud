import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTagRunLoader, tagRunRefreshMs } from './graphTagRuns';

const source = { profileId: 'p', owner: 'owner', repository: 'repo' };
const tag = { name: 'v1', sha: 'a'.repeat(40) };
const passed = { name: 'Build', runNumber: 1, status: 'completed', conclusion: 'success' } as const;

describe('graph tag run loading', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('batches visible tags, dropping tags scrolled past and keeping results in order', async () => {
    vi.useFakeTimers();
    const getGitHubTagRuns = vi.fn().mockResolvedValue([[passed], []]);
    vi.stubGlobal('window', { api: { getGitHubTagRuns } });
    const load = createTagRunLoader(source);
    const { signal } = new AbortController();
    const other = { ...tag, name: 'v2' };
    const pending = Promise.all([load(tag, signal), load({ ...tag, name: 'v3' }, AbortSignal.abort()), load(other, signal)]);
    await vi.advanceTimersByTimeAsync(150);
    expect(await pending).toEqual([[passed], [], []]);
    expect(getGitHubTagRuns).toHaveBeenCalledExactlyOnceWith({ ...source, tags: [tag, other] });
  });

  it('uses small batches and allows another request after an error', async () => {
    vi.useFakeTimers();
    const getGitHubTagRuns = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([[passed]]);
    vi.stubGlobal('window', { api: { getGitHubTagRuns } });
    const load = createTagRunLoader(source);
    const { signal } = new AbortController();
    const pending = Promise.allSettled(Array.from({ length: 26 }, (_, i) => load({ ...tag, name: 'v' + i }, signal)));
    await vi.advanceTimersByTimeAsync(150);
    const results = await pending;
    expect(getGitHubTagRuns.mock.calls.map(([input]) => input.tags.length)).toEqual([25, 1]);
    expect(results[0].status).toBe('rejected');
    expect(results[25]).toEqual({ status: 'fulfilled', value: [passed] });
  });

  it('refreshes active workflows quickly and gives newly pushed tags one early recheck', () => {
    expect(tagRunRefreshMs([passed], 1)).toBe(600_000);
    expect(tagRunRefreshMs([{ ...passed, conclusion: 'failure' }], 1)).toBe(600_000);
    expect(tagRunRefreshMs([passed, { ...passed, status: 'in-progress' }], 3)).toBe(15_000);
    expect(tagRunRefreshMs([{ ...passed, status: 'queued' }], 1)).toBe(15_000);
    expect(tagRunRefreshMs([], 1)).toBe(30_000);
    expect(tagRunRefreshMs([], 2)).toBe(600_000);
  });
});
