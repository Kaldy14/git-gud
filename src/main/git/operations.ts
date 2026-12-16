import { randomUUID } from 'node:crypto';
import pathModule from 'node:path';

import type {
  GitCheckoutTarget,
  GitConflictActionInput,
  GitConflictState,
  GitCreateBranchInput,
  GitDeleteBranchInput,
  GitMergeInput,
  GitOperationResult,
  GitPullInput,
  GitReleaseCreateInput,
  GitPublishBranchWithTagInput,
  GitPushInput,
  GitRemoteCreateInput,
  GitRemoteUpdateInput,
  GitRenameBranchInput,
  GitSetBranchUpstreamInput,
  GitResetInput,
  GitStashPushInput,
  GitStashRefInput,
  GitTagCreateInput,
  GitTagDeleteInput,
  GitTagPushInput,
  GitUndoEntry,
  GitUndoOperation,
  RepoTab
} from '@shared/types';

import { createProfileCommandEnv } from '../profiles';
import { GIT_COMMANDS, gitCommandLabel, type GitCommandId } from './commands/registry';
import {
  assertNoIgnoredUntrackedRebaseContinuationCollisions,
  clearRebaseEditorState,
  createRebaseContinuationEnv,
  rebaseOnto
} from './commands/rebase';
import { GitCommandError, type GitCommandResult, gitExecutor } from './exec';
import { loadConflictState } from './conflicts';
import { loadRemotes, loadStatus } from './repositoryOverview';
import { consumeUndoEntry, loadUndoEntry, recordUndoEntry } from './undo';

type OperationTab = Pick<RepoTab, 'path' | 'assignedProfileId'>;

type ConflictAwareMutationResult = {
  result: GitCommandResult;
  conflictState: GitConflictState;
};

const ZERO_SHA = '0000000000000000000000000000000000000000';
const MAX_BULK_CHERRY_PICK_COMMITS = 100;
const MAX_PARTIAL_STASH_FILES = 1_000;
const COMMIT_WRITE_PATH_BATCH_SIZE = 50;
const NETWORK_GIT_TIMEOUT_MS = 10 * 60 * 1000;

export async function fetchRepository(tab: OperationTab, options: { background?: boolean } = {}): Promise<GitOperationResult> {
  const background = options.background ?? false;
  const env = {
    ...createProfileCommandEnv(tab.assignedProfileId),
    ...(background ? { GIT_TERMINAL_PROMPT: '0' } : {})
  };
  const refsBefore = await fetchRefSnapshot(tab.path, env);
  await gitExecutor.run([
    'fetch', '--prune', '--all',
    ...(background ? ['--no-auto-gc', '--no-write-fetch-head', '--no-write-commit-graph', '--no-recurse-submodules'] : [])
  ], {
    cwd: tab.path,
    kind: background ? 'fetch' : 'mutation',
    env,
    cancellable: true,
    timeoutMs: background ? 60_000 : NETWORK_GIT_TIMEOUT_MS
  });
  const result = await createOperationResult(tab, env, 'fetch', gitCommandLabel('fetch'));
  if (refsBefore === await fetchRefSnapshot(tab.path, env)) {
    result.invalidates = [];
  }
  return result;
}

async function fetchRefSnapshot(repoPath: string, env: NodeJS.ProcessEnv): Promise<string> {
  const result = await gitExecutor.run(
    ['for-each-ref', '--format=%(refname)%00%(objectname)'],
    { cwd: repoPath, env }
  );
  return result.stdout;
}

