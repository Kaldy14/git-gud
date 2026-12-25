import { describe, expect, it } from 'vitest';

import { validateIpcArgs } from './ipcValidation';

describe('IPC argument validation', () => {
  it('bounds tag queries and requires full commit IDs', () => {
    const tag = { name: 'v1', sha: 'a'.repeat(40) };
    const input = { profileId: 'p', owner: 'acme', repository: 'widgets', tags: [tag] };
    expect(validateIpcArgs('github:tag-runs', [input])).toEqual([input]);
    for (const tags of [[], Array(26).fill(tag), [{ ...tag, sha: 'HEAD' }], [{ ...tag, name: '' }]]) {
      expect(() => validateIpcArgs('github:tag-runs', [{ ...input, tags }])).toThrow();
    }
  });

  it('names one repository when listing open pull requests', () => {
    const input = { profileId: 'p', owner: 'acme', repository: 'widgets' };
    expect(validateIpcArgs('github:open-pull-requests', [{ ...input, extra: true }])).toEqual([input]);
    for (const invalid of [{ owner: 'acme/widgets' }, { repository: '' }, { profileId: undefined }]) {
      expect(() => validateIpcArgs('github:open-pull-requests', [{ ...input, ...invalid }])).toThrow();
    }
  });

  it('accepts a release tag name without allowing the caller to choose the target or remote', () => {
    expect(validateIpcArgs('repo:create-release', ['/repo', {
      name: 'v1.0.1', targetSha: 'HEAD', pushRemote: 'elsewhere'
    }])).toEqual(['/repo', { name: 'v1.0.1' }]);
    for (const input of [undefined, null, {}, { name: '' }, { name: '   ' }, { name: 1 }]) {
      expect(() => validateIpcArgs('repo:create-release', ['/repo', input])).toThrow();
    }
  });

  it('validates bounded commit avatar candidates', () => {
    const candidate = { sha: 'a'.repeat(40), email: 'author@example.test', hasRemoteRef: false };
    expect(validateIpcArgs('repo:graph-avatars', ['/repo', [candidate]])).toEqual(['/repo', [candidate]]);
    expect(validateIpcArgs('repo:graph-avatars', ['/repo', []])).toEqual(['/repo', []]);
    expect(() => validateIpcArgs('repo:graph-avatars', ['/repo', [{ ...candidate, sha: 'HEAD' }]])).toThrow('full Git object ID');
    expect(() => validateIpcArgs('repo:graph-avatars', ['/repo', [{ ...candidate, hasRemoteRef: 'true' }]])).toThrow('boolean');
    expect(() => validateIpcArgs('repo:graph-avatars', ['/repo', Array(12001).fill(candidate)])).toThrow('at most 12000');
  });

  it('validates view-only machine payloads', () => {
    expect(validateIpcArgs('repo:graph-machines', ['/repo'])).toEqual(['/repo']);
    expect(validateIpcArgs('machines:save', [{ name: 'omarchy', sshHost: 'omarchy', enabled: false }])).toEqual([
      { id: undefined, name: 'omarchy', sshHost: 'omarchy', enabled: false }
    ]);
    expect(() => validateIpcArgs('machines:save', [{ name: 'omarchy', sshHost: 'x'.repeat(254) }])).toThrow();
    expect(() => validateIpcArgs('machines:test', [{ name: 'omarchy', sshHost: 'omarchy', enabled: 'yes' }])).toThrow('boolean');
    expect(validateIpcArgs('machines:tailscale-status', [])).toEqual([]);
    expect(() => validateIpcArgs('machines:tailscale-status', ['extra'])).toThrow();
    expect(validateIpcArgs('repo:machine-file-diff', ['/repo', { machineId: 'm1', path: 'src/a.ts', staged: true, untracked: false }])).toEqual([
      '/repo',
      { machineId: 'm1', path: 'src/a.ts', staged: true, untracked: false }
    ]);
    expect(() => validateIpcArgs('repo:machine-file-diff', ['/repo', { machineId: 'm1', path: 'a', staged: 'no', untracked: false }])).toThrow();
  });

  it.each(['../.ssh/config', '/etc/passwd', 'src/../../secret', 'C:\\Users\\secret', 'C:secret', '\\\\host\\share', 'src\\..\\secret', 'a\0b'])(
    'rejects remote diff paths outside the checkout: %s', (path) => {
      expect(() => validateIpcArgs('repo:machine-file-diff', ['/repo', {
        machineId: 'm1', path, staged: false, untracked: true
      }])).toThrow('repository-relative');
      expect(() => validateIpcArgs('repo:machine-file-diff', ['/repo', {
        machineId: 'm1', path: 'renamed.txt', originalPath: path, staged: true, untracked: false
      }])).toThrow('repository-relative');
    }
  );

  it('preserves a validated rename source for remote diffs', () => {
    const request = { machineId: 'm1', path: 'new[1].txt', originalPath: 'old[1].txt', staged: true, untracked: false };
    expect(validateIpcArgs('repo:machine-file-diff', ['/repo', request])).toEqual(['/repo', request]);
  });

  it('accepts valid typed command payloads', () => {
    expect(validateIpcArgs('app:pull-request-deep-links-ready', [])).toEqual([]);
    expect(validateIpcArgs('updates:get-state', [])).toEqual([]);
    expect(validateIpcArgs('updates:apply', [])).toEqual([]);
    expect(validateIpcArgs('repo:icon', ['/repo'])).toEqual(['/repo']);
    expect(validateIpcArgs('dev:review-grouping-benchmarks', [])).toEqual([]);
    expect(validateIpcArgs('dev:review-grouping-preview', ['tsx-prop-migration'])).toEqual([
      'tsx-prop-migration'
    ]);

    const branchArgs = validateIpcArgs('repo:create-branch', [
      '/repo',
      {
        name: 'feature/ipc-validation',
        checkout: true
      }
    ]);
    const resetArgs = validateIpcArgs('repo:reset', [
      '/repo',
      {
        target: 'HEAD~1',
        mode: 'mixed'
      }
    ]);
    const deleteBranchArgs = validateIpcArgs('repo:delete-branch', [
      '/repo',
      {
        localName: 'feature/ipc-validation',
        remote: { name: 'origin', branch: 'feature/ipc-validation' },
        force: false
      }
    ]);
    const remoteResetArgs = validateIpcArgs('repo:checkout', [
      '/repo',
      {
        kind: 'remote-reset',
        name: 'origin/feature/ipc-validation',
        localName: 'feature/ipc-validation'
      }
    ]);
    const pushArgs = validateIpcArgs('repo:push', [
      '/repo',
      {
        forceWithLease: false,
        branch: 'feature/ipc-validation'
      }
    ]);
    const forcePushArgs = validateIpcArgs('repo:push', [
      '/repo',
      {
        forceWithLease: true,
        branch: 'feature/ipc-validation',
        expectedLocalSha: 'a'.repeat(40),
        target: {
          remote: 'origin',
          branch: 'feature/ipc-validation',
          expectedSha: 'b'.repeat(40),
          setUpstream: false
        }
      }
    ]);
    const publishBranchWithTagArgs = validateIpcArgs('repo:publish-branch-with-tag', [
      '/repo',
      {
        branch: 'main',
        expectedLocalSha: 'a'.repeat(40),
        tagName: 'v2026.8.49'
      }
    ]);
    const tagArgs = validateIpcArgs('repo:create-tag', [
      '/repo',
      {
        name: 'v1.0.0',
        targetSha: 'abc123',
        annotated: true,
        pushRemote: 'origin'
      }
    ]);
    const addRemoteArgs = validateIpcArgs('repo:add-remote', [
      '/repo',
      {
        name: 'origin',
        fetchUrl: 'git@github.com:acme/widgets.git',
        pushUrl: 'ssh://git@github.com/acme/widgets.git'
      }
    ]);
    const updateRemoteArgs = validateIpcArgs('repo:update-remote', [
      '/repo',
      {
        oldName: 'origin',
        name: 'upstream',
        fetchUrl: 'https://github.com/acme/widgets.git'
      }
    ]);

    expect(branchArgs[1]).toMatchObject({
      name: 'feature/ipc-validation',
      checkout: true
    });
    expect(resetArgs[1]).toMatchObject({
      target: 'HEAD~1',
      mode: 'mixed'
    });
    expect(deleteBranchArgs[1]).toEqual({
      localName: 'feature/ipc-validation',
      remote: { name: 'origin', branch: 'feature/ipc-validation' },
      force: false
    });
    expect(remoteResetArgs[1]).toEqual({
      kind: 'remote-reset',
      name: 'origin/feature/ipc-validation',
      localName: 'feature/ipc-validation'
    });
    expect(pushArgs[1]).toEqual({
      forceWithLease: false,
      branch: 'feature/ipc-validation'
    });
    expect(forcePushArgs[1]).toEqual({
      forceWithLease: true,
      branch: 'feature/ipc-validation',
      expectedLocalSha: 'a'.repeat(40),
      target: {
        remote: 'origin',
        branch: 'feature/ipc-validation',
        expectedSha: 'b'.repeat(40),
        setUpstream: false
      }
    });
    expect(publishBranchWithTagArgs).toEqual([
      '/repo',
      {
        branch: 'main',
        expectedLocalSha: 'a'.repeat(40),
        tagName: 'v2026.8.49'
      }
    ]);
    expect(tagArgs[1]).toEqual({
      name: 'v1.0.0',
      targetSha: 'abc123',
      annotated: true,
      pushRemote: 'origin'
    });
    expect(addRemoteArgs).toEqual([
      '/repo',
      {
        name: 'origin',
        fetchUrl: 'git@github.com:acme/widgets.git',
        pushUrl: 'ssh://git@github.com/acme/widgets.git'
      }
    ]);
    expect(updateRemoteArgs).toEqual([
      '/repo',
      {
        oldName: 'origin',
        name: 'upstream',
        fetchUrl: 'https://github.com/acme/widgets.git',
        pushUrl: undefined
      }
    ]);
    expect(validateIpcArgs('repo:fetch-remote', ['/repo', 'origin'])).toEqual(['/repo', 'origin']);
    expect(validateIpcArgs('repo:remove-remote', ['/repo', 'origin'])).toEqual(['/repo', 'origin']);
    expect(validateIpcArgs('repo:discard-file', ['/repo', 'src/main.ts'])).toEqual(['/repo', 'src/main.ts']);
    expect(validateIpcArgs('repo:ignore-path', ['/repo', { path: 'dist/app.js', mode: 'extension' }])).toEqual([
      '/repo',
      { path: 'dist/app.js', mode: 'extension' }
    ]);
    expect(validateIpcArgs('repo:discard-all', ['/repo'])).toEqual(['/repo']);
    expect(
      validateIpcArgs('repo:initialize', [
        { parentDirectory: '/projects', name: 'git-gud', defaultBranch: 'main' }
      ])
    ).toEqual([{ parentDirectory: '/projects', name: 'git-gud', defaultBranch: 'main' }]);
    expect(
      validateIpcArgs('repo:clone', [
        { parentDirectory: '/projects', sourceUrl: 'https://github.com/acme/widgets.git' }
      ])
    ).toEqual([
      {
        parentDirectory: '/projects',
        sourceUrl: 'https://github.com/acme/widgets.git',
        directoryName: undefined
      }
    ]);
    expect(validateIpcArgs('system:open-codex-task', ['/repo', 'Explain this selection.'])).toEqual([
      '/repo',
      'Explain this selection.'
    ]);
    expect(validateIpcArgs('system:external-applications', [])).toEqual([]);
    expect(
      validateIpcArgs('github:open-pull-request-in-application', [
        '/repo',
        {
          applicationId: 'cursor',
          url: 'https://github.com/acme/widgets/pull/42',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          headSha: 'A'.repeat(40)
        }
      ])
    ).toEqual([
      '/repo',
      {
        applicationId: 'cursor',
        url: 'https://github.com/acme/widgets/pull/42',
        owner: 'acme',
        repository: 'widgets',
        number: 42,
        headSha: 'a'.repeat(40)
      }
    ]);
    expect(validateIpcArgs('workspace:set-sidebar-width', [420])).toEqual([420]);
    expect(validateIpcArgs('workspace:set-detail-panel-collapsed', [true])).toEqual([true]);
    expect(validateIpcArgs('workspace:set-detail-panel-width', [440])).toEqual([440]);
    expect(validateIpcArgs('settings:update', [{ confirmForcePush: false }])).toEqual([
      {
        defaultDiffStyle: undefined,
        diffSyntaxTheme: undefined,
        defaultSyncOperation: undefined,
        autoFetchIntervalMinutes: undefined,
        graphPageSize: undefined,
        largeRepoMode: undefined,
        confirmForcePush: false,
        graphColumns: undefined,
        remoteAvatars: undefined
      }
    ]);
    expect(validateIpcArgs('repo:replace-path', ['repo:/project', '/project-worktree'])).toEqual([
      'repo:/project',
      '/project-worktree'
    ]);
    expect(validateIpcArgs('repo:recover-missing-worktree', ['repo:/project-worktree'])).toEqual([
      'repo:/project-worktree'
    ]);
    expect(validateIpcArgs('tabs:reorder', ['repo:/project', 0])).toEqual([
      'repo:/project',
      0
    ]);
    expect(validateIpcArgs('profiles:activate', ['profile:kaldy'])).toEqual(['profile:kaldy']);
    expect(validateIpcArgs('profiles:activate', [undefined])).toEqual([undefined]);
    expect(validateIpcArgs('github:pull-request-inbox', ['profile:kaldy'])).toEqual(['profile:kaldy']);
    expect(
      validateIpcArgs('github:pull-request-reviewer-candidates', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 }
      ])
    ).toEqual([
      { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 }
    ]);
    expect(
      validateIpcArgs('github:update-pull-request-reviewer', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          reviewer: { kind: 'team', slug: 'platform' },
          requested: true
        }
      ])
    ).toEqual([
      {
        profileId: 'profile:kaldy',
        owner: 'acme',
        repository: 'widgets',
        number: 42,
        reviewer: { kind: 'team', slug: 'platform' },
        requested: true
      }
    ]);
    expect(
      validateIpcArgs('github:workflow-run-detail', [
        {
          profileId: 'profile:kaldy',
          owner: 'Kaldy14',
          repository: 'git-gud',
          runId: 123
        }
      ])
    ).toEqual([
      {
        profileId: 'profile:kaldy',
        owner: 'Kaldy14',
        repository: 'git-gud',
        runId: 123
      }
    ]);
    expect(
      validateIpcArgs('github:workflow-run-failed-log', [
        {
          profileId: 'profile:kaldy',
          owner: 'Kaldy14',
          repository: 'git-gud',
          runId: 123
        }
      ])
    ).toEqual([
      {
        profileId: 'profile:kaldy',
        owner: 'Kaldy14',
        repository: 'git-gud',
        runId: 123
      }
    ]);
    expect(validateIpcArgs('dashboards:select', ['profile:kaldy', 'dashboard:actions'])).toEqual([
      'profile:kaldy',
      'dashboard:actions'
    ]);
    expect(validateIpcArgs('dashboards:alerts', ['profile:kaldy'])).toEqual([
      'profile:kaldy'
    ]);
    expect(
      validateIpcArgs('dashboards:alerts-mark-read', [
        'profile:kaldy',
        ['alert:one', 'alert:two']
      ])
    ).toEqual(['profile:kaldy', ['alert:one', 'alert:two']]);
    expect(
      validateIpcArgs('dashboards:save', [
        {
          profileId: 'profile:kaldy',
          name: 'Delivery',
          tiles: [
            {
              kind: 'github-actions',
              owner: 'acme',
              repository: 'widgets',
              limit: 10,
              view: 'runs',
              filters: {
                branches: ['main', 'release/next'],
                includeTags: true,
                includeMyPullRequests: false
              }
            },
            {
              kind: 'portainer-swarm-stack',
              startsNewRow: true,
              connectionId: 'portainer:production',
              endpointId: 3,
              stackId: 12,
              stackName: 'storefront',
              environmentName: 'Production Swarm'
            }
          ]
        }
      ])[0]
    ).toMatchObject({
      profileId: 'profile:kaldy',
      name: 'Delivery',
      tiles: [
        {
          owner: 'acme',
          repository: 'widgets',
          limit: 10,
          view: 'runs',
          filters: {
            branches: ['main', 'release/next'],
            includeTags: true,
            includeMyPullRequests: false
          }
        },
        {
          startsNewRow: true,
          connectionId: 'portainer:production',
          endpointId: 3,
          stackId: 12,
          stackName: 'storefront',
          environmentName: 'Production Swarm'
        }
      ]
    });
    expect(
      validateIpcArgs('portainer:connection-save', [
        {
          name: 'Production',
          baseUrl: 'https://portainer.example.com',
          accessToken: 'ptr_secret',
          tlsVerify: true
        }
      ])
    ).toEqual([
      {
        id: undefined,
        name: 'Production',
        baseUrl: 'https://portainer.example.com',
        accessToken: 'ptr_secret',
        tlsVerify: true
      }
    ]);
    expect(
      validateIpcArgs('portainer:stack-runtime', [
        {
          connectionId: 'portainer:production',
          endpointId: 3,
          stackId: 12,
          stackName: 'storefront'
        }
      ])
    ).toEqual([
      {
        connectionId: 'portainer:production',
        endpointId: 3,
        stackId: 12,
        stackName: 'storefront'
      }
    ]);
    expect(
      validateIpcArgs('portainer:stack-images', [
        {
          connectionId: 'portainer:production',
          endpointId: 3,
          stackId: 12,
          stackName: 'storefront',
          refresh: true
        }
      ])
    ).toEqual([
      {
        connectionId: 'portainer:production',
        endpointId: 3,
        stackId: 12,
        stackName: 'storefront',
        refresh: true
      }
    ]);
    expect(
      validateIpcArgs('github:actions-runs', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          limit: 10,
          view: 'pull-requests',
          filters: {
            branches: ['main'],
            includeTags: false,
            includeMyPullRequests: true
          }
        }
      ])
    ).toEqual([
      {
        profileId: 'profile:kaldy',
        owner: 'acme',
        repository: 'widgets',
        limit: 10,
        view: 'pull-requests',
        filters: {
          branches: ['main'],
          includeTags: false,
          includeMyPullRequests: true
        }
      }
    ]);
    expect(
      validateIpcArgs('github:pull-request-detail', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 }
      ])
    ).toEqual([{ profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 }]);
    expect(
      validateIpcArgs('github:pull-request-review-plan', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
        'A'.repeat(40),
        'B'.repeat(40)
      ])
    ).toEqual([
      { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
      'a'.repeat(40),
      'b'.repeat(40)
    ]);
    expect(
      validateIpcArgs('github:pull-request-conflicts', [
        '/repo',
        {
          baseSha: 'A'.repeat(40),
          headSha: 'b'.repeat(40)
        }
      ])
    ).toEqual([
      '/repo',
      {
        baseSha: 'a'.repeat(40),
        headSha: 'b'.repeat(40)
      }
    ]);
    expect(
      validateIpcArgs('github:start-pull-request-tour', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
        'a'.repeat(64),
        'B'.repeat(40),
        { body: 'Adds timeouts.', baseRefName: 'main', baseSha: 'C'.repeat(40), settledReview: '' }
      ])
    ).toEqual([
      { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
      'a'.repeat(64),
      'b'.repeat(40),
      { body: 'Adds timeouts.', baseRefName: 'main', baseSha: 'c'.repeat(40), settledReview: '' }
    ]);
    expect(
      validateIpcArgs('github:submit-pull-request-review', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          event: 'comment',
          body: '',
          commitId: 'abc123',
           comments: [{
            id: 'draft-line-1',
            body: 'Please cover this edge case.',
            path: 'src/widget.ts',
            line: 18,
             side: 'right'
           }],
           fileComments: [{
             id: 'draft-file-1',
             body: 'This file needs a module-level test.',
             path: 'src/widget.ts'
           }],
           replies: [{
            id: 'draft-reply-1',
            body: 'Agreed — I added this to the review.',
            inReplyToId: 123
          }]
        }
      ])[0]
    ).toMatchObject({
      event: 'comment',
      commitId: 'abc123',
      comments: [{ line: 18, side: 'right', path: 'src/widget.ts' }],
      fileComments: [{ path: 'src/widget.ts' }],
      replies: [{ inReplyToId: 123 }]
    });
    expect(
      validateIpcArgs('github:update-pull-request-review-comment', [{
        profileId: 'profile:kaldy',
        owner: 'acme',
        repository: 'widgets',
        number: 42,
        commentId: 123,
        body: 'Updated review comment'
      }])
    ).toEqual([{
      profileId: 'profile:kaldy',
      owner: 'acme',
      repository: 'widgets',
      number: 42,
      commentId: 123,
      body: 'Updated review comment'
    }]);
    expect(validateIpcArgs('repo:file-history', ['/repo', 'src/app.ts', 50])).toEqual(['/repo', 'src/app.ts', 50]);
    expect(validateIpcArgs('repo:file-blame', ['/repo', 'src/app.ts'])).toEqual(['/repo', 'src/app.ts', undefined]);
    expect(validateIpcArgs('repo:compare', ['/repo', 'main', 'feature/test'])).toEqual(['/repo', 'main', 'feature/test']);
    expect(validateIpcArgs('repo:cherry-pick', ['/repo', ['older-sha', 'newer-sha']])).toEqual([
      '/repo',
      ['older-sha', 'newer-sha']
    ]);
    expect(validateIpcArgs('repo:commit-selection-detail', ['/repo', ['newer-sha', 'older-sha']])).toEqual([
      '/repo',
      ['newer-sha', 'older-sha']
    ]);
    expect(
      validateIpcArgs('repo:commit', [
        '/repo',
        {
          message: 'Updated commit message',
          amend: true,
          expectedHead: 'abc123',
          messageOnly: true
        }
      ])
    ).toEqual([
      '/repo',
      {
        message: 'Updated commit message',
        amend: true,
        expectedHead: 'abc123',
        messageOnly: true
      }
    ]);
    expect(
      validateIpcArgs('repo:file-diff', [
        '/repo',
        { kind: 'selection', shas: ['newer-sha', 'older-sha'], path: 'src/app.ts' }
      ])[1]
    ).toEqual({ kind: 'selection', shas: ['newer-sha', 'older-sha'], path: 'src/app.ts', originalPath: undefined });
    expect(validateIpcArgs('repo:review-plan', ['/repo', { kind: 'commit', sha: 'abc123' }])).toEqual([
      '/repo',
      { kind: 'commit', sha: 'abc123' }
    ]);
    expect(validateIpcArgs('repo:review-plan', ['/repo', { kind: 'wip', scope: 'all' }])).toEqual([
      '/repo',
      { kind: 'wip', scope: 'all' }
    ]);
    expect(
      validateIpcArgs('repo:review-type-definition', [
        '/repo',
        {
          target: { kind: 'wip', scope: 'all' },
          sourceFingerprint: 'a'.repeat(64),
          source: 'unstaged',
          filePath: 'src/view.tsx',
          side: 'new',
          line: 12,
          character: 8
        }
      ])
    ).toEqual([
      '/repo',
      {
        target: { kind: 'wip', scope: 'all' },
        sourceFingerprint: 'a'.repeat(64),
        source: 'unstaged',
        filePath: 'src/view.tsx',
        side: 'new',
        line: 12,
        character: 8
      }
    ]);
    expect(validateIpcArgs('repo:review-guide-state', ['/repo', 'a'.repeat(64)])).toEqual([
      '/repo',
      'a'.repeat(64)
    ]);
    expect(
      validateIpcArgs('repo:start-review-guide', [
        '/repo',
        { kind: 'wip', scope: 'all' },
        'b'.repeat(64)
      ])
    ).toEqual(['/repo', { kind: 'wip', scope: 'all' }, 'b'.repeat(64)]);
    expect(
      validateIpcArgs('repo:review-plan', [
        '/repo',
        { kind: 'branch', name: 'feature/review-all', sha: 'abc123' }
      ])
    ).toEqual([
      '/repo',
      { kind: 'branch', name: 'feature/review-all', sha: 'abc123' }
    ]);
    expect(
      validateIpcArgs('repo:set-review-progress', [
        '/repo',
        { targetKey: 'commit:abc123', chunkIds: ['a'.repeat(64)], viewed: true }
      ])
    ).toEqual([
      '/repo',
      { targetKey: 'commit:abc123', chunkIds: ['a'.repeat(64)], viewed: true }
    ]);
    expect(
      validateIpcArgs('repo:stash-drop', [
        '/repo',
        { selector: 'stash@{0}', expectedSha: 'a'.repeat(40) }
      ])
    ).toEqual(['/repo', { selector: 'stash@{0}', expectedSha: 'a'.repeat(40) }]);
    expect(validateIpcArgs('repo:cancel-operation', ['/repo', 'operation-1'])).toEqual([
      '/repo',
      'operation-1'
    ]);
    expect(
      validateIpcArgs('repo:apply-patch', [
        '/repo',
        {
          path: 'README.md',
          mode: 'stage',
          patch: 'diff --git a/README.md b/README.md\n@@ -1,0 +1 @@\n+hello\n'
        }
      ])[1]
    ).toMatchObject({
      path: 'README.md',
      mode: 'stage'
    });
    expect(
      validateIpcArgs('settings:update', [
        {
          defaultDiffStyle: 'split',
          diffSyntaxTheme: 'tokyo-night-storm',
          autoFetchIntervalMinutes: 0,
          graphPageSize: 750,
          largeRepoMode: true,
          graphColumns: {
            author: false,
            date: true,
            sha: true
          },
          remoteAvatars: true
        }
      ])[0]
    ).toMatchObject({
      defaultDiffStyle: 'split',
      diffSyntaxTheme: 'tokyo-night-storm',
      autoFetchIntervalMinutes: 0,
      graphPageSize: 750,
      largeRepoMode: true,
      graphColumns: {
        author: false,
        date: true,
        sha: true
      },
      remoteAvatars: true
    });
  });

  it('accepts optional arguments when they are omitted or undefined', () => {
    expect(validateIpcArgs('repo:graph', ['/repo'])).toEqual(['/repo', undefined]);
    expect(validateIpcArgs('tabs:select-file', ['tab-1', undefined])).toEqual(['tab-1', undefined]);
  });

  it('validates branch upstream inputs before they reach Git', () => {
    expect(
      validateIpcArgs('repo:set-branch-upstream', [
        '/repo',
        { branch: 'feature/tracking', upstream: 'origin/main' }
      ])
    ).toEqual([
      '/repo',
      { branch: 'feature/tracking', upstream: 'origin/main' }
    ]);

    expect(() =>
      validateIpcArgs('repo:set-branch-upstream', [
        '/repo',
        { branch: 'feature/tracking', upstream: 42 }
      ])
    ).toThrow('upstream must be a string.');
  });

  it('validates explicit stash recovery choices for pull and remote reset', () => {
    expect(validateIpcArgs('repo:pull', ['/repo', { mode: 'ff-only', expectedBranch: 'main', stashChanges: true }])[1]).toMatchObject({ stashChanges: true, expectedBranch: 'main' });
    expect(validateIpcArgs('repo:checkout', ['/repo', { kind: 'remote-reset', name: 'origin/main', localName: 'main', stashChanges: true }])[1]).toMatchObject({ stashChanges: true });
    expect(() => validateIpcArgs('repo:pull', ['/repo', { mode: 'ff-only', stashChanges: 'true' }])).toThrow('stashChanges must be a boolean');
    expect(() => validateIpcArgs('repo:checkout', ['/repo', { kind: 'remote-reset', name: 'origin/main', localName: 'main', stashChanges: 'true' }])).toThrow('stashChanges must be a boolean');
  });

  it('rejects invalid enums before they reach Git commands', () => {
    expect(() =>
      validateIpcArgs('repo:pull', [
        '/repo',
        {
          mode: 'merge'
        }
      ])
    ).toThrow('mode must be one of: ff, ff-only, rebase.');
    expect(() =>
      validateIpcArgs('repo:ignore-path', ['/repo', { path: 'dist/app.js', mode: 'everything' }])
    ).toThrow('mode must be one of: file, extension, folder.');
    expect(() =>
      validateIpcArgs('settings:update', [
        {
          defaultDiffStyle: 'stacked'
        }
      ])
    ).toThrow('defaultDiffStyle must be one of: unified, split.');
    expect(() =>
      validateIpcArgs('settings:update', [
        {
          diffSyntaxTheme: 'neon'
        }
      ])
    ).toThrow('diffSyntaxTheme must be one of: git-gud-dark, tokyo-night-storm.');
    expect(() =>
      validateIpcArgs('settings:update', [{ defaultSyncOperation: 'sync' }])
    ).toThrow('defaultSyncOperation must be one of: fetch-all, pull-ff, pull-ff-only, pull-rebase.');
  });

  it('validates partial stash file selections', () => {
    expect(
      validateIpcArgs('repo:stash-push', [
        '/repo',
        { message: 'focused work', includeUntracked: true, paths: ['src/a.ts', 'notes.txt'] }
      ])
    ).toEqual([
      '/repo',
      { message: 'focused work', includeUntracked: true, paths: ['src/a.ts', 'notes.txt'] }
    ]);

    expect(() =>
      validateIpcArgs('repo:stash-push', [
        '/repo',
        { includeUntracked: false, paths: 'src/a.ts' }
      ])
    ).toThrow('paths must be an array of strings.');
  });

  it('rejects malformed nested payloads', () => {
    expect(() =>
      validateIpcArgs('repo:file-diff', [
        '/repo',
        {
          kind: 'wip',
          path: 'README.md',
          staged: 'yes'
        }
      ])
    ).toThrow('staged must be a boolean.');
    expect(() => validateIpcArgs('workspace:set-sidebar-width', [420.5])).toThrow('width must be a positive integer.');
    expect(() => validateIpcArgs('tabs:reorder', ['repo:/project', -1])).toThrow(
      'targetIndex must be a non-negative integer.'
    );
    expect(() =>
      validateIpcArgs('github:actions-runs', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          limit: 50
        }
      ])
    ).toThrow('limit must be 20 or fewer.');
    expect(() =>
      validateIpcArgs('github:actions-runs', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          limit: 10,
          filters: {
            branches: ['main', ' main '],
            includeTags: false,
            includeMyPullRequests: false
          }
        }
      ])
    ).toThrow('filters.branches must not contain duplicate entries.');
    expect(() =>
      validateIpcArgs('github:actions-runs', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          limit: 10,
          filters: {
            branches: [],
            includeTags: true
          }
        }
      ])
    ).toThrow('filters.includeMyPullRequests must be a boolean.');
    expect(() => validateIpcArgs('workspace:set-detail-panel-collapsed', ['yes'])).toThrow('collapsed must be a boolean.');
    expect(() => validateIpcArgs('dashboards:select', ['profile:kaldy', ''])).toThrow(
      'dashboardId must not be empty.'
    );
    expect(() =>
      validateIpcArgs('dashboards:alerts-mark-read', [
        'profile:kaldy',
        ['']
      ])
    ).toThrow('alertIds[0] must not be empty.');
    expect(() =>
      validateIpcArgs('portainer:connection-save', [
        {
          name: 'Production',
          baseUrl: 'https://portainer.example.com',
          accessToken: 42,
          tlsVerify: true
        }
      ])
    ).toThrow('accessToken must be a string.');
    expect(() =>
      validateIpcArgs('portainer:stack-runtime', [
        {
          connectionId: 'portainer:production',
          endpointId: 0,
          stackId: 12,
          stackName: 'storefront'
        }
      ])
    ).toThrow('endpointId must be a positive integer.');
    expect(() =>
      validateIpcArgs('dashboards:save', [
        {
          profileId: 'profile:kaldy',
          name: 'Delivery',
          tiles: [
            {
              kind: 'portainer-swarm-stack',
              connectionId: 'portainer:production',
              endpointId: 3,
              stackId: 0,
              stackName: 'storefront',
              environmentName: 'Production Swarm'
            }
          ]
        }
      ])
    ).toThrow('stackId must be a positive integer.');
    expect(() => validateIpcArgs('repo:file-history', ['/repo', 'file.ts', 1.5])).toThrow('limit must be a positive integer.');
    expect(() =>
      validateIpcArgs('github:pull-request-detail', [
        { profileId: 'profile:kaldy', owner: '../acme', repository: 'widgets', number: 42 }
      ])
    ).toThrow('owner contains unsupported characters.');
    expect(() =>
      validateIpcArgs('github:update-pull-request-reviewer', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          reviewer: { kind: 'team', slug: '../platform' },
          requested: true
        }
      ])
    ).toThrow('reviewer.slug contains unsupported characters.');
    expect(() =>
      validateIpcArgs('github:pull-request-review-plan', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
        '--help',
        'b'.repeat(40)
      ])
    ).toThrow('headSha must be a full Git object ID.');
    expect(() =>
      validateIpcArgs('github:pull-request-review-plan', [
        { profileId: 'profile:kaldy', owner: 'acme', repository: 'widgets', number: 42 },
        'a'.repeat(40),
        'main'
      ])
    ).toThrow('baseSha must be a full Git object ID.');
    expect(() =>
      validateIpcArgs('github:pull-request-conflicts', [
        '/repo',
        { baseSha: '--help', headSha: 'b'.repeat(40) }
      ])
    ).toThrow('baseSha must be a full Git object ID.');
    expect(() =>
      validateIpcArgs('github:submit-pull-request-review', [
        {
          profileId: 'profile:kaldy',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          event: 'request-changes',
          body: '',
           commitId: 'abc123',
           comments: [],
           fileComments: [],
           replies: []
        }
      ])
    ).toThrow('body must not be empty');
    expect(() =>
      validateIpcArgs('github:update-pull-request-review-comment', [{
        profileId: 'profile:kaldy',
        owner: 'acme',
        repository: 'widgets',
        number: 42,
        commentId: 0,
        body: ''
      }])
    ).toThrow('commentId must be a positive integer');
    expect(() => validateIpcArgs('repo:compare', ['/repo', 'main'])).toThrow('repo:compare expected 3 arguments');
    expect(() => validateIpcArgs('repo:cherry-pick', ['/repo', 'not-an-array'])).toThrow(
      'shas must be an array of strings.'
    );
    expect(() =>
      validateIpcArgs(
        'repo:cherry-pick',
        ['/repo', Array.from({ length: 101 }, (_, index) => `sha-${index}`)]
      )
    ).toThrow('shas must contain no more than 100 entries.');
    expect(() =>
      validateIpcArgs('repo:file-diff', ['/repo', { kind: 'selection', shas: 'not-an-array', path: 'file.ts' }])
    ).toThrow('shas must be an array of strings.');
    expect(() => validateIpcArgs('repo:review-plan', ['/repo', { kind: 'wip', scope: 'index' }])).toThrow(
      'scope must be one of: all, staged, unstaged.'
    );
    expect(() =>
      validateIpcArgs('repo:review-type-definition', [
        '/repo',
        {
          target: { kind: 'wip', scope: 'all' },
          sourceFingerprint: 'a'.repeat(64),
          source: 'unstaged',
          filePath: '../outside.ts',
          side: 'new',
          line: 0,
          character: -1
        }
      ])
    ).toThrow('line must be a positive integer.');
    expect(() =>
      validateIpcArgs('repo:review-plan', ['/repo', { kind: 'branch', name: '', sha: 'abc123' }])
    ).toThrow('name must not be empty.');
    expect(() => validateIpcArgs('repo:review-guide-state', ['/repo', 'stale'])).toThrow(
      'sourceFingerprint must be a SHA-256 identifier.'
    );
    expect(() =>
      validateIpcArgs('repo:start-review-guide', [
        '/repo',
        { kind: 'wip', scope: 'all' },
        'stale'
      ])
    ).toThrow('sourceFingerprint must be a SHA-256 identifier.');
    expect(() =>
      validateIpcArgs('repo:set-review-progress', [
        '/repo',
        { targetKey: 'wip:all', chunkIds: ['not-a-hash'], viewed: true }
      ])
    ).toThrow('chunkIds must contain SHA-256 identifiers.');
    expect(() =>
      validateIpcArgs('repo:stash-drop', ['/repo', { selector: 'stash@{0}' }])
    ).toThrow('expectedSha must be a string.');
    expect(() => validateIpcArgs('repo:delete-branch', ['/repo', { force: false }])).toThrow(
      'delete branch input must include a local or remote branch.'
    );
    expect(() => validateIpcArgs('repo:push', ['/repo', { forceWithLease: false, branch: 42 }])).toThrow(
      'branch must be a string.'
    );
    expect(() =>
      validateIpcArgs('repo:publish-branch-with-tag', [
        '/repo',
        { branch: 'main', expectedLocalSha: 'a'.repeat(40), tagName: 42 }
      ])
    ).toThrow('tagName must be a string.');
    expect(() =>
      validateIpcArgs('repo:push', [
        '/repo',
        {
          forceWithLease: true,
          branch: 'main',
          expectedLocalSha: 'a'.repeat(40)
        }
      ])
    ).toThrow('force push target must be an object.');
    expect(() => validateIpcArgs('repo:push-tag', ['/repo', { name: 'v1.0.0' }])).toThrow(
      'remote must be a string.'
    );
    expect(() =>
      validateIpcArgs('repo:add-remote', ['/repo', { name: 'origin', fetchUrl: 42 }])
    ).toThrow('fetchUrl must be a string.');
    expect(() =>
      validateIpcArgs('repo:update-remote', [
        '/repo',
        { name: 'upstream', fetchUrl: 'https://github.com/acme/widgets.git' }
      ])
    ).toThrow('oldName must be a string.');
    expect(() =>
      validateIpcArgs('repo:create-tag', ['/repo', { name: 'v1.0.0', annotated: 'yes' }])
    ).toThrow('annotated must be a boolean.');
    expect(() => validateIpcArgs('repo:delete-tag', ['/repo', { name: 'v1.0.0' }])).toThrow(
      'target must be one of: local, remote, both.'
    );
    expect(() =>
      validateIpcArgs('repo:delete-tag', ['/repo', { name: 'v1.0.0', target: 'remote' }])
    ).toThrow('remote must be a string.');
    expect(() =>
      validateIpcArgs('repo:delete-branch', [
        '/repo',
        { remote: { name: 'origin' }, force: false }
      ])
    ).toThrow('branch must be a string.');
    expect(() => validateIpcArgs('repo:cancel-operation', ['/repo'])).toThrow(
      'repo:cancel-operation expected 2 arguments'
    );
    expect(() => validateIpcArgs('repo:cancel-operation', ['/repo', '   '])).toThrow(
      'operationId must not be empty.'
    );
    expect(() => validateIpcArgs('system:open-codex-task', ['/repo', '   '])).toThrow(
      'prompt must not be empty.'
    );
    expect(() =>
      validateIpcArgs('github:open-pull-request-in-application', [
        '/repo',
        {
          applicationId: 'photoshop',
          url: 'https://github.com/acme/widgets/pull/42',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          headSha: 'a'.repeat(40)
        }
      ])
    ).toThrow('applicationId must be one of');
    expect(() =>
      validateIpcArgs('github:open-pull-request-in-application', [
        '/repo',
        {
          applicationId: 'cursor',
          url: 'file:///tmp/widget',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          headSha: 'short'
        }
      ])
    ).toThrow('url must be a valid HTTP or HTTPS URL.');
    expect(() =>
      validateIpcArgs('github:workflow-run-failed-log', [
        {
          profileId: 'profile:kaldy',
          owner: 'Kaldy14',
          repository: 'git-gud',
          runId: 0
        }
      ])
    ).toThrow('runId must be a positive integer.');
    expect(() =>
      validateIpcArgs('settings:update', [
        {
          graphColumns: { sha: 'yes' }
        }
      ])
    ).toThrow('sha must be a boolean.');
    expect(() =>
      validateIpcArgs('settings:update', [{ confirmForcePush: 'never' }])
    ).toThrow('confirmForcePush must be a boolean.');
    expect(() =>
      validateIpcArgs('settings:update', [{ autoFetchIntervalMinutes: -1 }])
    ).toThrow('autoFetchIntervalMinutes must be a non-negative integer.');
  });
});

