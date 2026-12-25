import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import type {
  GitHubPullRequestInbox,
  GitHubPullRequestSummary
} from '@shared/types';

import {
  gitHubActionsRunsQueryKey,
  gitHubActionsRunsQueryOptions,
  gitHubActionsRunsRefetchInterval,
  gitHubOpenPullRequestsQueryKey,
  gitHubWorkflowRunFailedLogQueryKey,
  gitHubWorkflowRunFailedLogQueryOptions,
  gitHubPullRequestInboxRefetchInterval,
  gitHubPullRequestInboxQueryOptions,
  gitHubPullRequestInboxQueryKey,
  gitHubPullRequestReviewPlanQueryKey,
  prefetchGitHubWorkflowRunFailedLog,
  refreshGitHubPullRequestInboxAfterMerge
} from './github';

describe('GitHub Actions run queries', () => {
  it('uses the complete tile filter configuration in the cache key', () => {
    expect(
      gitHubActionsRunsQueryKey({
        profileId: 'profile',
        owner: 'owner',
        repository: 'repository',
        limit: 10,
        view: 'pull-requests',
        filters: {
          branches: ['main', 'release/next'],
          includeTags: true,
          includeMyPullRequests: true
        }
      })
    ).toEqual([
      'github-actions-runs',
      'profile',
      'owner',
      'repository',
      10,
      'pull-requests',
      'main\nrelease/next',
      true,
      true
    ]);
  });

  it('polls filtered tiles less aggressively than unfiltered tiles', () => {
    expect(
      gitHubActionsRunsRefetchInterval({
        branches: [],
        includeTags: false,
        includeMyPullRequests: false
      })
    ).toBe(15_000);
    expect(
      gitHubActionsRunsRefetchInterval({
        branches: ['main'],
        includeTags: true,
        includeMyPullRequests: true
      })
    ).toBe(60_000);
  });

  it('slows hidden dashboard monitoring without changing interactive polling', () => {
    const input = {
      profileId: 'profile',
      owner: 'owner',
      repository: 'repository',
      limit: 10,
      view: 'runs' as const,
      filters: {
        branches: ['main'],
        includeTags: false,
        includeMyPullRequests: false
      }
    };

    expect(gitHubActionsRunsQueryOptions(input).refetchInterval).toBe(60_000);
    expect(
      gitHubActionsRunsQueryOptions(input, 'background-monitor').refetchInterval
    ).toBe(5 * 60_000);
    expect(gitHubPullRequestInboxRefetchInterval('interactive')).toBe(15_000);
    expect(gitHubPullRequestInboxRefetchInterval('background-monitor')).toBe(5 * 60_000);
  });

  it('refreshes the active pull request workspace on focus without polling hidden windows', () => {
    const options = gitHubPullRequestInboxQueryOptions('profile');

    expect(options.refetchOnWindowFocus).toBe('always');
    expect(options.refetchIntervalInBackground).toBe(false);
    expect(options.refetchInterval).toBe(15_000);
  });
});

describe('GitHub workflow run failed-log queries', () => {
  const input = {
    profileId: 'profile',
    owner: 'owner',
    repository: 'repository',
    runId: 42
  };

  it('keys failed logs by profile, repository, and run', () => {
    expect(gitHubWorkflowRunFailedLogQueryKey(input)).toEqual([
      'github-workflow-run-failed-log',
      'profile',
      'owner',
      'repository',
      42
    ]);
  });

  it('reuses the prefetched failed log when the action loads it', async () => {
    const queryClient = new QueryClient();
    const getGitHubWorkflowRunFailedLog = vi.fn(async () => 'Build failed');
    vi.stubGlobal('window', {
      api: { getGitHubWorkflowRunFailedLog }
    });

    try {
      await prefetchGitHubWorkflowRunFailedLog(queryClient, input);

      await expect(
        queryClient.fetchQuery(gitHubWorkflowRunFailedLogQueryOptions(input))
      ).resolves.toBe('Build failed');
      expect(getGitHubWorkflowRunFailedLog).toHaveBeenCalledOnce();
    } finally {
      queryClient.clear();
      vi.unstubAllGlobals();
    }
  });

  it('retries on demand after a background prefetch fails', async () => {
    const queryClient = new QueryClient();
    const getGitHubWorkflowRunFailedLog = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('GitHub unavailable'))
      .mockResolvedValueOnce('Build failed');
    vi.stubGlobal('window', {
      api: { getGitHubWorkflowRunFailedLog }
    });

    try {
      await prefetchGitHubWorkflowRunFailedLog(queryClient, input);

      await expect(
        queryClient.fetchQuery(gitHubWorkflowRunFailedLogQueryOptions(input))
      ).resolves.toBe('Build failed');
      expect(getGitHubWorkflowRunFailedLog).toHaveBeenCalledTimes(2);
    } finally {
      queryClient.clear();
      vi.unstubAllGlobals();
    }
  });
});

