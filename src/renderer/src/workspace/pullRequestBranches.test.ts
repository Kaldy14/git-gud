import { describe, expect, it } from 'vitest';

import type {
  GitBranchRef,
  GitHubPullRequestSummary,
  GitRemote,
  GitRemoteBranchRef
} from '@shared/types';

import {
  combineOpenPullRequests,
  gitHubTagRepository,
  indexPullRequestsByBranch,
  indexPullRequestsBySha,
  repositoryMatchesGitHubRepository,
  repositoryMatchesPullRequest
} from './pullRequestBranches';

describe('tag workflow repository', () => {
  it('matches the push host to the connected profile and accepts SSH and HTTPS', () => {
    const remote = { name: 'origin', fetchUrl: 'git@github.com:Acme/Widgets.git' };
    expect(gitHubTagRepository(remote)).toEqual({ owner: 'acme', repository: 'widgets' });
    const fork = { ...remote, pushUrl: 'https://code.example.org/team/widgets.git' };
    expect(gitHubTagRepository(fork)).toBeUndefined();
    expect(gitHubTagRepository(fork, 'code.example.org')).toEqual({ owner: 'team', repository: 'widgets' });
    expect(gitHubTagRepository(undefined)).toBeUndefined();
  });
});

describe('pull request branch matching', () => {
  it('matches a local branch only within the repository identified by its remotes', () => {
    const matches = indexPullRequestsByBranch(
      [
        pullRequest('acme', 'widgets', 'feature/menu', 42),
        pullRequest('other', 'project', 'feature/menu', 7)
      ],
      sources({
        localBranches: [localBranch('feature/menu', 'sha-42')],
        remotes: [{ name: 'origin', fetchUrl: 'git@github.com:acme/widgets.git' }]
      })
    );

    expect(matches.local.get('feature/menu')?.number).toBe(42);
  });

  it('supports HTTPS and SSH remotes, including GitHub Enterprise hosts', () => {
    const pullRequests = [
      pullRequest('Acme', 'Widgets', 'feature/https', 1),
      {
        ...pullRequest('team', 'desktop', 'feature/ssh', 2),
        url: 'https://github.example.com/team/desktop/pull/2'
      }
    ];
    const remotes: GitRemote[] = [
      { name: 'origin', fetchUrl: 'https://github.com/acme/widgets.git' },
      {
        name: 'enterprise',
        fetchUrl: 'ssh://git@github.example.com/team/desktop.git'
      }
    ];

    const matches = indexPullRequestsByBranch(
      pullRequests,
      sources({
        localBranches: [
          localBranch('feature/https', 'sha-1'),
          localBranch('feature/ssh', 'sha-2')
        ],
        remotes
      })
    );

    expect(matches.local.get('feature/https')?.number).toBe(1);
    expect(matches.local.get('feature/ssh')?.number).toBe(2);
  });

  it('omits ambiguous branch matches instead of opening the wrong pull request', () => {
    const matches = indexPullRequestsByBranch(
      [
        pullRequest('acme', 'widgets', 'feature/menu', 41, 'same-sha'),
        pullRequest('acme', 'widgets', 'feature/menu', 42, 'same-sha')
      ],
      sources({
        localBranches: [localBranch('feature/menu', 'same-sha')],
        remotes: [{ name: 'origin', fetchUrl: 'git@github.com:acme/widgets.git' }]
      })
    );

    expect(matches.local.has('feature/menu')).toBe(false);
  });

  it('does not expose pull requests when the repository remote cannot be trusted', () => {
    const matches = indexPullRequestsByBranch(
      [pullRequest('acme', 'widgets', 'feature/menu', 42)],
      sources({
        localBranches: [localBranch('feature/menu', 'sha-42')],
        remotes: [{ name: 'origin', fetchUrl: '/local/path/widgets.git' }]
      })
    );

    expect(matches.local.size).toBe(0);
    expect(matches.remote.size).toBe(0);
  });

  it('does not associate a same-named local branch with an unconfigured fork PR', () => {
    const forkPullRequest = {
      ...pullRequest('acme', 'widgets', 'feature/menu', 42),
      headRepositoryOwner: 'contributor',
      headRepository: 'widgets-fork'
    };
    const matches = indexPullRequestsByBranch(
      [forkPullRequest],
      sources({
        localBranches: [localBranch('feature/menu', 'sha-42')],
        remotes: [{ name: 'origin', fetchUrl: 'git@github.com:acme/widgets.git' }]
      })
    );

    expect(matches.local.has('feature/menu')).toBe(false);
  });

  it('matches a configured fork only when branch name and head SHA agree', () => {
    const forkPullRequest = {
      ...pullRequest('acme', 'widgets', 'feature/menu', 42),
      headRepositoryOwner: 'contributor',
      headRepository: 'widgets-fork'
    };
    const matches = indexPullRequestsByBranch(
      [forkPullRequest],
      sources({
        localBranches: [
          localBranch('feature/menu', 'sha-42', 'fork/feature/menu')
        ],
        remotes: [
          { name: 'origin', fetchUrl: 'git@github.com:acme/widgets.git' },
          {
            name: 'fork',
            fetchUrl: 'git@github.com:contributor/widgets-fork.git'
          }
        ]
      })
    );

    expect(matches.local.get('feature/menu')?.number).toBe(42);
  });

  it('indexes remote branches by full remote identity', () => {
    const matches = indexPullRequestsByBranch(
      [pullRequest('acme', 'widgets', 'main', 42)],
      sources({
        remoteBranches: [remoteBranch('upstream/main', 'upstream', 'sha-42')],
        remotes: [
          { name: 'origin', fetchUrl: 'git@github.com:other/project.git' },
          { name: 'upstream', fetchUrl: 'git@github.com:acme/widgets.git' }
        ]
      })
    );

    expect(matches.remote.get('upstream/main')?.number).toBe(42);
    expect(matches.remote.has('origin/main')).toBe(false);
  });

  it('matches a pull request to its local repository without requiring the head branch', () => {
    expect(
      repositoryMatchesPullRequest(
        pullRequest('acme', 'widgets', 'feature/remote-only', 42),
        [{ name: 'origin', pushUrl: 'git@github.com:acme/widgets.git' }]
      )
    ).toBe(true);
    expect(
      repositoryMatchesPullRequest(
        pullRequest('other', 'project', 'feature/remote-only', 7),
        [{ name: 'origin', fetchUrl: 'https://github.com/acme/widgets.git' }]
      )
    ).toBe(false);
  });

  it('matches a dashboard repository to an open local checkout', () => {
    const remotes: GitRemote[] = [
      {
        name: 'origin',
        fetchUrl: 'ssh://git@github.example.com/Acme/Widgets.git'
      }
    ];

    expect(
      repositoryMatchesGitHubRepository(
        { host: 'github.example.com', owner: 'acme', name: 'widgets' },
        remotes
      )
    ).toBe(true);
    expect(
      repositoryMatchesGitHubRepository(
        { host: 'github.example.com', owner: 'acme', name: 'api' },
        remotes
      )
    ).toBe(false);
  });
});