export async function fetchRemote(tab: OperationTab, remoteInput: string): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const remote = normalizeRequiredName(remoteInput, 'Remote name');
  await assertRemoteExists(tab.path, remote, env);
  await gitExecutor.run(['fetch', '--prune', '--', remote], {
    cwd: tab.path,
    kind: 'mutation',
    env,
    cancellable: true,
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
  return createOperationResult(tab, env, 'fetch', `Fetch ${remote}`);
}

export async function addRemote(
  tab: OperationTab,
  input: GitRemoteCreateInput
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const name = normalizeRequiredName(input.name, 'Remote name');
  const fetchUrl = normalizeRequiredName(input.fetchUrl, 'Fetch URL');
  const pushUrl = input.pushUrl?.trim();

  await gitExecutor.run(['remote', 'add', '--', name, fetchUrl], {
    cwd: tab.path,
    kind: 'mutation',
    env
  });

  if (pushUrl && pushUrl !== fetchUrl) {
    await gitExecutor.run(['remote', 'set-url', '--push', '--', name, pushUrl], {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  }

  return createOperationResult(tab, env, 'remote-add', `Add remote ${name}`);
}

export async function updateRemote(
  tab: OperationTab,
  input: GitRemoteUpdateInput
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const oldName = normalizeRequiredName(input.oldName, 'Existing remote name');
  const name = normalizeRequiredName(input.name, 'Remote name');
  const fetchUrl = normalizeRequiredName(input.fetchUrl, 'Fetch URL');
  const pushUrl = input.pushUrl?.trim();

  await assertRemoteExists(tab.path, oldName, env);

  if (oldName !== name) {
    await gitExecutor.run(['remote', 'rename', '--', oldName, name], {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  }

  await gitExecutor.run(['remote', 'set-url', '--', name, fetchUrl], {
    cwd: tab.path,
    kind: 'mutation',
    env
  });

  if (pushUrl && pushUrl !== fetchUrl) {
    await gitExecutor.run(['remote', 'set-url', '--push', '--', name, pushUrl], {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  } else {
    await gitExecutor.run(['config', '--unset-all', `remote.${name}.pushurl`], {
      cwd: tab.path,
      kind: 'mutation',
      env,
      allowedExitCodes: [0, 5]
    });
  }

  return createOperationResult(
    tab,
    env,
    'remote-edit',
    oldName === name ? `Edit remote ${name}` : `Rename remote ${oldName} to ${name}`
  );
}

export async function removeRemote(tab: OperationTab, remoteInput: string): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const remote = normalizeRequiredName(remoteInput, 'Remote name');
  await assertRemoteExists(tab.path, remote, env);
  await gitExecutor.run(['remote', 'remove', '--', remote], {
    cwd: tab.path,
    kind: 'mutation',
    env
  });
  return createOperationResult(tab, env, 'remote-remove', `Remove remote ${remote}`);
}

export async function pullRepository(
  tab: OperationTab,
  input: GitPullInput,
  onFetchCompleted?: (fetchedAt: string) => void
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);

  return gitExecutor.transaction(tab.path, async () => {
    if (input.stashChanges && !input.expectedBranch?.trim()) {
      throw new Error('The expected branch is required to stash changes and pull.');
    }
    await assertExpectedCurrentBranch(tab.path, input.expectedBranch, env);
    await gitExecutor.run(['fetch'], {
      cwd: tab.path,
      kind: 'mutation',
      env,
      cancellable: true,
      timeoutMs: NETWORK_GIT_TIMEOUT_MS
    });
    onFetchCompleted?.(new Date().toISOString());
    await assertExpectedCurrentBranch(tab.path, input.expectedBranch, env);
    const upstreamCommit = await resolvePullUpstream(tab.path, env);

    const headCommit = await revParseOptional(tab.path, 'HEAD^{commit}', env);

    if (input.mode === 'ff-only' && headCommit && headCommit !== upstreamCommit) {
      await assertCommitIsAncestor(
        tab.path,
        headCommit,
        upstreamCommit,
        env,
        'Pull fast-forward is blocked because the current branch has diverged from its upstream.'
      );
    }

    await assertNoIgnoredTreeCollisions(tab.path, upstreamCommit, env, 'Pull');
    await assertExpectedCurrentBranch(tab.path, input.expectedBranch, env);

    return withSavedLocalChanges(tab, input.stashChanges, `Before pulling ${input.expectedBranch}`, async () => {
      if (input.mode === 'rebase') {
        const result = await rebaseOnto(
          tab,
          { target: upstreamCommit, expectedCurrentBranch: input.expectedBranch },
          { autostash: false }
        );
        return createOperationResult(tab, env, 'pull', 'Pull with rebase', undefined, result.conflictState);
      }

      if (headCommit === upstreamCommit) {
        return createOperationResult(
          tab,
          env,
          'pull',
          input.mode === 'ff' ? 'Pull fast-forward if possible' : 'Pull fast-forward only'
        );
      }

      if (input.mode === 'ff') {
        const { conflictState } = await runMutationAllowingConflicts(
          tab,
          ['merge', '--ff', '--no-edit', upstreamCommit],
          env
        );
        return createOperationResult(
          tab,
          env,
          'pull',
          'Pull fast-forward if possible',
          undefined,
          conflictState
        );
      }

      await gitExecutor.run(['merge', '--ff-only', upstreamCommit], {
        cwd: tab.path,
        kind: 'mutation',
        env
      });
      return createOperationResult(tab, env, 'pull', 'Pull fast-forward only');
    });
  });
}

export async function pushRepository(tab: OperationTab, input: GitPushInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);

  if (input.target) {
    return pushRepositoryToExactTarget(tab, input, env);
  }

  const args = ['push'];

  if (input.branch) {
    const branchName = normalizeRequiredName(input.branch, 'Branch name');
    await assertValidBranchName(tab.path, branchName, env);
    await revParse(tab.path, `refs/heads/${branchName}^{commit}`, env);

    const remotes = await loadRemotes(tab.path, env);
    const upstream = await branchUpstream(tab.path, branchName, env);
    const upstreamRemote = upstream
      ? [...remotes]
          .sort((left, right) => right.name.length - left.name.length)
          .find((candidate) => upstream.startsWith(`${candidate.name}/`))
      : undefined;
    const remote = upstreamRemote ?? remotes.find((candidate) => candidate.name === 'origin') ?? remotes[0];

    if (!remote) {
      throw new Error('Push requires a configured Git remote.');
    }

    const remoteBranchName = upstreamRemote && upstream
      ? upstream.slice(upstreamRemote.name.length + 1)
      : branchName;

    if (!upstreamRemote) {
      args.push('-u');
    }

    args.push('--', remote.name, `refs/heads/${branchName}:refs/heads/${remoteBranchName}`);
    await gitExecutor.run(args, {
      cwd: tab.path,
      kind: 'mutation',
      env,
      cancellable: true,
      timeoutMs: NETWORK_GIT_TIMEOUT_MS
    });
    return createOperationResult(
      tab,
      env,
      'push',
      `Push ${branchName} to ${remote.name}`
    );
  }

  const currentBranch = await currentBranchName(tab.path, env);

  if (currentBranch) {
    const upstream = await branchUpstream(tab.path, currentBranch, env);

    if (!upstream) {
      const remotes = await loadRemotes(tab.path, env);
      const remote = remotes.find((candidate) => candidate.name === 'origin') ?? remotes[0];

      if (remote) {
        args.push('-u', remote.name, currentBranch);
      }
    }
  }

  await gitExecutor.run(args, {
    cwd: tab.path,
    kind: 'mutation',
    env,
    cancellable: true,
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
  return createOperationResult(tab, env, 'push', 'Push');
}

export async function publishBranchWithTag(
  tab: OperationTab,
  input: GitPublishBranchWithTagInput
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const branchName = normalizeRequiredName(input.branch, 'Branch name');
  const tagName = normalizeRequiredName(input.tagName, 'Tag name');
  const expectedLocalSha = normalizeExpectedCommitSha(input.expectedLocalSha, 'Expected local SHA');
  await assertValidBranchName(tab.path, branchName, env);
  await assertValidTagName(tab.path, tagName, env);

  const branchSha = await revParse(tab.path, `refs/heads/${branchName}^{commit}`, env);

  if (branchSha !== expectedLocalSha) {
    throw new Error(`Branch ${branchName} changed before it could be pushed. Refresh and try again.`);
  }

  const remotes = await loadRemotes(tab.path, env);
  const upstream = await branchUpstream(tab.path, branchName, env);
  const upstreamRemote = upstream
    ? [...remotes]
        .sort((left, right) => right.name.length - left.name.length)
        .find((candidate) => upstream.startsWith(`${candidate.name}/`))
    : undefined;
  const remote = upstreamRemote ?? remotes.find((candidate) => candidate.name === 'origin') ?? remotes[0];

  if (!remote) {
    throw new Error('Push requires a configured Git remote.');
  }

  const remoteBranchName = upstreamRemote && upstream
    ? upstream.slice(upstreamRemote.name.length + 1)
    : branchName;
  await pushRepositoryToExactTarget(tab, {
    forceWithLease: false,
    branch: branchName,
    expectedLocalSha,
    target: {
      remote: remote.name,
      branch: remoteBranchName,
      setUpstream: !upstreamRemote
    }
  }, env);
  const tagResult = await createTag(tab, {
    name: tagName,
    targetSha: branchSha,
    annotated: true,
    pushRemote: remote.name
  });

  return createOperationResult(
    tab,
    env,
    'tag-create',
    `Push ${branchName}, create tag ${tagName}, and push tag to ${remote.name}`,
    tagResult.undoEntry
  );
}

async function pushRepositoryToExactTarget(
  tab: OperationTab,
  input: Extract<GitPushInput, { expectedLocalSha: string }>,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitOperationResult> {
  const branchName = normalizeRequiredName(input.branch, 'Branch name');
  const remoteName = normalizeRequiredName(input.target.remote, 'Remote name');
  const remoteBranchName = normalizeRequiredName(input.target.branch, 'Remote branch name');
  const expectedLocalSha = normalizeExpectedCommitSha(input.expectedLocalSha, 'Expected local SHA');
  const expectedRemoteSha = input.forceWithLease
    ? normalizeExpectedCommitSha(input.target.expectedSha, 'Expected remote SHA')
    : undefined;

  await assertValidBranchName(tab.path, branchName, env);
  await assertValidBranchName(tab.path, remoteBranchName, env);
  await assertRemoteExists(tab.path, remoteName, env);

  const actualLocalSha = await revParse(tab.path, `refs/heads/${branchName}^{commit}`, env);

  if (actualLocalSha.toLowerCase() !== expectedLocalSha.toLowerCase()) {
    throw new Error(
      `${branchName} changed after force push was offered. Review the updated branch and try again.`
    );
  }

  const remoteRef = `refs/heads/${remoteBranchName}`;
  const args = ['push'];

  if (expectedRemoteSha) {
    args.push(`--force-with-lease=${remoteRef}:${expectedRemoteSha}`);
  }

  if (input.target.setUpstream) {
    args.push('-u');
  }

  args.push('--', remoteName, `refs/heads/${branchName}:${remoteRef}`);
  await gitExecutor.run(args, {
    cwd: tab.path,
    kind: 'mutation',
    env,
    cancellable: true,
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });

  return createOperationResult(
    tab,
    env,
    'push',
    `${input.forceWithLease ? 'Push with lease' : 'Push'} ${branchName} to ${remoteName}`
  );
}

export async function createBranch(tab: OperationTab, input: GitCreateBranchInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const branchName = normalizeRequiredName(input.name, 'Branch name');
  const startPoint = input.startPoint?.trim() || 'HEAD';
  await assertValidBranchName(tab.path, branchName, env);
  const startCommit = await revParse(tab.path, `${startPoint}^{commit}`, env);
  const [headBefore, branchBefore] = await Promise.all([
    revParseOptional(tab.path, 'HEAD', env),
    currentBranchName(tab.path, env)
  ]);
  const createArgs = input.checkout
    ? ['checkout', '--no-overwrite-ignore', '-b', branchName, startCommit]
    : ['branch', branchName, startCommit];
  await gitExecutor.run(createArgs, { cwd: tab.path, kind: 'mutation', env });

  const [targetSha, headAfter, branchAfter] = await Promise.all([
    revParseOptional(tab.path, `refs/heads/${branchName}`, env),
    revParseOptional(tab.path, 'HEAD', env),
    currentBranchName(tab.path, env)
  ]);
  const undoEntry = targetSha
    ? recordUndo(
        tab,
        'branch-create',
        `Undo create branch ${branchName}`,
        {
          refName: branchName,
          targetSha,
          headBefore,
          headAfter,
          branchBefore,
          branchAfter
        }
      )
    : undefined;

  return createOperationResult(
    tab,
    env,
    'branch-create',
    input.checkout ? `Create and checkout ${branchName}` : `Create branch ${branchName}`,
    undoEntry
  );
}

export async function renameBranch(tab: OperationTab, input: GitRenameBranchInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const oldName = normalizeRequiredName(input.oldName, 'Old branch name');
  const newName = normalizeRequiredName(input.newName, 'New branch name');
  await assertValidBranchName(tab.path, newName, env);

  const targetSha = await revParse(tab.path, `refs/heads/${oldName}`, env);
  await gitExecutor.run(['branch', '-m', oldName, newName], { cwd: tab.path, kind: 'mutation', env });
  const undoEntry = recordUndo(tab, 'branch-rename', `Undo rename branch ${newName}`, {
    refName: oldName,
    refNameAfter: newName,
    targetSha
  });

  return createOperationResult(tab, env, 'branch-rename', `Rename branch ${oldName} to ${newName}`, undoEntry);
}

export async function setBranchUpstream(
  tab: OperationTab,
  input: GitSetBranchUpstreamInput
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const branchName = normalizeRequiredName(input.branch, 'Branch name');
  const upstream = normalizeRequiredName(input.upstream, 'Upstream branch');
  await assertValidBranchName(tab.path, branchName, env);
  await gitExecutor.run(['check-ref-format', `refs/remotes/${upstream}`], { cwd: tab.path, env });
  await Promise.all([
    revParse(tab.path, `refs/heads/${branchName}^{commit}`, env),
    revParse(tab.path, `refs/remotes/${upstream}^{commit}`, env)
  ]);
  await gitExecutor.run(['branch', `--set-upstream-to=${upstream}`, '--', branchName], {
    cwd: tab.path,
    kind: 'mutation',
    env
  });

  const configuredUpstream = await branchUpstream(tab.path, branchName, env);

  if (configuredUpstream !== upstream) {
    throw new Error(`Branch ${branchName} did not start tracking ${upstream}.`);
  }

  return createOperationResult(
    tab,
    env,
    'branch-set-upstream',
    `Set upstream for ${branchName} to ${upstream}`
  );
}

export async function deleteBranch(tab: OperationTab, input: GitDeleteBranchInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const localName = input.localName ? normalizeRequiredName(input.localName, 'Local branch name') : undefined;
  const remote = input.remote
    ? {
        name: normalizeRequiredName(input.remote.name, 'Remote name'),
        branch: normalizeRequiredName(input.remote.branch, 'Remote branch name')
      }
    : undefined;

  if (!localName && !remote) {
    throw new Error('Choose a local or remote branch to delete.');
  }

  if (remote) {
    await assertValidBranchName(tab.path, remote.branch, env);
  }

  const localSnapshot = localName
    ? {
        targetSha: await revParse(tab.path, `refs/heads/${localName}`, env),
        upstream: await branchUpstream(tab.path, localName, env)
      }
    : undefined;

  if (localName) {
    await gitExecutor.run(['branch', input.force ? '-D' : '-d', localName], { cwd: tab.path, kind: 'mutation', env });
  }

  try {
    if (remote) {
      await gitExecutor.run(['push', remote.name, '--delete', remote.branch], {
        cwd: tab.path,
        kind: 'mutation',
        env,
        cancellable: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      });
    }
  } catch (error) {
    if (localName && localSnapshot) {
      await restoreDeletedBranch(tab.path, localName, localSnapshot.targetSha, localSnapshot.upstream, env);
    }

    throw error;
  }

  const deletedRemoteRef = remote ? `${remote.name}/${remote.branch}` : undefined;
  const undoEntry = localName && localSnapshot
    ? recordUndo(tab, 'branch-delete', `Undo delete branch ${localName}`, {
        refName: localName,
        ...(localSnapshot.upstream && localSnapshot.upstream !== deletedRemoteRef
          ? { upstream: localSnapshot.upstream }
          : {}),
        targetSha: localSnapshot.targetSha
      })
    : undefined;
  const label = localName && remote
    ? `Delete ${localName} and ${deletedRemoteRef}`
    : `Delete branch ${localName ?? deletedRemoteRef}`;

  return createOperationResult(tab, env, 'branch-delete', label, undoEntry);
}

export async function checkoutRef(tab: OperationTab, target: GitCheckoutTarget): Promise<GitOperationResult> {
  if (target.kind === 'remote-reset') {
    return gitExecutor.transaction(tab.path, () => resetLocalBranchToRemote(tab, target));
  }

  const env = createProfileCommandEnv(tab.assignedProfileId);
  const before = await currentHeadState(tab.path, env);
  const args = checkoutArgs(target);
  await gitExecutor.run(args, { cwd: tab.path, kind: 'mutation', env });
  const after = await currentHeadState(tab.path, env);
  const shouldRecordUndo = Boolean(
    before.head &&
      after.head &&
      (before.head !== after.head || before.branch !== after.branch)
  );
  const undoEntry = shouldRecordUndo
    ? recordUndo(tab, 'checkout', 'Undo checkout', {
        headBefore: before.head,
        headAfter: after.head,
        branchBefore: before.branch,
        branchAfter: after.branch
      })
    : undefined;

  return createOperationResult(tab, env, 'checkout', `Checkout ${checkoutTargetLabel(target)}`, undoEntry);
}

async function resetLocalBranchToRemote(
  tab: OperationTab,
  target: Extract<GitCheckoutTarget, { kind: 'remote-reset' }>
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const remoteName = normalizeRequiredName(target.name, 'Remote branch name');
  const localName = normalizeRequiredName(target.localName, 'Local branch name');
  await assertValidBranchName(tab.path, localName, env);
  if (target.stashChanges) {
    await assertExpectedCurrentBranch(tab.path, localName, env);
  }

  const localHeadBefore = await revParseOptional(tab.path, `refs/heads/${localName}^{commit}`, env);

  if (!localHeadBefore) {
    throw new Error(`Local branch ${localName} does not exist.`);
  }

  const remoteRef = `refs/remotes/${remoteName}`;
  const remoteHead = await revParse(tab.path, `${remoteRef}^{commit}`, env);
  await assertNoIgnoredTreeCollisions(tab.path, remoteHead, env, `Reset ${localName} to ${remoteName}`);
  return withSavedLocalChanges(tab, target.stashChanges, `Before resetting ${localName} to ${remoteName}`, async () => {
    await assertCleanWorktreeAndIndex(
      tab.path,
      env,
      `Reset ${localName} is blocked while the repository has index or working-tree changes. Stash or commit them first.`
    );
    await gitExecutor.run(
      ['checkout', '--no-overwrite-ignore', '-B', localName, remoteRef],
      { cwd: tab.path, kind: 'mutation', env }
    );
    const headAfter = await revParseOptional(tab.path, 'HEAD', env);
    const undoEntry = headAfter && localHeadBefore !== headAfter
      ? recordUndo(tab, 'reset', `Undo reset ${localName} to ${remoteName}`, {
          headBefore: localHeadBefore,
          headAfter,
          resetMode: 'hard',
          affectedRefs: [`refs/heads/${localName}`],
          warning: 'Undo restores the previous local branch tip and is only available while the index and working tree remain clean.'
        })
      : undefined;

    return createOperationResult(
      tab,
      env,
      'checkout',
      `Reset ${localName} to ${remoteName}`,
      undoEntry
    );
  });
}

async function withSavedLocalChanges(
  tab: OperationTab,
  saveChanges: boolean | undefined,
  message: string,
  action: () => Promise<GitOperationResult>
): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  let saved = false;
  try {
    if (saveChanges) {
      const before = await revParseOptional(tab.path, 'refs/stash', env);
      try {
        await stashPush(tab, { message, includeUntracked: true });
      } finally {
        // Even a failed stash command can have saved work before a later step failed.
        saved = before !== await revParseOptional(tab.path, 'refs/stash', env);
      }
      await assertCleanWorktreeAndIndex(tab.path, env, 'Some local changes could not be stashed. Review the remaining changes before retrying.');
    }
    const result = await action();
    if (saved && result.operation) {
      result.operation.message = [result.operation.message, 'Your local changes are saved in Stashes. Apply them when you are ready.'].filter(Boolean).join('\n');
    }
    return result;
  } catch (error) {
    if (saved) {
      throw new Error(`${error instanceof Error ? error.message : 'Git operation failed.'}\nYour local changes are saved in Stashes and have not been reapplied.`, { cause: error });
    }
    throw error;
  }
}

export async function mergeRef(tab: OperationTab, input: GitMergeInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const ref = normalizeRequiredName(input.ref, 'Merge ref');
  await assertNoIgnoredMergeCollisions(tab.path, ref, env, `Merge ${ref}`);
  await assertExpectedCurrentBranch(tab.path, input.expectedCurrentBranch, env);
  const headBefore = await revParseOptional(tab.path, 'HEAD', env);
  const { conflictState } = await runMutationAllowingConflicts(tab, ['merge', '--no-edit', ref], env);
  const headAfter = await revParseOptional(tab.path, 'HEAD', env);
  const undoEntry =
    !conflictState.isActive && headBefore && headAfter && headBefore !== headAfter
      ? recordUndo(tab, 'merge', `Undo merge ${ref}`, {
          headBefore,
          headAfter,
          affectedRefs: ['HEAD'],
          warning: 'Undo moves the current branch back before this merge and is disabled after the merge is published.'
        })
      : undefined;

  return createOperationResult(tab, env, 'merge', `Merge ${ref}`, undoEntry, conflictState);
}

export async function createRelease(tab: OperationTab, input: GitReleaseCreateInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const name = normalizeRequiredName(input.name, 'Tag name');
  await assertValidTagName(tab.path, name, env);
  await assertRemoteExists(tab.path, 'origin', env);
  // Fetch main explicitly even when origin's configured fetch refspec excludes it.
  // Disable tag pruning and auto-follow so unrelated local tags remain untouched.
  await gitExecutor.run([
    'fetch', '--no-tags', '--no-prune', '--no-prune-tags', '--no-recurse-submodules', '--refmap=',
    '--', 'origin', '+refs/heads/main:refs/remotes/origin/main'
  ], {
    cwd: tab.path,
    kind: 'mutation',
    env,
    cancellable: true,
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
  const targetSha = await revParse(tab.path, 'refs/remotes/origin/main^{commit}', env);
  const result = await createTag(tab, { name, targetSha, annotated: true, pushRemote: 'origin' });

  if (result.operation) {
    result.operation.label = `Create release ${name} from origin/main and push to origin`;
  }

  return result;
}

export async function createTag(tab: OperationTab, input: GitTagCreateInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const tagName = normalizeRequiredName(input.name, 'Tag name');
  const target = input.targetSha?.trim() || 'HEAD';
  const remoteName = input.pushRemote
    ? normalizeRequiredName(input.pushRemote, 'Remote name')
    : undefined;
  await assertValidTagName(tab.path, tagName, env);
  const targetSha = await revParse(tab.path, target, env);
  const tagRef = `refs/tags/${tagName}`;

  if (remoteName) {
    await assertRemoteExists(tab.path, remoteName, env);
  }

  if (input.annotated) {
    await gitExecutor.run(
      ['tag', '--annotate', '--no-sign', '--message=', '--', tagName, targetSha],
      { cwd: tab.path, kind: 'mutation', env }
    );
  } else {
    await gitExecutor.run(['update-ref', tagRef, targetSha, ZERO_SHA], {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  }

  const createdRefSha = await revParse(tab.path, tagRef, env);
  const createdTarget = input.annotated
    ? await revParse(tab.path, `${tagRef}^{}`, env)
    : createdRefSha;

  if (createdTarget !== targetSha) {
    throw new Error(`Tag ${tagName} was not created at the requested target.`);
  }

  const undoEntry = recordUndo(tab, 'tag-create', `Undo create tag ${tagName}`, {
    refName: tagName,
    targetSha: createdRefSha,
    affectedRefs: [tagRef],
    ...(remoteName
      ? { warning: `Undo removes only the local tag. The pushed tag remains on ${remoteName}.` }
      : {})
  });

  if (remoteName) {
    try {
      await pushTagRef(tab.path, tagName, remoteName, env);
    } catch (error) {
      if (error instanceof GitCommandError) {
        error.message = `Tag ${tagName} was created locally, but pushing it to ${remoteName} failed. Push the existing tag to retry.\n${error.message}`;
      }
      throw error;
    }
  }

  const label = remoteName
    ? `Create${input.annotated ? ' annotated' : ''} tag ${tagName} and push to ${remoteName}`
    : `Create${input.annotated ? ' annotated' : ''} tag ${tagName}`;

  return createOperationResult(tab, env, 'tag-create', label, undoEntry);
}

export async function pushTag(tab: OperationTab, input: GitTagPushInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const tagName = normalizeRequiredName(input.name, 'Tag name');
  const remoteName = normalizeRequiredName(input.remote, 'Remote name');
  await assertValidTagName(tab.path, tagName, env);
  await pushTagRef(tab.path, tagName, remoteName, env);

  return createOperationResult(tab, env, 'tag-push', `Push tag ${tagName} to ${remoteName}`);
}

export async function deleteTag(tab: OperationTab, input: GitTagDeleteInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const tagName = normalizeRequiredName(input.name, 'Tag name');
  await assertValidTagName(tab.path, tagName, env);
  const tagRef = `refs/tags/${tagName}`;
  const deletesLocal = input.target !== 'remote';
  const remoteName = input.target === 'local' ? undefined : normalizeRequiredName(input.remote, 'Remote name');
  const targetSha = deletesLocal ? await revParse(tab.path, tagRef, env) : undefined;

  if (remoteName) {
    const remotes = await loadRemotes(tab.path, env);

    if (!remotes.some((remote) => remote.name === remoteName)) {
      throw new Error(`Remote ${remoteName} does not exist.`);
    }
  }

  if (targetSha) {
    await gitExecutor.run(['update-ref', '-d', tagRef, targetSha], { cwd: tab.path, kind: 'mutation', env });
  }

  try {
    if (remoteName) {
      await gitExecutor.run(['push', '--', remoteName, `:${tagRef}`], {
        cwd: tab.path,
        kind: 'mutation',
        env,
        cancellable: true,
        timeoutMs: NETWORK_GIT_TIMEOUT_MS
      });
    }
  } catch (error) {
    if (targetSha) {
      await gitExecutor.run(['update-ref', tagRef, targetSha, ZERO_SHA], { cwd: tab.path, kind: 'mutation', env });
    }

    throw error;
  }

  if (deletesLocal && await revParseOptional(tab.path, tagRef, env)) {
    throw new Error(`Tag ${tagName} was not deleted locally.`);
  }

  const undoEntry = targetSha
    ? recordUndo(tab, 'tag-delete', `Undo delete tag ${tagName}`, {
        refName: tagName,
        targetSha,
        affectedRefs: [tagRef]
      })
    : undefined;
  const label = input.target === 'local'
    ? `Delete tag ${tagName} locally`
    : input.target === 'remote'
      ? `Delete tag ${tagName} from ${remoteName}`
      : `Delete tag ${tagName} locally and from ${remoteName}`;

  return createOperationResult(tab, env, 'tag-delete', label, undoEntry);
}

export async function stashPush(tab: OperationTab, input: GitStashPushInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const requestedPaths = input.paths ? [...new Set(input.paths)] : undefined;
  let args = requestedPaths ? ['--literal-pathspecs', 'stash', 'push'] : ['stash', 'push'];
  let stashPathspec = requestedPaths;

  if (requestedPaths) {
    if (requestedPaths.length === 0) {
      throw new Error('Select at least one changed file to stash.');
    }
    if (requestedPaths.length > MAX_PARTIAL_STASH_FILES) {
      throw new Error(`A partial stash can contain at most ${MAX_PARTIAL_STASH_FILES} files.`);
    }

    requestedPaths.forEach(assertSafeRepositoryRelativePath);
    const status = await loadStatus(tab.path, env);
    const statusByPath = new Map(status.files.map((candidate) => [candidate.path, candidate]));
    const selectedFiles = requestedPaths.map((path) => {
      const file = statusByPath.get(path);
      if (!file || file.status === 'ignored') {
        throw new Error(`No changed file was found for ${path}.`);
      }
      if (file.status === 'untracked' && !input.includeUntracked) {
        throw new Error(`Include untracked files to stash ${path}.`);
      }
      return file;
    });

    if (selectedFiles.some((file) => file.originalPath)) {
      const selectedPathSet = new Set(selectedFiles.map((file) => file.path));
      const exclusions = status.files
        .filter((file) => !selectedPathSet.has(file.path))
        .flatMap((file) => file.originalPath ? [file.originalPath, file.path] : [file.path]);
      args = ['stash', 'push'];
      stashPathspec = [
        ':(top,glob)**',
        ...[...new Set(exclusions)].map((path) => `:(top,exclude,literal)${path}`)
      ];
    } else {
      stashPathspec = selectedFiles.map((file) => file.path);
    }
  }

  if (input.includeUntracked) {
    args.push('--include-untracked');
  }

  if (input.message?.trim()) {
    args.push('-m', input.message.trim());
  }

  if (stashPathspec) {
    args.push('--', ...stashPathspec);
  }

  await gitExecutor.run(args, { cwd: tab.path, kind: 'mutation', env });
  return createOperationResult(
    tab,
    env,
    'stash-push',
    requestedPaths ? `Stash ${requestedPaths.length} files` : 'Stash changes'
  );
}

export async function stashApply(tab: OperationTab, input: GitStashRefInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const selector = normalizeRequiredName(input.selector, 'Stash selector');
  await assertStashSelectorMatches(tab.path, selector, input.expectedSha, env);
  await assertNoIgnoredPathCollisions(tab.path, await stashWritePaths(tab.path, selector, env), env, `Apply ${selector}`);
  const { conflictState } = await runMutationAllowingConflicts(tab, ['stash', 'apply', selector], env);
  return createOperationResult(tab, env, 'stash-apply', `Apply ${selector}`, undefined, conflictState);
}

export async function stashPop(tab: OperationTab, input: GitStashRefInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const selector = normalizeRequiredName(input.selector, 'Stash selector');
  await assertStashSelectorMatches(tab.path, selector, input.expectedSha, env);
  await assertNoIgnoredPathCollisions(tab.path, await stashWritePaths(tab.path, selector, env), env, `Pop ${selector}`);
  const { conflictState } = await runMutationAllowingConflicts(tab, ['stash', 'pop', selector], env);
  return createOperationResult(tab, env, 'stash-pop', `Pop ${selector}`, undefined, conflictState);
}

export async function stashDrop(tab: OperationTab, input: GitStashRefInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const selector = normalizeRequiredName(input.selector, 'Stash selector');
  await assertStashSelectorMatches(tab.path, selector, input.expectedSha, env);
  await gitExecutor.run(['stash', 'drop', selector], { cwd: tab.path, kind: 'mutation', env });
  return createOperationResult(tab, env, 'stash-drop', `Drop ${selector}`);
}

export async function cherryPickCommits(tab: OperationTab, shas: string[]): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const targetShas = shas.map((sha, index) => normalizeRequiredName(sha, `Commit SHA ${index + 1}`));
  const firstTargetSha = targetShas[0];

  if (!firstTargetSha) {
    throw new Error('Select at least one commit to cherry-pick.');
  }

  if (targetShas.length > MAX_BULK_CHERRY_PICK_COMMITS) {
    throw new Error(`Select no more than ${MAX_BULK_CHERRY_PICK_COMMITS} commits to cherry-pick at once.`);
  }

  if (new Set(targetShas).size !== targetShas.length) {
    throw new Error('Each commit can only be cherry-picked once per operation.');
  }

  const operationLabel =
    targetShas.length === 1
      ? `Cherry-pick ${firstTargetSha.slice(0, 8)}`
      : `Cherry-pick ${targetShas.length} commits`;
  const writePaths = await commitsWritePaths(tab.path, targetShas, env);
  await assertNoIgnoredPathCollisions(
    tab.path,
    writePaths,
    env,
    operationLabel
  );
  const headBefore = await revParseOptional(tab.path, 'HEAD', env);
  const { conflictState } = await runMutationAllowingConflicts(tab, ['cherry-pick', ...targetShas], env);
  const headAfter = await revParseOptional(tab.path, 'HEAD', env);
  const undoEntry =
    !conflictState.isActive && headBefore && headAfter && headBefore !== headAfter
      ? recordUndo(tab, 'commit', `Undo ${operationLabel.toLowerCase()}`, {
          headBefore,
          headAfter
        })
      : undefined;

  return createOperationResult(tab, env, 'cherry-pick', operationLabel, undoEntry, conflictState);
}

export async function revertCommit(tab: OperationTab, sha: string): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const targetSha = normalizeRequiredName(sha, 'Commit SHA');
  await assertNoIgnoredPathCollisions(
    tab.path,
    await commitWritePaths(tab.path, targetSha, 'revert', env),
    env,
    `Revert ${targetSha.slice(0, 8)}`
  );
  const headBefore = await revParseOptional(tab.path, 'HEAD', env);
  const { conflictState } = await runMutationAllowingConflicts(tab, ['revert', '--no-edit', targetSha], env);
  const headAfter = await revParseOptional(tab.path, 'HEAD', env);
  const undoEntry =
    !conflictState.isActive && headBefore && headAfter && headBefore !== headAfter
      ? recordUndo(tab, 'commit', `Undo revert ${targetSha.slice(0, 8)}`, {
          headBefore,
          headAfter
        })
      : undefined;

  return createOperationResult(tab, env, 'revert', `Revert ${targetSha.slice(0, 8)}`, undoEntry, conflictState);
}

export async function resetToCommit(tab: OperationTab, input: GitResetInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const target = normalizeRequiredName(input.target, 'Reset target');

  if (input.mode === 'hard') {
    await assertCleanWorktreeAndIndex(
      tab.path,
      env,
      'Hard reset is blocked while the repository has index or working-tree changes. Stash or commit them first.'
    );
    await assertNoIgnoredTreeCollisions(tab.path, target, env, `Hard reset to ${target.slice(0, 8)}`);
  }

  const headBefore = await revParseOptional(tab.path, 'HEAD', env);
  await gitExecutor.run(['reset', `--${input.mode}`, target], { cwd: tab.path, kind: 'mutation', env });
  const headAfter = await revParseOptional(tab.path, 'HEAD', env);
  const undoEntry =
    headBefore && headAfter && headBefore !== headAfter
      ? recordUndo(tab, 'reset', `Undo reset ${input.mode} to ${target.slice(0, 8)}`, {
          headBefore,
          headAfter,
          resetMode: input.mode,
          affectedRefs: ['HEAD'],
          warning:
            input.mode === 'hard'
              ? 'Undo uses a hard reset and is only available while the index and working tree remain clean.'
              : 'Undo moves HEAD and restores the previous reset mode.'
        })
      : undefined;

  return createOperationResult(tab, env, 'reset', `Reset ${input.mode} to ${target.slice(0, 8)}`, undoEntry);
}

export async function resolveConflict(tab: OperationTab, input: GitConflictActionInput): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const conflictState = await loadConflictState(tab.path, env);

  if (!conflictState.operation) {
    throw new Error('No merge, rebase, cherry-pick, or revert operation is in progress.');
  }

  if (input.action === 'skip' && !conflictState.canSkip) {
    throw new Error(`${conflictState.operation} cannot be skipped.`);
  }

  if (conflictState.operation === 'rebase' && input.action !== 'abort') {
    await assertNoIgnoredUntrackedRebaseContinuationCollisions(tab.path, env);
  }

  const args = conflictActionArgs(conflictState.operation, input.action);
  const commandEnv =
    conflictState.operation === 'rebase' && input.action !== 'abort'
      ? await createRebaseContinuationEnv(tab.path, env)
      : conflictState.operation === 'merge' && input.action === 'continue'
        ? { ...env, GIT_EDITOR: 'true' }
        : env;

  await gitExecutor.run(args, { cwd: tab.path, kind: 'mutation', env: commandEnv });

  const resolvedConflictState = await loadConflictState(tab.path, commandEnv);

  if (conflictState.operation === 'rebase' && input.action === 'abort') {
    // Git already restored the branch; stale auxiliary editor state must not turn a successful abort into a failure.
    await clearRebaseEditorState(tab.path, env).catch(() => undefined);
  } else if (conflictState.operation === 'rebase' && resolvedConflictState.operation !== 'rebase') {
    await clearRebaseEditorState(tab.path, env);
  }

  return createOperationResult(
    tab,
    env,
    'conflict-resolve',
    `${capitalize(input.action)} ${conflictState.operation}`,
    undefined,
    resolvedConflictState
  );
}

export async function undoOperation(tab: OperationTab, undoId: string): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const undoEntry = await loadUndoEntry(tab.path, undoId, env);

  if (!undoEntry) {
    throw new Error('Undo entry was not found.');
  }

  if (undoEntry.staleReason) {
    throw new Error(undoEntry.staleReason);
  }

  await runUndoCommand(tab.path, undoEntry, env);
  consumeUndoEntry(tab.path, undoId);
  return createOperationResult(tab, env, 'undo', undoEntry.label);
}

export function createUndoEntryForCommit(
  tab: OperationTab,
  operation: Extract<GitUndoOperation, 'commit' | 'amend'>,
  label: string,
  headBefore: string | undefined,
  headAfter: string | undefined
): GitUndoEntry | undefined {
  if (!headBefore || !headAfter || headBefore === headAfter) {
    return undefined;
  }

  return recordUndo(tab, operation, label, {
    headBefore,
    headAfter
  });
}

export async function getCurrentHead(repoPath: string, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
  return revParseOptional(repoPath, 'HEAD', env);
}

async function runUndoCommand(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  switch (entry.operation) {
    case 'commit':
    case 'amend':
      await runUndoCommit(repoPath, entry, env);
      return;
    case 'branch-create':
      await runUndoBranchCreate(repoPath, entry, env);
      return;
    case 'branch-delete':
      await runUndoBranchDelete(repoPath, entry, env);
      return;
    case 'branch-rename':
      await runUndoBranchRename(repoPath, entry, env);
      return;
    case 'checkout':
      await runUndoCheckout(repoPath, entry, env);
      return;
    case 'merge':
      await runUndoMerge(repoPath, entry, env);
      return;
    case 'reset':
      await runUndoReset(repoPath, entry, env);
      return;
    case 'tag-create':
      await runUndoTagCreate(repoPath, entry, env);
      return;
    case 'tag-delete':
      await runUndoTagDelete(repoPath, entry, env);
  }
}

async function runUndoCommit(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.headBefore) {
    throw new Error('Undo metadata is missing the previous HEAD.');
  }

  await gitExecutor.run(['reset', '--soft', entry.headBefore], { cwd: repoPath, kind: 'mutation', env });
}

async function runUndoBranchCreate(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.refName) {
    throw new Error('Undo metadata is missing the branch name.');
  }

  const currentBranch = await currentBranchName(repoPath, env);

  if (currentBranch === entry.refName) {
    await checkoutPreviousHead(repoPath, entry, env);
  }

  await gitExecutor.run(['branch', '-D', entry.refName], { cwd: repoPath, kind: 'mutation', env });
}

async function runUndoBranchDelete(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.refName || !entry.targetSha) {
    throw new Error('Undo metadata is missing the deleted branch.');
  }

  await restoreDeletedBranch(repoPath, entry.refName, entry.targetSha, entry.upstream, env);
}

async function restoreDeletedBranch(
  repoPath: string,
  branchName: string,
  targetSha: string,
  upstream: string | undefined,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  await gitExecutor.run(['branch', branchName, targetSha], { cwd: repoPath, kind: 'mutation', env });

  if (upstream) {
    await gitExecutor.run(['branch', '--set-upstream-to', upstream, branchName], {
      cwd: repoPath,
      kind: 'mutation',
      env
    });
  }
}

async function runUndoBranchRename(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.refName || !entry.refNameAfter) {
    throw new Error('Undo metadata is missing the renamed branch.');
  }

  await gitExecutor.run(['branch', '-m', entry.refNameAfter, entry.refName], { cwd: repoPath, kind: 'mutation', env });
}

async function runUndoCheckout(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  await checkoutPreviousHead(repoPath, entry, env);
}

async function runUndoMerge(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.headBefore) {
    throw new Error('Undo metadata is missing the pre-merge HEAD.');
  }

  await assertNoIgnoredTreeCollisions(repoPath, entry.headBefore, env, 'Undo merge');
  await gitExecutor.run(['reset', '--merge', entry.headBefore], { cwd: repoPath, kind: 'mutation', env });
}

async function runUndoReset(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.headBefore) {
    throw new Error('Undo metadata is missing the pre-reset HEAD.');
  }

  if (entry.resetMode === 'hard') {
    await assertCleanWorktreeAndIndex(
      repoPath,
      env,
      'Undo hard reset is blocked because the index or working tree changed after the reset.'
    );
    await assertNoIgnoredTreeCollisions(repoPath, entry.headBefore, env, 'Undo hard reset');
  }

  await gitExecutor.run(['reset', `--${entry.resetMode ?? 'mixed'}`, entry.headBefore], {
    cwd: repoPath,
    kind: 'mutation',
    env
  });
}

