import { branchNameFromRemoteRef } from '@renderer/lib/gitRefs';
import type {
  GitBranchRef,
  GitHubPullRequestSummary,
  GitRemote,
  GitRemoteBranchRef
} from '@shared/types';

export type PullRequestsByBranch = {
  local: ReadonlyMap<string, GitHubPullRequestSummary>;
  remote: ReadonlyMap<string, GitHubPullRequestSummary>;
};

type PullRequestBranchSources = {
  localBranches: readonly GitBranchRef[];
  remoteBranches: readonly GitRemoteBranchRef[];
  remotes: readonly GitRemote[];
};

export function indexPullRequestsByBranch(
  pullRequests: readonly GitHubPullRequestSummary[],
  sources: PullRequestBranchSources
): PullRequestsByBranch {
  const remoteRepositoryKeys = indexRemoteRepositoryKeys(sources.remotes);
  const repositoryKeys = new Set(remoteRepositoryKeys.values());
  const local = new Map<string, GitHubPullRequestSummary>();
  const remote = new Map<string, GitHubPullRequestSummary>();
  const ambiguousLocal = new Set<string>();
  const ambiguousRemote = new Set<string>();

  for (const pullRequest of pullRequests) {
    const baseRepositoryKey = pullRequestRepositoryKey(
      pullRequest,
      pullRequest.owner,
      pullRequest.repository
    );
    const headRepositoryKey =
      pullRequest.headRepositoryOwner && pullRequest.headRepository
        ? pullRequestRepositoryKey(
            pullRequest,
            pullRequest.headRepositoryOwner,
            pullRequest.headRepository
          )
        : undefined;

    if (
      !pullRequest.headSha ||
      !baseRepositoryKey ||
      !repositoryKeys.has(baseRepositoryKey) ||
      !headRepositoryKey ||
      !repositoryKeys.has(headRepositoryKey)
    ) {
      continue;
    }

    for (const branch of sources.localBranches) {
      if (
        branch.name === pullRequest.headRefName &&
        branch.sha === pullRequest.headSha &&
        upstreamMatchesRepository(
          branch.upstream,
          headRepositoryKey,
          remoteRepositoryKeys
        )
      ) {
        addUnambiguous(local, ambiguousLocal, branch.name, pullRequest);
      }
    }

    for (const branch of sources.remoteBranches) {
      if (
        branchNameFromRemoteRef(branch.name) === pullRequest.headRefName &&
        branch.sha === pullRequest.headSha &&
        remoteRepositoryKeys.get(branch.remote) === headRepositoryKey
      ) {
        addUnambiguous(remote, ambiguousRemote, branch.name, pullRequest);
      }
    }
  }

  return { local, remote };
}

/**
 * The repository's own list is complete and fresh, so it decides what is open there. The inbox covers the
 * time before that list loads and the checkout's other remotes, such as the upstream of a fork.
 */
export function combineOpenPullRequests(
  repository: { owner: string; repository: string } | undefined,
  open: readonly GitHubPullRequestSummary[] | undefined,
  inbox: readonly GitHubPullRequestSummary[]
): readonly GitHubPullRequestSummary[] {
  if (!repository || !open) {
    return inbox;
  }

  const inboxById = new Map(inbox.map((pullRequest) => [pullRequest.id, pullRequest]));
  return [
    ...open.map((pullRequest) => {
      // For the same commit the inbox row also knows the checks and the merge state.
      const row = inboxById.get(pullRequest.id);
      return row && row.headSha === pullRequest.headSha ? row : pullRequest;
    }),
    ...inbox.filter(
      (pullRequest) =>
        pullRequest.owner.toLowerCase() !== repository.owner.toLowerCase() ||
        pullRequest.repository.toLowerCase() !== repository.repository.toLowerCase()
    )
  ];
}

/**
 * Places each pull request on a commit of this checkout. It sits with its remote branch, so the two labels
 * stay together until the next fetch moves the branch. Without that branch the head commit itself is used.
 */
