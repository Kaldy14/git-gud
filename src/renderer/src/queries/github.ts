import { useQuery, type QueryClient } from '@tanstack/react-query';

import type {
  DashboardState,
  GitHubActionsRunFilters,
  GitHubActionsRuns,
  GitHubActionsRunsInput,
  GitHubOpenPullRequestsInput,
  GitHubWorkflowRunDetail,
  GitHubWorkflowRunFailureInput,
  GitHubPullRequestDetail,
  GitHubPullRequestInbox,
  GitHubPullRequestLocator,
  GitHubPullRequestReviewerCandidate,
  GitHubPullRequestSuggestions,
  GitHubPullRequestSummary,
  GitHubRepositorySummary,
  GitReviewPlan
} from '@shared/types';

const GITHUB_ACTIONS_REFETCH_INTERVAL_MS = 15_000;
const GITHUB_ACTIONS_FILTERED_REFETCH_INTERVAL_MS = 60_000;
const GITHUB_ACTIONS_BACKGROUND_MONITOR_INTERVAL_MS = 5 * 60_000;
const GITHUB_PULL_REQUEST_INTERACTIVE_REFETCH_INTERVAL_MS = 15_000;
const GITHUB_OPEN_PULL_REQUESTS_REFETCH_INTERVAL_MS = 60_000;
const GITHUB_WORKFLOW_RUN_FAILED_LOG_GC_TIME_MS = 30 * 60_000;

export type GitHubPollingMode = 'interactive' | 'background-monitor';

export const dashboardsQueryKey = (
  profileId: string
): readonly ['dashboards', string] => ['dashboards', profileId];

export const gitHubRepositoriesQueryKey = (
  profileId: string
): readonly ['github-repositories', string] => ['github-repositories', profileId];

export const gitHubActionsRunsQueryKey = (
  input: GitHubActionsRunsInput
): readonly [
  'github-actions-runs',
  string,
  string,
  string,
  number,
  string,
  string,
  boolean,
  boolean
] => [
  'github-actions-runs',
  input.profileId,
  input.owner,
  input.repository,
  input.limit,
  input.view,
  input.filters.branches.join('\n'),
  input.filters.includeTags,
  input.filters.includeMyPullRequests
];

export const gitHubWorkflowRunDetailQueryKey = (
  input: GitHubWorkflowRunFailureInput
): readonly ['github-workflow-run-detail', string, string, string, number] => [
  'github-workflow-run-detail',
  input.profileId,
  input.owner,
  input.repository,
  input.runId
];

export const gitHubWorkflowRunFailedLogQueryKey = (
  input: GitHubWorkflowRunFailureInput
): readonly ['github-workflow-run-failed-log', string, string, string, number] => [
  'github-workflow-run-failed-log',
  input.profileId,
  input.owner,
  input.repository,
  input.runId
];

export const gitHubWorkflowRunFailedLogQueryOptions = (
  input: GitHubWorkflowRunFailureInput
) => ({
  queryKey: gitHubWorkflowRunFailedLogQueryKey(input),
  queryFn: (): Promise<string> => window.api.getGitHubWorkflowRunFailedLog(input),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: GITHUB_WORKFLOW_RUN_FAILED_LOG_GC_TIME_MS,
  retry: false
});

export async function prefetchGitHubWorkflowRunFailedLog(
  queryClient: QueryClient,
  input: GitHubWorkflowRunFailureInput
): Promise<void> {
  await queryClient.prefetchQuery(gitHubWorkflowRunFailedLogQueryOptions(input));
}

export const gitHubPullRequestInboxQueryKey = (
  profileId: string
): readonly ['github-pull-request-inbox', string] => ['github-pull-request-inbox', profileId];

/** Without a repository, the prefix of every open pull request list of the profile. */
export const gitHubOpenPullRequestsQueryKey = (
  profileId: string,
  ...repository: [owner: string, repository: string] | []
): readonly string[] => ['github-open-pull-requests', profileId, ...repository];

export const gitHubPullRequestDetailQueryKey = (
  locator: GitHubPullRequestLocator
): readonly ['github-pull-request-detail', string, string, string, number] => [
  'github-pull-request-detail',
  locator.profileId,
  locator.owner,
  locator.repository,
  locator.number
];

export const gitHubPullRequestReviewerCandidatesQueryKey = (
  locator: GitHubPullRequestLocator
): readonly ['github-pull-request-reviewer-candidates', string, string, string, number] => [
  'github-pull-request-reviewer-candidates',
  locator.profileId,
  locator.owner,
  locator.repository,
  locator.number
];

export const gitHubPullRequestDetailQueryOptions = (
  locator: GitHubPullRequestLocator
) => ({
  queryKey: gitHubPullRequestDetailQueryKey(locator),
  queryFn: async (): Promise<GitHubPullRequestDetail> =>
    window.api.getGitHubPullRequestDetail(locator),
  staleTime: 15_000
});

