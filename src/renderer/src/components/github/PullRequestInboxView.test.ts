import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { GitHubPullRequestSummary } from '@shared/types';

import { PullRequestGuideIndicator } from './PullRequestGuideIndicator';
import { pullRequestGuideQueryOptions } from './tour/pullRequestTourQuery';
import { PullRequestInboxView } from './PullRequestInboxView';
import { bugFinderQueryOptions } from './useBugFinder';
import { resolvePullRequestGroupExpansion } from './pullRequestInboxGroups';
import {
  hasPullRequestMergeConflicts,
  pullRequestStatus
} from './pullRequestInboxStatus';
import {
  loadDismissedPullRequestSuggestionIds,
  saveDismissedPullRequestSuggestionIds
} from './pullRequestSuggestions';

describe('pull request inbox group expansion', () => {
  it('expands populated groups and collapses empty groups by default', () => {
    expect(resolvePullRequestGroupExpansion(undefined, 2)).toBe(true);
    expect(resolvePullRequestGroupExpansion(undefined, 0)).toBe(false);
  });

  it('preserves an explicit user expansion choice', () => {
    expect(resolvePullRequestGroupExpansion(false, 2)).toBe(false);
    expect(resolvePullRequestGroupExpansion(true, 0)).toBe(true);
  });
});

describe('pull request creation suggestions', () => {
  it('renders a recently pushed branch as an external quick-create link', () => {
    const markup = renderToStaticMarkup(
      createElement(PullRequestInboxView, {
        profile: {
          id: 'profile-1',
          name: 'Work',
          email: 'developer@example.com',
          avatarColor: '#45b8ac',
          ghConfigDir: '/tmp/gh',
          githubLogin: 'developer'
        },
        inbox: {
          profileId: 'profile-1',
          viewerLogin: 'developer',
          host: 'github.com',
          pullRequests: [],
          loadedAt: new Date().toISOString()
        },
        suggestions: {
          suggestions: [{
            id: 'acme/widgets:feature/recent-work',
            owner: 'acme',
            repository: 'widgets',
            branch: 'feature/recent-work',
            defaultBranch: 'main',
            headSha: 'head-sha',
            pushedAt: new Date().toISOString(),
            compareUrl: 'https://github.com/acme/widgets/compare/main...feature%2Frecent-work?quick_pull=1'
          }]
        },
        isLoading: false,
        isRefreshing: false,
        onRefresh: () => undefined,
        onClose: () => undefined,
        onOpenProfileSettings: () => undefined,
        onSelectPullRequest: () => undefined
      })
    );

    expect(markup).toContain('Recently pushed branches');
    expect(markup).toContain('feature/recent-work');
    expect(markup).toContain('Compare &amp; create pull request');
    expect(markup).toContain('href="https://github.com/acme/widgets/compare/main...feature%2Frecent-work?quick_pull=1"');
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain(
      'aria-label="Dismiss pull request suggestion for feature/recent-work"'
    );
  });

  it('persists dismissed suggestions per GitHub profile', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    };

    saveDismissedPullRequestSuggestionIds(
      storage,
      'work/profile',
      new Set(['acme/widgets:feature/recent-work'])
    );

    expect(loadDismissedPullRequestSuggestionIds(storage, 'work/profile')).toEqual(
      new Set(['acme/widgets:feature/recent-work'])
    );
    expect(loadDismissedPullRequestSuggestionIds(storage, 'personal')).toEqual(new Set());
  });

  it('ignores malformed dismissed suggestion state', () => {
    const storage = {
      getItem: () => '{not json'
    };

    expect(loadDismissedPullRequestSuggestionIds(storage, 'profile-1')).toEqual(new Set());
  });
});