export function indexPullRequestsBySha(
  pullRequests: readonly GitHubPullRequestSummary[],
  sources: Pick<PullRequestBranchSources, 'remoteBranches' | 'remotes'>
): ReadonlyMap<string, readonly GitHubPullRequestSummary[]> {
  const remoteRepositoryKeys = indexRemoteRepositoryKeys(sources.remotes);
  const repositoryKeys = new Set(remoteRepositoryKeys.values());
  const branchShas = new Map(
    sources.remoteBranches.map((branch) => [
      `${remoteRepositoryKeys.get(branch.remote)}:${branchNameFromRemoteRef(branch.name)}`,
      branch.sha
    ])
  );
  const bySha = new Map<string, GitHubPullRequestSummary[]>();

  for (const pullRequest of pullRequests) {
    const baseKey = pullRequestRepositoryKey(pullRequest, pullRequest.owner, pullRequest.repository);
    if (!baseKey || !repositoryKeys.has(baseKey)) {
      continue;
    }

    const headKey =
      pullRequest.headRepositoryOwner && pullRequest.headRepository
        ? pullRequestRepositoryKey(pullRequest, pullRequest.headRepositoryOwner, pullRequest.headRepository)
        : undefined;
    const sha = (headKey && branchShas.get(`${headKey}:${pullRequest.headRefName}`)) ?? pullRequest.headSha;
    if (sha) {
      bySha.set(sha, [...(bySha.get(sha) ?? []), pullRequest]);
    }
  }

  return bySha;
}

export function repositoryMatchesPullRequest(
  pullRequest: GitHubPullRequestSummary,
  remotes: readonly GitRemote[]
): boolean {
  const pullRequestKey = pullRequestRepositoryKey(
    pullRequest,
    pullRequest.owner,
    pullRequest.repository
  );

  if (!pullRequestKey) {
    return false;
  }

  return remotesContainRepositoryKey(pullRequestKey, remotes);
}

export function repositoryMatchesGitHubRepository(
  repository: {
    host: string;
    owner: string;
    name: string;
  },
  remotes: readonly GitRemote[]
): boolean {
  return remotesContainRepositoryKey(
    repositoryKey(repository.host, repository.owner, repository.name),
    remotes
  );
}

function indexRemoteRepositoryKeys(remotes: readonly GitRemote[]): ReadonlyMap<string, string> {
  return new Map(
    remotes.flatMap((remote) => {
      const repositoryKey = [remote.fetchUrl, remote.pushUrl]
        .map(parseRepositoryKey)
        .find((value): value is string => Boolean(value));
      return repositoryKey ? [[remote.name, repositoryKey] as const] : [];
    })
  );
}

function remotesContainRepositoryKey(
  repositoryKeyToMatch: string,
  remotes: readonly GitRemote[]
): boolean {
  return remotes.some((remote) =>
    [remote.fetchUrl, remote.pushUrl]
      .map(parseRepositoryKey)
      .includes(repositoryKeyToMatch)
  );
}

function upstreamMatchesRepository(
  upstream: string | undefined,
  headRepositoryKey: string,
  remoteRepositoryKeys: ReadonlyMap<string, string>
): boolean {
  if (!upstream) {
    return true;
  }

  const remoteName = [...remoteRepositoryKeys.keys()]
    .sort((left, right) => right.length - left.length)
    .find((candidate) => upstream.startsWith(`${candidate}/`));
  return remoteName
    ? remoteRepositoryKeys.get(remoteName) === headRepositoryKey
    : false;
}

function addUnambiguous(
  matches: Map<string, GitHubPullRequestSummary>,
  ambiguous: Set<string>,
  branchName: string,
  pullRequest: GitHubPullRequestSummary
): void {
  if (matches.has(branchName)) {
    matches.delete(branchName);
    ambiguous.add(branchName);
    return;
  }

  if (!ambiguous.has(branchName)) {
    matches.set(branchName, pullRequest);
  }
}

function pullRequestRepositoryKey(
  pullRequest: GitHubPullRequestSummary,
  owner: string,
  repository: string
): string | undefined {
  try {
    const url = new URL(pullRequest.url);
    return repositoryKey(url.hostname, owner, repository);
  } catch {
    return undefined;
  }
}

export function gitHubTagRepository(remote: GitRemote | undefined, host = 'github.com') {
  const key = parseRepositoryKey(remote?.pushUrl ?? remote?.fetchUrl);
  if (!key) return undefined;
  const [remoteHost, owner, repository] = key.split('/');
  return remoteHost === host.toLowerCase() && owner && repository ? { owner, repository } : undefined;
}

function parseRepositoryKey(remoteUrl: string | undefined): string | undefined {
  const value = remoteUrl?.trim();

  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);
    return repositoryKeyFromPath(url.hostname, url.pathname);
  } catch {
    const scpMatch = /^(?:[^@]+@)?([^:]+):(.+)$/.exec(value);
    return scpMatch
      ? repositoryKeyFromPath(scpMatch[1], scpMatch[2])
      : undefined;
  }
}

function repositoryKeyFromPath(
  host: string,
  repositoryPath: string
): string | undefined {
  const parts = repositoryPath
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/i, '')
    .split('/');

  return parts.length === 2
    ? repositoryKey(host, parts[0], parts[1])
    : undefined;
}

function repositoryKey(
  host: string,
  owner: string,
  repository: string
): string {
  return `${host}/${owner}/${repository}`.toLowerCase();
}