describe('GitHub pull request inbox refresh', () => {
  it('refetches the inbox and removes the merged pull request from a stale response', async () => {
    const queryClient = new QueryClient();
    const queryKey = gitHubPullRequestInboxQueryKey('profile');
    const queryFn = vi.fn(async () => inbox([pullRequest(1), pullRequest(2), pullRequest(3)], 'fresh'));
    queryClient.setQueryDefaults(queryKey, { queryFn });
    queryClient.setQueryData(queryKey, inbox([pullRequest(1), pullRequest(2)], 'cached'));

    await refreshGitHubPullRequestInboxAfterMerge(queryClient, {
      profileId: 'profile',
      owner: 'owner',
      repository: 'repository',
      number: 1
    });

    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData<GitHubPullRequestInbox>(queryKey)).toEqual(
      inbox([pullRequest(2), pullRequest(3)], 'fresh')
    );
    queryClient.clear();
  });
});

describe('open pull requests after a merge', () => {
  it('drops the merged one from the graph at once and marks the list for a reload', async () => {
    const queryClient = new QueryClient();
    // The graph names the repository as the remote URL does, in lower case.
    const queryKey = gitHubOpenPullRequestsQueryKey('profile', 'owner', 'repository');
    const otherKey = gitHubOpenPullRequestsQueryKey('other-profile', 'owner', 'repository');
    const merged = { ...pullRequest(1), owner: 'Owner' };
    queryClient.setQueryData(queryKey, [merged, pullRequest(2)]);
    queryClient.setQueryData(otherKey, [merged]);

    await refreshGitHubPullRequestInboxAfterMerge(queryClient, {
      profileId: 'profile', owner: 'Owner', repository: 'repository', number: 1
    });

    expect(queryClient.getQueryData(queryKey)).toEqual([pullRequest(2)]);
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(otherKey)).toEqual([merged]);
    queryClient.clear();
  });
});

describe('GitHub pull request review plan queries', () => {
  it('keys background context by pull request revision', () => {
    const locator = {
      profileId: 'profile',
      owner: 'owner',
      repository: 'repository',
      number: 42
    };

    expect(gitHubPullRequestReviewPlanQueryKey(locator, 'head-sha', 'base-sha')).toEqual([
      'github-pull-request-review-plan',
      'profile',
      'owner',
      'repository',
      42,
      'head-sha',
      'base-sha'
    ]);
  });
});

function inbox(
  pullRequests: GitHubPullRequestSummary[],
  loadedAt: string
): GitHubPullRequestInbox {
  return {
    profileId: 'profile',
    viewerLogin: 'viewer',
    host: 'github.com',
    pullRequests,
    suggestions: [],
    loadedAt
  };
}

function pullRequest(number: number): GitHubPullRequestSummary {
  return {
    profileId: 'profile',
    owner: 'owner',
    repository: 'repository',
    number,
    id: `pr-${number}`,
    title: `Pull request ${number}`,
    url: `https://github.com/owner/repository/pull/${number}`,
    author: 'author',
    updatedAt: '2026-07-25T10:00:00.000Z',
    category: 'ready-to-merge',
    isDraft: false,
    reviewDecision: 'approved',
    mergeState: 'clean',
    mergeable: 'mergeable',
    canMerge: true,
    reviewers: [],
    comments: 0,
    changedFiles: 1,
    additions: 1,
    deletions: 0,
    headRefName: `feature-${number}`,
    baseRefName: 'main',
    checks: {
      state: 'success',
      total: 1,
      passed: 1,
      failed: 0,
      pending: 0
    }
  };
}