it('validates optional evidence file coordinates at the IPC boundary', () => {
  const input = { applicationId: 'cursor', url: 'https://github.com/acme/widgets/pull/42', owner: 'acme', repository: 'widgets', number: 42, headSha: 'a'.repeat(40) };
  expect(validateIpcArgs('github:open-pull-request-in-application', ['/repo', { ...input, file: { path: 'src/file.ts', line: 42 } }])).toEqual(['/repo', { ...input, file: { path: 'src/file.ts', line: 42 } }]);
  for (const path of ['../private.ts', '/private.ts', 'src/file.ts:42', 'https://example.com/file.ts']) {
    expect(() => validateIpcArgs('github:open-pull-request-in-application', ['/repo', { ...input, file: { path } }])).toThrow('repository-relative');
  }
  expect(() => validateIpcArgs('github:open-pull-request-in-application', ['/repo', { ...input, file: { path: 'src/file.ts', line: 0 } }])).toThrow('positive integer');
});

describe('general PR comment validation', () => {
  const input = { profileId: 'work', owner: 'VosoBrands', repository: 'hive', number: 931, body: 'A general comment' };
  it('accepts a comment without a code location', () => {
    expect(validateIpcArgs('github:add-pull-request-comment', [input])).toEqual([input]);
  });
  it('rejects empty, oversized and invalidly targeted comments', () => {
    for (const invalid of [{ ...input, body: '  ' }, { ...input, body: 'x'.repeat(65_537) }, { ...input, number: -1 }]) {
      expect(() => validateIpcArgs('github:add-pull-request-comment', [invalid])).toThrow();
    }
  });
});