async function runUndoTagCreate(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.refName || !entry.targetSha) {
    throw new Error('Undo metadata is missing the tag name.');
  }

  await gitExecutor.run(['update-ref', '-d', `refs/tags/${entry.refName}`, entry.targetSha], {
    cwd: repoPath,
    kind: 'mutation',
    env
  });
}

async function runUndoTagDelete(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.refName || !entry.targetSha) {
    throw new Error('Undo metadata is missing the deleted tag.');
  }

  await gitExecutor.run(['update-ref', `refs/tags/${entry.refName}`, entry.targetSha, ZERO_SHA], {
    cwd: repoPath,
    kind: 'mutation',
    env
  });
}

async function checkoutPreviousHead(
  repoPath: string,
  entry: GitUndoEntry,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!entry.headBefore) {
    throw new Error('Undo metadata is missing the previous checkout target.');
  }

  const previousBranchHead = entry.branchBefore
    ? await revParseOptional(repoPath, `refs/heads/${entry.branchBefore}`, env)
    : undefined;
  const target = entry.branchBefore && previousBranchHead === entry.headBefore ? entry.branchBefore : entry.headBefore;

  await gitExecutor.run(['checkout', '--no-overwrite-ignore', target], { cwd: repoPath, kind: 'mutation', env });
}

