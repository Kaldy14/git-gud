import { statSync } from 'node:fs';

export interface CachedStore<T extends Record<string, unknown>> {
  readonly path: string | undefined;
  readonly revision: number;
  get<K extends keyof T>(key: K): T[K];
  get<K extends keyof T>(key: K, defaultValue: T[K]): T[K];
  set<K extends keyof T>(key: K, value: T[K]): void;
  delete<K extends keyof T>(key: K): void;
  invalidate(): void;
}

type StoreLike<T extends Record<string, unknown>> = {
  get(key: string, defaultValue?: unknown): unknown;
  set(key: string, value: unknown): void;
  delete?: (key: string) => void;
  path?: string;
  store?: T;
};

/**
 * Wraps an `electron-store` instance with an in-memory snapshot cache validated
 * via `statSync` so repeated reads avoid synchronous `readFileSync` + `JSON.parse`
 * while still observing external disk edits immediately.
 */
export function createCachedStore<T extends Record<string, unknown>>(
  store: StoreLike<T>
): CachedStore<T> {
  const filePath = typeof store.path === 'string' && store.path.length > 0 ? store.path : undefined;

  // Unit tests frequently mock electron-store with a minimal in-memory object
  // that exposes no file path and mutates backing data directly between tests.
  if (!filePath) {
    let revision = 0;
    return {
      path: undefined,
      get revision() {
        return ++revision;
      },
      get<K extends keyof T>(key: K, defaultValue?: T[K]): T[K] {
        return (
          defaultValue === undefined
            ? store.get(key as string)
            : store.get(key as string, defaultValue)
        ) as T[K];
      },
      set<K extends keyof T>(key: K, value: T[K]): void {
        revision += 1;
        store.set(key as string, value);
      },
      delete<K extends keyof T>(key: K): void {
        revision += 1;
        store.delete?.(key as string);
      },
      invalidate(): void {
        revision += 1;
      }
    };
  }

  let snapshot: T | undefined;
  let snapshotSignature: string | undefined;
  let revision = 0;

  const ensureSnapshot = (): T => {
    const signature = readFileSignature(filePath);
    if (snapshot !== undefined && signature !== undefined && signature === snapshotSignature) {
      return snapshot;
    }

    snapshot = (store.store ?? {}) as T;
    snapshotSignature = readFileSignature(filePath);
    revision += 1;
    return snapshot;
  };

  return {
    path: filePath,
    get revision() {
      return revision;
    },
    get<K extends keyof T>(key: K, defaultValue?: T[K]): T[K] {
      const current = ensureSnapshot();
      const value = Object.prototype.hasOwnProperty.call(current, key) ? current[key] : undefined;
      return value === undefined ? (defaultValue as T[K]) : value;
    },
    set<K extends keyof T>(key: K, value: T[K]): void {
      store.set(key as string, value);
      if (snapshot !== undefined) {
        snapshot = { ...snapshot, [key]: value };
      }
      snapshotSignature = readFileSignature(filePath);
      revision += 1;
    },
    delete<K extends keyof T>(key: K): void {
      store.delete?.(key as string);
      snapshot = undefined;
      snapshotSignature = undefined;
      revision += 1;
    },
    invalidate(): void {
      snapshot = undefined;
      snapshotSignature = undefined;
      revision += 1;
    }
  };
}

function readFileSignature(filePath: string): string | undefined {
  try {
    const info = statSync(filePath, { bigint: true });
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 'missing';
    }

    return undefined;
  }
}
