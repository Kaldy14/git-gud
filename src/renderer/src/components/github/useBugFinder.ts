import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BugFinderRequest, BugFinderResult } from '@shared/bugFinder';
import type { GitHubPullRequestLocator } from '@shared/types';

export function bugFinderQueryKey(locator: GitHubPullRequestLocator) {
  return [
    'bug-finder',
    locator.profileId,
    locator.owner,
    locator.repository,
    locator.number
  ] as const;
}

export function bugFinderQueryOptions(
  locator: GitHubPullRequestLocator,
  active = false,
  enabled = true
) {
  const target = {
    profileId: locator.profileId,
    owner: locator.owner,
    repository: locator.repository,
    number: locator.number
  };
  return {
    queryKey: bugFinderQueryKey(target),
    queryFn: () => window.api.bugFinder({ locator: target, action: 'get' }),
    staleTime: active ? 0 : 30_000,
    enabled,
    refetchInterval: (query: { state: { data?: BugFinderResult } }) =>
      query.state.data?.state.status === 'running' ? 1_000 : active ? 2_000 : false,
    refetchIntervalInBackground: false,
    retry: false
  };
}

export function useBugFinder(
  locator: GitHubPullRequestLocator,
  active = false,
  enabled = true
) {
  const client = useQueryClient();
  const target = {
    profileId: locator.profileId,
    owner: locator.owner,
    repository: locator.repository,
    number: locator.number
  };
  const key = bugFinderQueryKey(target);
  const query = useQuery(bugFinderQueryOptions(target, active, enabled));
  const mutation = useMutation({
    mutationKey: [...key, 'write'],
    mutationFn: (input: Omit<BugFinderRequest, 'locator'>) =>
      window.api.bugFinder({ ...input, locator: target }),
    onSuccess: (result) => client.setQueryData(key, result)
  });
  return { query, mutation, state: query.data?.state };
}
