import { beforeEach, describe, expect, it, vi } from 'vitest';

const headSha = 'a'.repeat(40);
const baseSha = 'b'.repeat(40);
const image = 'https://github.com/acme/widgets/raw/main/docs/screen.png';
const gh = vi.hoisted(() => ({ calls: [] as string[], delayMs: 0 }));

vi.mock('./profiles', () => ({
  listProfiles: () => [{ id: 'work', ghConfigDir: '/gh', githubLogin: 'octocat' }],
  findGhExecutable: async () => 'gh'
}));

vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    const request = args.find((arg) => arg.startsWith('query=')) ? 'graphql' : args.at(-1)!;
    gh.calls.push(request);
    setTimeout(() => callback(null, JSON.stringify(answer(request, args)), ''), gh.delayMs);
    return { stdin: { end: () => undefined } };
  }
}));

const {
  loadGitHubPullRequestDetail,
  loadGitHubPullRequestImages,
  loadGitHubPullRequestInbox,
  loadGitHubPullRequestSuggestions
} = await import('./github');

const locator = { profileId: 'work', owner: 'acme', repository: 'widgets', number: 7 };

function answer(request: string, args: string[]): unknown {
  if (request === 'graphql') {
    const node = pullRequestNode();
    return args.some((arg) => arg.startsWith('number='))
      ? { data: { viewer: { login: 'octocat' }, repository: { pullRequest: node } } }
      : { data: { viewer: { login: 'octocat' }, review: { nodes: [] }, authored: { nodes: [node] } } };
  }
  if (request === '-') return { data: { repository: { pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } } } } };
  if (request.includes('/events')) {
    return Array.from({ length: 6 }, (_, index) => ({
      type: 'PushEvent', actor: { login: 'octocat' }, repo: { name: 'acme/widgets' }, created_at: new Date().toISOString(),
      payload: { ref: `refs/heads/topic-${index}`, head: headSha }
    }));
  }
  if (request.includes('/contents/')) return { type: 'file', size: 4, encoding: 'base64', content: 'aW1n\n' };
  if (request.includes('/compare/')) return { ahead_by: 1, merge_base_commit: { sha: baseSha } };
  if (request.includes('/pulls?')) return [];
  if (/\/pulls\/7$/.test(request)) {
    return {
      head: { sha: headSha }, base: { sha: baseSha, ref: 'main' }, commits: 1,
      body: `Before ![screen](${image}) after`, body_html: ''
    };
  }
  if (/\/(?:files|commits|comments|reviews)\?/.test(request)) return [[]];
  if (request.includes('/commits/')) return baseSha;
  return { default_branch: 'main', html_url: 'https://github.com/acme/widgets', owner: { login: 'acme' }, allow_squash_merge: true };
}

function pullRequestNode(): Record<string, unknown> {
  return {
    id: 'pr-7', number: 7, title: 'Faster', url: 'https://github.com/acme/widgets/pull/7', updatedAt: '2026-12-25T10:00:00Z',
    isDraft: false, state: 'OPEN', reviewDecision: null, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE',
    viewerCanUpdate: true, viewerCanClose: true, changedFiles: 0, additions: 1, deletions: 0,
    headRefName: 'faster', headRefOid: headSha, baseRefName: 'main', author: { login: 'octocat' },
    repository: { nameWithOwner: 'acme/widgets' }, headRepository: { nameWithOwner: 'acme/widgets' },
    totalCommentsCount: 0, latestReviews: { nodes: [] }, reviewRequests: { nodes: [] }
  };
}

describe('GitHub loading', () => {
  beforeEach(() => {
    gh.calls = [];
  });

  it('loads the inbox with one request, without checking recently pushed branches', async () => {
    await expect(loadGitHubPullRequestInbox('work')).resolves.toMatchObject({ pullRequests: [{ number: 7 }] });
    expect(gh.calls).toEqual(['graphql']);
  });

  it('checks recently pushed branches on their own', async () => {
    const { suggestions } = await loadGitHubPullRequestSuggestions('work');

    expect(suggestions.map((suggestion) => suggestion.branch)).toEqual(['topic-0', 'topic-1', 'topic-2']);
    expect(gh.calls).not.toContain('graphql');
  });

  it('returns a pull request before its repository images, which load on request', async () => {
    const detail = await loadGitHubPullRequestDetail(locator);

    expect(detail.repositoryImageSources).toEqual([image]);
    expect(detail.bodyImageUrls).toEqual({});
    expect(gh.calls.filter((request) => request.includes('/contents/'))).toEqual([]);
    await expect(loadGitHubPullRequestImages(locator, [image, 'https://evil.example/x.png']))
      .resolves.toEqual({ [image]: 'data:image/png;base64,aW1n' });
    expect(gh.calls.filter((request) => request.includes('/contents/'))).toHaveLength(1);
  });
});
