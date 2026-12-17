import { useMemo } from 'react';
import { queryOptions, useQueries } from '@tanstack/react-query';

import { MAX_GITHUB_TAG_RUN_BATCH } from '@shared/ipc';
import type { GitHubTagRun, GitHubTagRunsInput } from '@shared/types';

export type TagRunSource = Omit<GitHubTagRunsInput, 'tags'>;
type Tag = GitHubTagRunsInput['tags'][number];

type PendingTag = {
  tag: Tag;
  signal: AbortSignal;
  resolve: (runs: GitHubTagRun[]) => void;
  reject: (error: unknown) => void;
};

// Cache tags independently, but send one request for all misses in the viewport.
// The short delay also lets us drop tags scrolled past before starting gh.
export function createTagRunLoader(source: TagRunSource) {
  const pending: PendingTag[] = [];
  let scheduled = false;

  async function flush(): Promise<void> {
    // Keep at most one gh process active for this graph, even during a fast scroll.
    while (pending.length) {
      const batch = pending.splice(0, MAX_GITHUB_TAG_RUN_BATCH).filter((request) => {
        if (!request.signal.aborted) return true;
        request.resolve([]);
        return false;
      });
      if (!batch.length) continue;
      try {
        const results = await window.api.getGitHubTagRuns({ ...source, tags: batch.map(({ tag }) => tag) });
        batch.forEach((request, index) => request.resolve(results[index] ?? []));
      } catch (error) {
        batch.forEach((request) => request.reject(error));
      }
    }
    scheduled = false;
  }

  return (tag: Tag, signal: AbortSignal) => new Promise<GitHubTagRun[]>((resolve, reject) => {
    pending.push({ tag, signal, resolve, reject });
    if (!scheduled) {
      scheduled = true;
      setTimeout(() => void flush(), 150);
    }
  });
}

export function tagRunRefreshMs(runs: GitHubTagRun[] | undefined, updates: number): number {
  // A just-pushed tag may reach the graph before GitHub schedules its workflows.
  if (!runs?.length && updates < 2) return 30_000;
  if (runs?.some((run) => run.status !== 'completed' && run.status !== 'unknown')) return 15_000;
  return 10 * 60_000;
}

export function useGraphTagRuns(source: TagRunSource | undefined, tags: Tag[]) {
  const { profileId, owner, repository } = source ?? {};
  const load = useMemo(() => profileId && owner && repository
    ? createTagRunLoader({ profileId, owner, repository })
    : undefined, [profileId, owner, repository]);
  const queries = useQueries({
    queries: load ? tags.map((tag) => queryOptions({
      queryKey: ['github-tag-runs', profileId, owner, repository, tag.name, tag.sha],
      queryFn: ({ signal }) => load(tag, signal),
      retry: false,
      refetchOnWindowFocus: true,
      notifyOnChangeProps: ['data', 'isError'],
      gcTime: 30 * 60_000,
      staleTime: ({ state }) => tagRunRefreshMs(state.data, state.dataUpdateCount),
      refetchInterval: ({ state }) => state.status === 'error'
        ? 5 * 60_000
        : tagRunRefreshMs(state.data, state.dataUpdateCount),
      refetchIntervalInBackground: false
    })) : []
  });
  const results = new Map<string, GitHubTagRun[]>();
  queries.forEach(({ data, isError }, index) => {
    if (!isError && data?.length) results.set(tags[index].name, data);
  });
  return results;
}