async function runMutationAllowingConflicts(
  tab: OperationTab,
  args: string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<ConflictAwareMutationResult> {
  const result = await gitExecutor.run(args, {
    cwd: tab.path,
    kind: 'mutation',
    env,
    allowedExitCodes: [1]
  });

  if (result.exitCode === 0) {
    return {
      result,
      conflictState: {
        isActive: false,
        files: [],
        canContinue: false,
        canSkip: false,
        canAbort: false
      }
    };
  }

  const conflictState = await loadConflictState(tab.path, env);

  if (!conflictState.isActive) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} failed with exit code ${result.exitCode}`);
  }

  return {
    result,
    conflictState
  };
}

function checkoutArgs(target: GitCheckoutTarget): string[] {
  if (target.kind === 'local') {
    return ['checkout', '--no-overwrite-ignore', normalizeRequiredName(target.name, 'Branch name')];
  }

  if (target.kind === 'remote') {
    const remoteName = normalizeRequiredName(target.name, 'Remote branch name');
    const localName = target.localName?.trim();

    if (localName) {
      return ['checkout', '--no-overwrite-ignore', '-b', localName, '--track', remoteName];
    }

    return ['checkout', '--no-overwrite-ignore', '--track', remoteName];
  }

  if (target.kind === 'remote-reset') {
    throw new Error('Remote reset checkout must use the guarded reset flow.');
  }

  return ['checkout', '--no-overwrite-ignore', normalizeRequiredName(target.sha, 'Commit SHA')];
}

function checkoutTargetLabel(target: GitCheckoutTarget): string {
  if (target.kind === 'local') {
    return target.name;
  }

  if (target.kind === 'remote') {
    return target.localName ? `${target.localName} tracking ${target.name}` : target.name;
  }

  if (target.kind === 'remote-reset') {
    return `${target.localName} at ${target.name}`;
  }

  return target.sha.slice(0, 8);
}

function conflictActionArgs(operation: NonNullable<GitConflictState['operation']>, action: GitConflictActionInput['action']): string[] {
  if (operation === 'merge') {
    return ['merge', action === 'abort' ? '--abort' : '--continue'];
  }

  if (operation === 'rebase') {
    return ['rebase', `--${action}`];
  }

  if (operation === 'cherry-pick') {
    return ['cherry-pick', `--${action}`];
  }

  if (operation === 'revert') {
    return ['revert', `--${action}`];
  }

  throw new Error('Unknown conflict operation.');
}

async function currentBranchName(repoPath: string, env: NodeJS.ProcessEnv | undefined): Promise<string | undefined> {
  const result = await gitExecutor.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], {
    cwd: repoPath,
    env,
    allowedExitCodes: [1]
  });
  return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
}

async function assertExpectedCurrentBranch(
  repoPath: string,
  expectedBranch: string | undefined,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  if (!expectedBranch) {
    return;
  }

  const expected = normalizeRequiredName(expectedBranch, 'Expected branch');
  const current = await currentBranchName(repoPath, env);

  if (current !== expected) {
    throw new Error(
      `Branch changed before the operation started. Expected ${expected}, but ${current ?? 'HEAD is detached'} is checked out.`
    );
  }
}

async function branchUpstream(repoPath: string, branchName: string, env: NodeJS.ProcessEnv | undefined): Promise<string | undefined> {
  const result = await gitExecutor.run(['for-each-ref', '--format=%(upstream:short)', `refs/heads/${branchName}`], {
    cwd: repoPath,
    env
  });
  return result.stdout.trim() || undefined;
}

async function resolvePullUpstream(repoPath: string, env: NodeJS.ProcessEnv | undefined): Promise<string> {
  const currentBranch = await currentBranchName(repoPath, env);

  if (!currentBranch) {
    throw new Error('Pull requires a checked-out branch.');
  }

  const upstream = await branchUpstream(repoPath, currentBranch, env);

  if (!upstream) {
    throw new Error(`Branch ${currentBranch} has no upstream. Set an upstream before pulling.`);
  }

  return revParse(repoPath, '@{upstream}^{commit}', env);
}

async function assertValidBranchName(repoPath: string, branchName: string, env: NodeJS.ProcessEnv | undefined): Promise<void> {
  await gitExecutor.run(['check-ref-format', '--branch', branchName], { cwd: repoPath, env });
}

async function assertValidTagName(repoPath: string, tagName: string, env: NodeJS.ProcessEnv | undefined): Promise<void> {
  if (tagName.startsWith('-')) {
    throw new Error('Tag name cannot start with a dash.');
  }

  await gitExecutor.run(['check-ref-format', `refs/tags/${tagName}`], { cwd: repoPath, env });
}

async function assertCleanWorktreeAndIndex(
  repoPath: string,
  env: NodeJS.ProcessEnv | undefined,
  message: string
): Promise<void> {
  const result = await gitExecutor.run(['status', '--porcelain=v1', '-z', '--untracked-files=normal'], {
    cwd: repoPath,
    env
  });

  if (result.stdout.length > 0) {
    throw new Error(message);
  }
}

async function assertNoIgnoredTreeCollisions(
  repoPath: string,
  targetRevision: string,
  env: NodeJS.ProcessEnv | undefined,
  operationLabel: string
): Promise<void> {
  const targetCommit = await revParse(repoPath, `${targetRevision}^{commit}`, env);
  const currentCommit = await revParseOptional(repoPath, 'HEAD^{commit}', env);
  const writePaths = currentCommit
    ? await diffWritePaths(repoPath, currentCommit, targetCommit, env)
    : await listTreePaths(repoPath, targetCommit, env);

  await assertNoIgnoredPathCollisions(repoPath, writePaths, env, operationLabel);
}

async function assertNoIgnoredMergeCollisions(
  repoPath: string,
  targetRevision: string,
  env: NodeJS.ProcessEnv | undefined,
  operationLabel: string
): Promise<void> {
  const targetCommit = await revParse(repoPath, `${targetRevision}^{commit}`, env);
  const currentCommit = await revParseOptional(repoPath, 'HEAD^{commit}', env);

  if (!currentCommit) {
    await assertNoIgnoredPathCollisions(repoPath, await listTreePaths(repoPath, targetCommit, env), env, operationLabel);
    return;
  }

  const mergeBase = await findMergeBase(repoPath, currentCommit, targetCommit, env);

  // A normal merge refuses unrelated histories before updating the working tree.
  if (!mergeBase) {
    return;
  }

  await assertNoIgnoredPathCollisions(
    repoPath,
    await diffWritePaths(repoPath, mergeBase, targetCommit, env),
    env,
    operationLabel
  );
}

async function assertNoIgnoredPathCollisions(
  repoPath: string,
  writePaths: string[],
  env: NodeJS.ProcessEnv | undefined,
  operationLabel: string
): Promise<void> {
  if (writePaths.length === 0) {
    return;
  }

  const ignoredResult = await gitExecutor.run(
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    {
      cwd: repoPath,
      env
    }
  );
  const uniqueWritePaths = [...new Set(writePaths)];
  const ignoredPaths = [...new Set(parseNulPaths(ignoredResult.stdout).map(stripDirectoryMarker))];
  const writePathSet = new Set(uniqueWritePaths);
  const ignoredPathSet = new Set(ignoredPaths);
  const collisions = new Set<string>();

  for (const ignoredPath of ignoredPaths) {
    if (writePathSet.has(ignoredPath) || findAncestorPath(ignoredPath, writePathSet)) {
      collisions.add(ignoredPath);
    }
  }

  for (const writePath of uniqueWritePaths) {
    const ignoredAncestor = findAncestorPath(writePath, ignoredPathSet);

    if (ignoredAncestor) {
      collisions.add(ignoredAncestor);
    }
  }

  if (collisions.size === 0) {
    return;
  }

  const displayedPaths = [...collisions].slice(0, 3).map((path) => JSON.stringify(path)).join(', ');
  const remainder = collisions.size > 3 ? ` and ${collisions.size - 3} more` : '';
  throw new Error(
    `${operationLabel} is blocked because it would overwrite ignored ${collisions.size === 1 ? 'path' : 'paths'} ${displayedPaths}${remainder}. Move or remove the colliding path first.`
  );
}

async function diffWritePaths(
  repoPath: string,
  sourceCommit: string,
  targetCommit: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const result = await gitExecutor.run(
    ['diff', '--name-only', '--no-renames', '--diff-filter=ACMRTUXB', '-z', sourceCommit, targetCommit, '--'],
    { cwd: repoPath, env }
  );
  return parseNulPaths(result.stdout);
}

async function listTreePaths(
  repoPath: string,
  targetCommit: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const result = await gitExecutor.run(['ls-tree', '-r', '--name-only', '-z', targetCommit], { cwd: repoPath, env });
  return parseNulPaths(result.stdout);
}

async function findMergeBase(
  repoPath: string,
  leftCommit: string,
  rightCommit: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string | undefined> {
  const result = await gitExecutor.run(['merge-base', leftCommit, rightCommit], {
    cwd: repoPath,
    env,
    allowedExitCodes: [1]
  });
  return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
}

async function assertCommitIsAncestor(
  repoPath: string,
  ancestor: string,
  descendant: string,
  env: NodeJS.ProcessEnv | undefined,
  message: string
): Promise<void> {
  const result = await gitExecutor.run(['merge-base', '--is-ancestor', ancestor, descendant], {
    cwd: repoPath,
    env,
    allowedExitCodes: [1]
  });

  if (result.exitCode !== 0) {
    throw new Error(message);
  }
}

async function commitWritePaths(
  repoPath: string,
  revision: string,
  direction: 'apply' | 'revert',
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const commit = await revParse(repoPath, `${revision}^{commit}`, env);
  const parentsResult = await gitExecutor.run(['rev-list', '--parents', '-n', '1', commit], { cwd: repoPath, env });
  const [, ...parents] = parentsResult.stdout.trim().split(/\s+/);

  // Git requires an explicit mainline to cherry-pick or revert a merge commit; these operations do not provide one.
  if (parents.length > 1) {
    return [];
  }

  const parent = parents[0];

  if (direction === 'apply') {
    return parent ? diffWritePaths(repoPath, parent, commit, env) : listTreePaths(repoPath, commit, env);
  }

  return parent ? diffWritePaths(repoPath, commit, parent, env) : [];
}

async function commitsWritePaths(
  repoPath: string,
  revisions: string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const writePaths = new Set<string>();

  for (let offset = 0; offset < revisions.length; offset += COMMIT_WRITE_PATH_BATCH_SIZE) {
    const revisionBatch = revisions.slice(offset, offset + COMMIT_WRITE_PATH_BATCH_SIZE);
    const result = await gitExecutor.run(
      [
        'show',
        '--format=',
        '--name-only',
        '-z',
        '--diff-filter=ACMRTUXB',
        '--no-renames',
        '--end-of-options',
        ...revisionBatch.map((revision) => `${revision}^{commit}`),
        '--'
      ],
      { cwd: repoPath, env }
    );

    for (const path of parseNulPaths(result.stdout)) {
      writePaths.add(path);
    }
  }

  return [...writePaths];
}

async function stashWritePaths(
  repoPath: string,
  selector: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const result = await gitExecutor.run(
    ['stash', 'show', '--include-untracked', '--name-only', '--no-renames', '--diff-filter=ACMRTUXB', '-z', selector],
    { cwd: repoPath, env }
  );
  return parseNulPaths(result.stdout);
}

async function assertStashSelectorMatches(
  repoPath: string,
  selector: string,
  expectedShaInput: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  const expectedSha = normalizeRequiredName(expectedShaInput, 'Expected stash SHA');

  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(expectedSha)) {
    throw new Error('Expected stash SHA is invalid.');
  }

  const actualSha = await revParse(repoPath, `${selector}^{commit}`, env);

  if (actualSha.toLowerCase() !== expectedSha.toLowerCase()) {
    throw new Error(`${selector} changed since it was loaded. Refresh the repository and try again.`);
  }
}

function parseNulPaths(output: string): string[] {
  return output.split('\0').filter((path) => path.length > 0);
}

function findAncestorPath(path: string, candidates: Set<string>): string | undefined {
  let separatorIndex = path.lastIndexOf('/');

  while (separatorIndex > 0) {
    const ancestor = path.slice(0, separatorIndex);

    if (candidates.has(ancestor)) {
      return ancestor;
    }

    separatorIndex = ancestor.lastIndexOf('/');
  }

  return undefined;
}

function stripDirectoryMarker(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

async function revParse(repoPath: string, rev: string, env: NodeJS.ProcessEnv | undefined): Promise<string> {
  const result = await gitExecutor.run(['rev-parse', '--verify', rev], { cwd: repoPath, env });
  const sha = result.stdout.trim();

  if (!sha) {
    throw new Error(`${rev} did not resolve to a commit.`);
  }

  return sha;
}

async function revParseOptional(repoPath: string, rev: string, env: NodeJS.ProcessEnv | undefined): Promise<string | undefined> {
  try {
    return await revParse(repoPath, rev, env);
  } catch (error) {
    if (error instanceof GitCommandError) {
      return undefined;
    }

    throw error;
  }
}

async function currentHeadState(
  repoPath: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<{ head?: string; branch?: string }> {
  try {
    const result = await gitExecutor.run(['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'], {
      cwd: repoPath,
      env
    });
    const [head, symbolicHead] = result.stdout.trim().split('\n');
    return {
      ...(head ? { head } : {}),
      ...(symbolicHead?.startsWith('refs/heads/')
        ? { branch: symbolicHead.slice('refs/heads/'.length) }
        : {})
    };
  } catch (error) {
    if (error instanceof GitCommandError) {
      return {};
    }

    throw error;
  }
}

function recordUndo(
  tab: OperationTab,
  operation: GitUndoOperation,
  label: string,
  details: Omit<GitUndoEntry, 'id' | 'repoPath' | 'operation' | 'label' | 'createdAt' | 'requiresConfirmation'>
): GitUndoEntry {
  return recordUndoEntry({
    id: randomUUID(),
    repoPath: tab.path,
    operation,
    label,
    createdAt: new Date().toISOString(),
    requiresConfirmation: true,
    ...details
  });
}

async function createOperationResult(
  tab: OperationTab,
  env: NodeJS.ProcessEnv | undefined,
  commandId: GitCommandId,
  label: string,
  undoEntry?: GitUndoEntry,
  conflictState?: GitConflictState
): Promise<GitOperationResult> {
  const resolvedConflictState =
    conflictState ??
    (GIT_COMMANDS[commandId].conflicts === 'none' ? undefined : await loadConflictState(tab.path, env));

  return {
    repoPath: tab.path,
    happenedAt: new Date().toISOString(),
    operation: {
      id: randomUUID(),
      label,
      status: resolvedConflictState?.isActive ? 'conflicted' : 'completed',
      message: resolvedConflictState?.message
    },
    undoEntry,
    ...(resolvedConflictState ? { conflictState: resolvedConflictState } : {}),
    invalidates: [...GIT_COMMANDS[commandId].invalidates]
  };
}

function normalizeRequiredName(value: string, label: string): string {
  const normalized = value.trim();

  if (!normalized) {
    throw new Error(`${label} is required.`);
  }

  return normalized;
}

function assertSafeRepositoryRelativePath(path: string): void {
  const normalizedPath = pathModule.normalize(path);

  if (
    !path ||
    path.includes('\0') ||
    pathModule.isAbsolute(path) ||
    normalizedPath === '..' ||
    normalizedPath.startsWith(`..${pathModule.sep}`)
  ) {
    throw new Error('A repository-relative file path is required.');
  }
}

function normalizeExpectedCommitSha(value: string, label: string): string {
  const normalized = normalizeRequiredName(value, label);

  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(normalized)) {
    throw new Error(`${label} is invalid.`);
  }

  return normalized;
}

async function assertRemoteExists(
  repoPath: string,
  remoteName: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  const remotes = await loadRemotes(repoPath, env);

  if (!remotes.some((remote) => remote.name === remoteName)) {
    throw new Error(`Remote ${remoteName} does not exist.`);
  }
}

async function pushTagRef(
  repoPath: string,
  tagName: string,
  remoteName: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<void> {
  const tagRef = `refs/tags/${tagName}`;
  await revParse(repoPath, tagRef, env);
  await assertRemoteExists(repoPath, remoteName, env);
  // A tag at an existing SSH remote tip introduces no Git or LFS objects. Keep
  // every pre-push hook, but let Git LFS avoid its otherwise redundant HTTPS
  // authentication and upload pass.
  const skipRedundantLfsPush = await tagTargetMatchesEverySshPushDestination(
    repoPath,
    tagRef,
    remoteName,
    env
  );
  const pushEnv = skipRedundantLfsPush
    ? { ...env, GIT_LFS_SKIP_PUSH: '1' }
    : env;
  await gitExecutor.run(['push', '--', remoteName, `${tagRef}:${tagRef}`], {
    cwd: repoPath,
    kind: 'mutation',
    env: pushEnv,
    cancellable: true,
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
}

function isSshRemoteUrl(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  if (/^(?:ssh|git\+ssh|ssh\+git):\/\//iu.test(value)) {
    return true;
  }

  if (/^[a-z][a-z\d+.-]*::/iu.test(value)) {
    return false;
  }

  if (/^[a-z][a-z\d+.-]*:\//iu.test(value)) {
    return false;
  }

  return /^(?:[^@/:\s]+@)?[^/:\s]+:.+/u.test(value);
}

async function tagTargetMatchesEverySshPushDestination(
  repoPath: string,
  tagRef: string,
  remoteName: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<boolean> {
  try {
    const targetCommit = await revParse(repoPath, `${tagRef}^{commit}`, env);
    const pushUrlsResult = await gitExecutor.run(
      ['remote', 'get-url', '--push', '--all', remoteName],
      { cwd: repoPath, env }
    );
    const pushUrls = pushUrlsResult.stdout
      .split('\n')
      .map((url) => url.trim())
      .filter(Boolean);

    if (pushUrls.length === 0 || pushUrls.some((url) => !isSshRemoteUrl(url))) {
      return false;
    }

    for (const pushUrl of pushUrls) {
      const remoteHeads = await gitExecutor.run(
        ['ls-remote', '--heads', '--', pushUrl],
        { cwd: repoPath, env, timeoutMs: NETWORK_GIT_TIMEOUT_MS }
      );
      const targetIsRemoteTip = remoteHeads.stdout
        .split('\n')
        .some((line) => line.split(/\s+/u, 1)[0]?.toLowerCase() === targetCommit.toLowerCase());

      if (!targetIsRemoteTip) {
        return false;
      }
    }

    return true;
  } catch (error) {
    if (error instanceof GitCommandError) {
      return false;
    }

    throw error;
  }
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