describe('branch maintenance IPC validation', () => {
  const input = {
    baseRef: 'refs/heads/main', expectedBaseSha: 'a'.repeat(40), olderThanDays: 30,
    branches: [{ ref: 'refs/heads/feature/old', expectedSha: 'b'.repeat(40) }], allowUnverified: false
  };
  it('accepts bounded scans and exact cleanup revisions', () => {
    expect(validateIpcArgs('repo:analyze-branch-cleanup', ['/repo', { olderThanDays: 0 }])).toEqual(['/repo', { olderThanDays: 0 }]);
    expect(validateIpcArgs('repo:cleanup-branches', ['/repo', input])).toEqual(['/repo', input]);
    expect(validateIpcArgs('repo:refresh-maintenance-refs', ['/repo'])).toEqual(['/repo']);
  });
  it('rejects malformed refs, revisions, ages, batches, and acknowledgement', () => {
    for (const invalid of [
      { ...input, baseRef: 'HEAD' }, { ...input, baseRef: 'refs/tags/v1' },
      { ...input, baseRef: 'refs/heads/main\ncreate refs/heads/injected' },
      { ...input, expectedBaseSha: 'abc' }, { ...input, olderThanDays: -1 },
      { ...input, olderThanDays: 0.5 }, { ...input, olderThanDays: 36501 },
      { ...input, branches: [] }, { ...input, branches: [input.branches[0], input.branches[0]] },
      { ...input, branches: Array.from({ length: 101 }, (_, i) => ({ ref: `refs/heads/${i}`, expectedSha: 'b'.repeat(40) })) },
      { ...input, branches: [{ ref: 'refs/heads/feature', expectedSha: '--all' }] },
      { ...input, allowUnverified: 'yes' }
    ]) expect(() => validateIpcArgs('repo:cleanup-branches', ['/repo', invalid])).toThrow();
  });
});