// Cached for good, so the key names the whole revision: a retargeted pull request keeps its head but
// changes its base, and with it the patches.
export const gitHubPullRequestReviewPlanQueryKey = (
  locator: GitHubPullRequestLocator,
  headSha: string,
  baseSha: string
): readonly ['github-pull-request-review-plan', string, string, string, number, string, string] => [
  'github-pull-request-review-plan',
  locator.profileId,
  locator.owner,
  locator.repository,
  locator.number,
  headSha,
  baseSha
];

export async function refreshGitHubPullRequestInboxAfterMerge(
  queryClient: QueryClient,
  locator: GitHubPullRequestLocator
): Promise<void> {
  const queryKey = gitHubPullRequestInboxQueryKey(locator.profileId);
  const openQueryKey = gitHubOpenPullRequestsQueryKey(locator.profileId);
  const isNotMerged = (pullRequest: GitHubPullRequestSummary): boolean =>
    pullRequest.owner !== locator.owner ||
    pullRequest.repository !== locator.repository ||
    pullRequest.number !== locator.number;

  // The graph is off screen here: drop its label now, and reload the list when the graph comes back.
  queryClient.setQueriesData<GitHubPullRequestSummary[]>({ queryKey: openQueryKey }, (current) => current?.filter(isNotMerged));
  void queryClient.invalidateQueries({ queryKey: openQueryKey });

  await queryClient.refetchQueries({ queryKey, type: 'all' });
  queryClient.setQueryData<GitHubPullRequestInbox>(queryKey, (current) =>
    current ? { ...current, pullRequests: current.pullRequests.filter(isNotMerged) } : current
  );
}

export function useDashboards(profileId: string | undefined) {
  return useQuery({
    queryKey: profileId ? dashboardsQueryKey(profileId) : ['dashboards', 'none'],
    queryFn: async (): Promise<DashboardState> => {
      if (!profileId) {
        throw new Error('A dashboard profile scope is required.');
      }
      return window.api.getDashboards(profileId);
    },
    enabled: Boolean(profileId),
    staleTime: Number.POSITIVE_INFINITY
  });
}

export function useGitHubRepositories(profileId: string | undefined) {
  return useQuery({
    queryKey: profileId
      ? gitHubRepositoriesQueryKey(profileId)
      : ['github-repositories', 'none'],
    queryFn: async (): Promise<GitHubRepositorySummary[]> => {
      if (!profileId) {
        throw new Error('A connected GitHub profile is required.');
      }
      return window.api.getGitHubRepositories(profileId);
    },
    enabled: Boolean(profileId),
    staleTime: 5 * 60_000
  });
}

export function useGitHubActionsRuns(input: GitHubActionsRunsInput | undefined) {
  return useQuery(gitHubActionsRunsQueryOptions(input));
}

export function useGitHubWorkflowRunDetail(input: GitHubWorkflowRunFailureInput) {
  return useQuery({
    queryKey: gitHubWorkflowRunDetailQueryKey(input),
    queryFn: (): Promise<GitHubWorkflowRunDetail> =>
      window.api.getGitHubWorkflowRunDetail(input),
    staleTime: 5_000,
    refetchInterval: (query) =>
      query.state.data?.jobs.some((job) => job.status !== 'completed')
        ? GITHUB_ACTIONS_REFETCH_INTERVAL_MS
        : false
  });
}

export function gitHubActionsRunsQueryOptions(
  input: GitHubActionsRunsInput | undefined,
  pollingMode: GitHubPollingMode = 'interactive'
) {
  return {
    queryKey: input
      ? gitHubActionsRunsQueryKey(input)
      : ['github-actions-runs', 'none', 'none', 'none', 0, 'runs', '', false, false],
    queryFn: async (): Promise<GitHubActionsRuns> => {
      if (!input) {
        throw new Error('A GitHub Actions tile configuration is required.');
      }
      return window.api.getGitHubActionsRuns(input);
    },
    enabled: Boolean(input),
    staleTime: 5_000,
    refetchIntervalInBackground: true,
    refetchInterval: input
      ? pollingMode === 'background-monitor'
        ? GITHUB_ACTIONS_BACKGROUND_MONITOR_INTERVAL_MS
        : gitHubActionsRunsRefetchInterval(input.filters)
      : GITHUB_ACTIONS_REFETCH_INTERVAL_MS
  };
}

export function gitHubActionsRunsRefetchInterval(
  filters: GitHubActionsRunFilters
): number {
  return filters.branches.length > 0 ||
    filters.includeTags ||
    filters.includeMyPullRequests
    ? GITHUB_ACTIONS_FILTERED_REFETCH_INTERVAL_MS
    : GITHUB_ACTIONS_REFETCH_INTERVAL_MS;
}

export function useGitHubPullRequestInbox(
  profileId: string | undefined,
  pollingMode: GitHubPollingMode = 'interactive'
) {
  return useQuery(gitHubPullRequestInboxQueryOptions(profileId, pollingMode));
}

