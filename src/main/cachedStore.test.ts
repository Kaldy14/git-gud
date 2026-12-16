import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Store from 'electron-store';
import { describe, expect, it, vi } from 'vitest';

import { createCachedStore } from './cachedStore';

type SampleStore = {
  count: number;
  label?: string;
};

describe('createCachedStore', () => {
  it('caches reads in memory until writes or external file edits occur', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'git-gud-cached-store-'));

    try {
      const raw = new Store<SampleStore>({
        name: 'sample',
        cwd: dir,
        defaults: { count: 1 }
      });
      const storeGetterSpy = vi.spyOn(raw, 'store', 'get');
      const cached = createCachedStore(raw);

      expect(cached.get('count')).toBe(1);
      expect(cached.get('count')).toBe(1);
      expect(cached.get('label', 'fallback')).toBe('fallback');
      expect(storeGetterSpy).toHaveBeenCalledTimes(1);

      cached.set('count', 2);
      cached.set('label', 'updated');
      expect(cached.get('count')).toBe(2);
      expect(cached.get('label')).toBe('updated');
      expect(storeGetterSpy).toHaveBeenCalledTimes(3); // 1 initial read + 2 internal reads inside conf.set

      // Subsequent reads still hit cache without touching raw.store
      const readsBefore = storeGetterSpy.mock.calls.length;
      expect(cached.get('count')).toBe(2);
      expect(cached.get('label')).toBe('updated');
      expect(storeGetterSpy).toHaveBeenCalledTimes(readsBefore);

      // External disk edit is picked up immediately
      await writeFile(raw.path, JSON.stringify({ count: 99, label: 'external' }), 'utf8');
      expect(cached.get('count')).toBe(99);
      expect(cached.get('label')).toBe('external');

      // Delete removes key and updates subsequent reads
      cached.delete('label');
      expect(cached.get('label')).toBeUndefined();
      expect(cached.get('count')).toBe(99);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('delegates directly when wrapping a pathless mock store', () => {
    const backing = { count: 1 };
    const cached = createCachedStore<SampleStore>({
      get: () => backing.count as never,
      set: (_key, value) => {
        backing.count = value as number;
      }
    });

    expect(cached.get('count')).toBe(1);
    backing.count = 42;
    expect(cached.get('count')).toBe(42);
    cached.set('count', 7);
    expect(backing.count).toBe(7);
  });
});