describe('artifact maintenance IPC validation', () => {
  const item = { kind: 'stash', id: 'stash@{0}', expectedSha: 'a'.repeat(40) };
  const input = { olderThanDays: 30, items: [item] };
  it('accepts bounded scans and pinned stash and worktree cleanup', () => {
    expect(validateIpcArgs('repo:analyze-artifact-cleanup', ['/repo', { olderThanDays: 0 }])).toEqual(['/repo', { olderThanDays: 0 }]);
    expect(validateIpcArgs('repo:cleanup-artifacts', ['/repo', input])).toEqual(['/repo', input]);
    const worktreeInput = { ...input, items: [{ ...item, kind: 'worktree', id: '/repo/linked' }] };
    expect(validateIpcArgs('repo:cleanup-artifacts', ['/repo', worktreeInput])).toEqual(['/repo', worktreeInput]);
  });
  it('rejects malformed identities, revisions, ages and batches', () => {
    for (const invalid of [
      { ...input, olderThanDays: -1 }, { ...input, olderThanDays: 0.5 }, { ...input, olderThanDays: 36501 },
      { ...input, items: [] }, { ...input, items: [item, item] }, { ...input, items: Array(101).fill(item) },
      { ...input, items: [{ ...item, kind: 'branch' }] }, { ...input, items: [{ ...item, id: '--all' }] },
      { ...input, items: [{ ...item, expectedSha: 'abc' }] }, { ...input, items: [{ ...item, kind: 'worktree', id: '/tmp/\0broken' }] }
    ]) expect(() => validateIpcArgs('repo:cleanup-artifacts', ['/repo', invalid])).toThrow();
  });
});