describe('open pull requests of a checkout', () => {
  const origin: GitRemote = { name: 'origin', fetchUrl: 'git@github.com:Acme/Widgets.git' };
  const repository = { owner: 'acme', repository: 'widgets' };

  it('takes the repository list over the inbox, which may still hold a merged pull request', () => {
    const open = pullRequest('Acme', 'Widgets', 'feature/open', 1);
    const merged = pullRequest('Acme', 'Widgets', 'feature/merged', 2);
    const upstream = pullRequest('upstream', 'widgets', 'feature/upstream', 3);

    expect(combineOpenPullRequests(repository, [open], [merged, upstream])).toEqual([open, upstream]);
    expect(combineOpenPullRequests(repository, undefined, [merged])).toEqual([merged]);
    expect(combineOpenPullRequests(undefined, undefined, [merged])).toEqual([merged]);
  });

  it('keeps the fuller inbox row only while it describes the same commit', () => {
    const listed = { ...pullRequest('acme', 'widgets', 'feature/a', 1), mergeable: 'unknown' as const };
    const row = pullRequest('acme', 'widgets', 'feature/a', 1);
    const staleRow = { ...row, headSha: 'older' };

    expect(combineOpenPullRequests(repository, [listed], [row])).toEqual([row]);
    expect(combineOpenPullRequests(repository, [listed], [staleRow])).toEqual([listed]);
  });

  it('places a pull request with its remote branch, also when the branch is behind GitHub', () => {
    const bySha = indexPullRequestsBySha(
      [pullRequest('acme', 'widgets', 'feature/menu', 42, 'not-fetched-yet')],
      sources({ remoteBranches: [remoteBranch('origin/feature/menu', 'origin', 'tracked')], remotes: [origin] })
    );

    expect([...bySha].map(([sha, items]) => [sha, items.map((item) => item.number)])).toEqual([['tracked', [42]]]);
  });

  it('falls back to the head commit for a fork and never borrows a same-named branch', () => {
    const fork = { ...pullRequest('acme', 'widgets', 'main', 7, 'fork-head'), headRepositoryOwner: 'contributor' };
    const deletedFork = { ...fork, number: 8, headRepositoryOwner: undefined, headRepository: undefined };
    const bySha = indexPullRequestsBySha(
      [fork, deletedFork],
      sources({ remoteBranches: [remoteBranch('origin/main', 'origin', 'main-tip')], remotes: [origin] })
    );

    expect(bySha.has('main-tip')).toBe(false);
    expect(bySha.get('fork-head')?.map((item) => item.number)).toEqual([7, 8]);
  });

  it('leaves out pull requests of other repositories', () => {
    expect(
      indexPullRequestsBySha([pullRequest('other', 'project', 'main', 1)], sources({ remotes: [origin] })).size
    ).toBe(0);
  });
});