describe('pull request inbox status', () => {
  it('recognizes either GitHub conflict signal', () => {
    expect(
      hasPullRequestMergeConflicts(
        pullRequestSummary({ mergeable: 'conflicting', mergeState: 'unknown' })
      )
    ).toBe(true);
    expect(
      hasPullRequestMergeConflicts(
        pullRequestSummary({ mergeable: 'unknown', mergeState: 'dirty' })
      )
    ).toBe(true);
    expect(hasPullRequestMergeConflicts(pullRequestSummary({}))).toBe(false);
  });

  it('shows GitHub merge conflicts even when the viewer was requested for review', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          category: 'needs-your-review',
          mergeState: 'dirty',
          mergeable: 'conflicting'
        })
      )
    ).toEqual({
      label: 'Merge conflicts',
      tone: 'danger',
      icon: 'conflict'
    });
  });

  it('does not let a draft label hide merge conflicts', () => {
    expect(
      pullRequestStatus(pullRequestSummary({ isDraft: true, mergeable: 'conflicting' }))
    ).toMatchObject({ label: 'Merge conflicts', tone: 'danger' });
  });

  it('shows failing checks before approval state', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          reviewDecision: 'approved',
          checks: {
            state: 'failure',
            total: 3,
            passed: 2,
            failed: 1,
            pending: 0
          }
        })
      )
    ).toEqual({
      label: 'Checks failing',
      tone: 'danger',
      icon: 'failing'
    });
  });

  it('shows branch-rule readiness when the pull request is otherwise healthy', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          reviewDecision: 'approved'
        })
      )
    ).toEqual({
      label: 'Ready to merge',
      tone: 'success',
      icon: 'check'
    });
  });

  it('uses clean merge state when GitHub omits the aggregate review decision', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          reviewDecision: 'unknown',
          reviewers: [{
            author: 'teammate',
            authorAvatarUrl: 'https://avatars.example/teammate',
            state: 'approved'
          }]
        })
      )
    ).toEqual({
      label: 'Ready to merge',
      tone: 'success',
      icon: 'check'
    });
  });

  it('shows an outstanding requested reviewer as pending', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          reviewDecision: 'unknown',
          mergeState: 'blocked',
          reviewers: [{
            author: 'teammate',
            state: 'pending'
          }]
        })
      )
    ).toEqual({
      label: 'Awaiting review',
      tone: 'pending',
      icon: 'review'
    });
  });

  it('surfaces a colleague request for changes without relying on reviewDecision', () => {
    expect(
      pullRequestStatus(
        pullRequestSummary({
          reviewDecision: 'unknown',
          reviewers: [{
            author: 'teammate',
            state: 'changes-requested'
          }]
        })
      )
    ).toEqual({
      label: 'Changes requested',
      tone: 'danger',
      icon: 'changes'
    });
  });

  it('polls PR guide and bug-finder queries only when running or actively viewed', () => {
    const locator = {
      profileId: 'profile-1',
      owner: 'acme',
      repository: 'widgets',
      number: 42
    };
    const guideIdle = pullRequestGuideQueryOptions(locator, false, true);
    expect(guideIdle.refetchIntervalInBackground).toBe(false);
    expect(guideIdle.refetchInterval({ state: { data: { tour: null, running: false } } })).toBe(false);
    expect(guideIdle.refetchInterval({ state: { data: { tour: null, running: true } } })).toBe(3_000);
    expect(pullRequestGuideQueryOptions(locator, true, true).refetchInterval({ state: { data: { tour: null, running: false } } })).toBe(3_000);

    const bugInbox = bugFinderQueryOptions(locator, false, true);
    expect(bugInbox.refetchIntervalInBackground).toBe(false);
    expect(bugInbox.refetchInterval({ state: { data: { state: { status: 'idle', findings: [] } } } })).toBe(false);
    expect(bugInbox.refetchInterval({ state: { data: { state: { status: 'ready', findings: [] } } } })).toBe(false);
    expect(bugInbox.refetchInterval({ state: { data: { state: { status: 'running', findings: [] } } } })).toBe(1_000);

    const bugActive = bugFinderQueryOptions(locator, true, true);
    expect(bugActive.refetchInterval({ state: { data: { state: { status: 'ready', findings: [] } } } })).toBe(2_000);
    expect(bugActive.refetchInterval({ state: { data: { state: { status: 'running', findings: [] } } } })).toBe(1_000);
    expect(PullRequestGuideIndicator).toBeTypeOf('function');
  });
});

function pullRequestSummary(
  overrides: Partial<GitHubPullRequestSummary>
): GitHubPullRequestSummary {
  return {
    profileId: 'profile-1',
    id: 'pull-request-1',
    owner: 'acme',
    repository: 'widgets',
    number: 42,
    title: 'Use live GitHub data',
    url: 'https://github.com/acme/widgets/pull/42',
    author: 'developer',
    authorAvatarUrl: 'https://avatars.example/developer',
    updatedAt: '2026-07-23T10:00:00Z',
    category: 'waiting',
    isDraft: false,
    reviewDecision: 'review-required',
    mergeState: 'clean',
    mergeable: 'mergeable',
    canMerge: true,
    reviewers: [],
    comments: 5,
    changedFiles: 1,
    additions: 1,
    deletions: 1,
    headRefName: 'feature/live-data',
    baseRefName: 'main',
    checks: {
      state: 'success',
      total: 3,
      passed: 3,
      failed: 0,
      pending: 0
    },
    ...overrides
  };
}