/** Every open pull request of a repository, also the ones the inbox leaves out because they are not yours to act on. */
export function useGitHubOpenPullRequests(input: GitHubOpenPullRequestsInput | undefined) {
  return useQuery({
    queryKey: input
      ? gitHubOpenPullRequestsQueryKey(input.profileId, input.owner, input.repository)
      : gitHubOpenPullRequestsQueryKey('none'),
    queryFn: async (): Promise<GitHubPullRequestSummary[]> => {
      if (!input) {
        throw new Error('A GitHub repository is required.');
      }
      return window.api.getGitHubOpenPullRequests(input);
    },
    enabled: Boolean(input),
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    refetchInterval: GITHUB_OPEN_PULL_REQUESTS_REFETCH_INTERVAL_MS
  });
}

export function gitHubPullRequestInboxQueryOptions(
  profileId: string | undefined,
  pollingMode: GitHubPollingMode = 'interactive'
) {
  return {
    queryKey: profileId
      ? gitHubPullRequestInboxQueryKey(profileId)
      : ['github-pull-request-inbox', 'none'],
    queryFn: async (): Promise<GitHubPullRequestInbox> => {
      if (!profileId) {
        throw new Error('A connected GitHub profile is required.');
      }
      return window.api.getGitHubPullRequestInbox(profileId);
    },
    enabled: Boolean(profileId),
    staleTime: 30_000,
    refetchOnWindowFocus: 'always' as const,
    refetchIntervalInBackground: false,
    refetchInterval: gitHubPullRequestInboxRefetchInterval(pollingMode)
  };
}

/** Checked only while the inbox is open, on the inbox's own cadence. */
export function useGitHubPullRequestSuggestions(profileId: string | undefined, isInboxOpen: boolean) {
  return useQuery({
    queryKey: ['github-pull-request-suggestions', profileId ?? 'none'],
    queryFn: (): Promise<GitHubPullRequestSuggestions> => {
      if (!profileId) {
        throw new Error('A connected GitHub profile is required.');
      }
      return window.api.getGitHubPullRequestSuggestions(profileId);
    },
    enabled: Boolean(profileId) && isInboxOpen,
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    refetchIntervalInBackground: false,
    refetchInterval: GITHUB_PULL_REQUEST_INTERACTIVE_REFETCH_INTERVAL_MS
  });
}

export function gitHubPullRequestInboxRefetchInterval(
  pollingMode: GitHubPollingMode
): number {
  return pollingMode === 'background-monitor'
    ? GITHUB_ACTIONS_BACKGROUND_MONITOR_INTERVAL_MS
    : GITHUB_PULL_REQUEST_INTERACTIVE_REFETCH_INTERVAL_MS;
}

export function useGitHubPullRequestDetail(locator: GitHubPullRequestLocator | undefined) {
  return useQuery({
    queryKey: locator
      ? gitHubPullRequestDetailQueryKey(locator)
      : ['github-pull-request-detail', 'none', 'none', 'none', 0],
    queryFn: async (): Promise<GitHubPullRequestDetail> => {
      if (!locator) {
        throw new Error('A pull request is required.');
      }
      return window.api.getGitHubPullRequestDetail(locator);
    },
    enabled: Boolean(locator),
    staleTime: 15_000
  });
}

/** Images of the pull request's repository, which load after the detail that names them. */
export function useGitHubPullRequestImages(locator: GitHubPullRequestLocator, sources: string[] | undefined) {
  return useQuery({
    queryKey: ['github-pull-request-images', locator.profileId, locator.owner, locator.repository, locator.number, sources],
    queryFn: () => window.api.getGitHubPullRequestImages(locator, sources ?? []),
    enabled: Boolean(sources?.length),
    staleTime: 5 * 60_000
  });
}

export function useGitHubPullRequestReviewerCandidates(
  locator: GitHubPullRequestLocator,
  enabled: boolean
) {
  return useQuery({
    queryKey: gitHubPullRequestReviewerCandidatesQueryKey(locator),
    queryFn: (): Promise<GitHubPullRequestReviewerCandidate[]> =>
      window.api.getGitHubPullRequestReviewerCandidates(locator),
    enabled,
    staleTime: 60_000
  });
}

export function useGitHubPullRequestReviewPlan(
  locator: GitHubPullRequestLocator | undefined,
  headSha: string | undefined,
  baseSha: string | undefined
) {
  return useQuery({
    queryKey: locator && headSha && baseSha
      ? gitHubPullRequestReviewPlanQueryKey(locator, headSha, baseSha)
      : ['github-pull-request-review-plan', 'none', 'none', 'none', 0, 'none', 'none'],
    queryFn: async (): Promise<GitReviewPlan> => {
      if (!locator || !headSha || !baseSha) {
        throw new Error('A pull request revision is required.');
      }
      return window.api.getGitHubPullRequestReviewPlan(locator, headSha, baseSha);
    },
    enabled: Boolean(locator && headSha && baseSha),
    staleTime: Number.POSITIVE_INFINITY
  });
}