function sources(input: {
  localBranches?: GitBranchRef[];
  remoteBranches?: GitRemoteBranchRef[];
  remotes: GitRemote[];
}) {
  return {
    localBranches: input.localBranches ?? [],
    remoteBranches: input.remoteBranches ?? [],
    remotes: input.remotes
  };
}

function localBranch(
  name: string,
  sha: string,
  upstream?: string
): GitBranchRef {
  return {
    name,
    fullName: `refs/heads/${name}`,
    sha,
    current: false,
    upstream,
    ahead: 0,
    behind: 0
  };
}

function remoteBranch(
  name: string,
  remote: string,
  sha: string
): GitRemoteBranchRef {
  return {
    name,
    fullName: `refs/remotes/${name}`,
    remote,
    sha
  };
}

function pullRequest(
  owner: string,
  repository: string,
  headRefName: string,
  number: number,
  headSha = `sha-${number}`
): GitHubPullRequestSummary {
  return {
    profileId: 'profile:richie',
    owner,
    repository,
    number,
    id: `pr-${number}`,
    title: `Pull request ${number}`,
    url: `https://github.com/${owner}/${repository}/pull/${number}`,
    author: 'richie',
    updatedAt: '2026-07-27T10:00:00.000Z',
    category: 'ready-to-merge',
    isDraft: false,
    reviewDecision: 'review-required',
    mergeState: 'clean',
    mergeable: 'mergeable',
    canMerge: true,
    reviewers: [],
    comments: 0,
    changedFiles: 1,
    additions: 1,
    deletions: 0,
    headRefName,
    headRepositoryOwner: owner,
    headRepository: repository,
    headSha,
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
