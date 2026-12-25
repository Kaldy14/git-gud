import type {
  GitCommitDetail,
  GitCommitInput,
  GitCommitSelectionDetail,
  GitFileChange,
  GitFileChangeDetail,
  GitFileDiff,
  GitFileDiffRequest,
  GitIgnoreInput,
  GitOperationResult,
  GitPatchApplyInput,
  GitQueryInvalidation,
  GitReviewPlan,
  GitReviewTarget,
  GitUndoEntry,
  GitWipDetail,
  RepoTab
} from '@shared/types';

import { constants as fsConstants } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import pathModule from 'node:path';

import { createProfileCommandEnv } from '../profiles';
import { GitCommandError, GitOutputLimitError, gitExecutor } from './exec';
import { createUndoEntryForCommit, getCurrentHead } from './operations';
import { parseNameStatus, parseShortStat } from './parsers/details';
import { loadStatus } from './repositoryOverview';
import { gravatarUrlForEmail } from './gravatar';
import { analyzeReviewPlan } from './reviewAnalysis';
import type { ReviewPatchInput } from './reviewPlan';
import { loadUntrackedPatches } from './untrackedPatches';

type DetailTab = Pick<RepoTab, 'path' | 'assignedProfileId'>;

const MAX_DIFF_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_REVIEW_PLAN_PATCH_BYTES = 24 * 1024 * 1024;
const MAX_REVIEW_PLAN_CONTEXT_BYTES = 32 * 1024 * 1024;
const MAX_COMMIT_SELECTION_SIZE = 100;
const SPARSE_SELECTION_CONCURRENCY = 3;
const WIP_QUERY_INVALIDATIONS: readonly GitQueryInvalidation[] = [
  'overview',
  'wip-detail',
  'file-diff',
  'review-plan'
];

export async function loadCommitDetail(tab: DetailTab, sha: string): Promise<GitCommitDetail> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const [{ metadata, stats }, files] = await Promise.all([
    loadCommitSummary(tab.path, sha, env),
    loadCommitFiles(tab.path, sha, env)
  ]);

  return {
    kind: 'commit',
    repoPath: tab.path,
    sha: metadata.sha,
    shortSha: metadata.sha.slice(0, 8),
    parentShas: metadata.parentShas,
    subject: metadata.subject,
    body: metadata.body,
    bodyWithoutCoAuthors: metadata.bodyWithoutCoAuthors,
    message: metadata.message,
    author: metadata.author,
    coAuthors: metadata.coAuthors,
    committer: metadata.committer,
    stats,
    files,
    loadedAt: new Date().toISOString()
  };
}

export async function loadCommitSelectionDetail(
  tab: DetailTab,
  shas: string[]
): Promise<GitCommitSelectionDetail> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const selection = await resolveCommitSelection(tab.path, shas, env);
  let files: GitFileChangeDetail[];
  let stats: GitCommitDetail['stats'];

  if (selection.range) {
    [files, stats] = await Promise.all([
      loadCommitRangeFiles(tab.path, selection.range.baseSha, selection.range.headSha, env),
      loadCommitRangeStats(tab.path, selection.range.baseSha, selection.range.headSha, env)
    ]);
  } else {
    const details = await mapWithConcurrency(
      selection.metadata,
      SPARSE_SELECTION_CONCURRENCY,
      async (metadata) => ({
        files: await loadCommitFiles(tab.path, metadata.sha, env),
        stats: await loadCommitStats(tab.path, metadata.sha, env)
      })
    );
    files = combineSelectionFiles(details.map((detail) => detail.files));
    stats = {
      filesChanged: files.length,
      additions: details.reduce((total, detail) => total + detail.stats.additions, 0),
      deletions: details.reduce((total, detail) => total + detail.stats.deletions, 0)
    };
  }

  return {
    kind: 'selection',
    repoPath: tab.path,
    shas: selection.metadata.map((metadata) => metadata.sha),
    commits: selection.metadata.map((metadata) => ({
      sha: metadata.sha,
      shortSha: metadata.sha.slice(0, 8),
      subject: metadata.subject,
      author: metadata.author,
      committer: metadata.committer
    })),
    isContiguous: Boolean(selection.range),
    stats,
    files,
    loadedAt: new Date().toISOString()
  };
}

export async function loadWipDetail(tab: DetailTab): Promise<GitWipDetail> {
  const status = await loadStatus(tab.path, createProfileCommandEnv(tab.assignedProfileId));

  return {
    kind: 'wip',
    repoPath: tab.path,
    branch: status.branch,
    files: status.files.filter((file) => file.status !== 'ignored').map(wipFileToDetail),
    stagedCount: status.stagedCount,
    unstagedCount: status.unstagedCount,
    untrackedCount: status.untrackedCount,
    conflictedCount: status.conflictedCount,
    dirtyCount: status.dirtyCount,
    loadedAt: new Date().toISOString()
  };
}

export async function loadFileDiff(tab: DetailTab, request: GitFileDiffRequest): Promise<GitFileDiff> {
  const env = createProfileCommandEnv(tab.assignedProfileId);

  if (request.kind === 'commit') {
    return loadCommitFileDiff(tab.path, request, env);
  }

  if (request.kind === 'selection') {
    return loadCommitSelectionFileDiff(tab.path, request, env);
  }

  return loadWipFileDiff(tab.path, request, env);
}

export async function loadReviewPlan(tab: DetailTab, target: GitReviewTarget): Promise<GitReviewPlan> {
  const env = createProfileCommandEnv(tab.assignedProfileId);

  if (target.kind === 'commit') {
    const detail = await loadCommitDetail(tab, target.sha);
    const canonicalTarget: GitReviewTarget = { kind: 'commit', sha: detail.sha };
    const [binaryPaths, bulkDiffs] = await Promise.all([
      loadBulkBinaryPaths(
        tab.path,
        ['show', '--format=', '--first-parent', '--diff-merges=first-parent', '--numstat', '-z', '--find-renames', '--find-copies', detail.sha],
        env
      ),
      loadBulkDiffSections(
        tab.path,
        ['-c', 'core.quotepath=false', 'show', '--format=', '--first-parent', '--diff-merges=first-parent', '--patch', '--src-prefix=a/', '--dst-prefix=b/', '--find-renames', '--find-copies', detail.sha],
        detail.files,
        env
      )
    ]);
    const diffs = await mapWithConcurrency(detail.files, 6, async (file): Promise<GitFileDiff> => {
      assertDiffPathsAreSafe(file.path, file.originalPath);
      if (binaryPaths?.has(file.path)) {
        return createOmittedDiff(tab.path, file.path, file.originalPath, 'commit', 'binary');
      }
      const bulkPatch = bulkDiffs?.get(file.path);
      if (bulkPatch !== undefined) {
        if (Buffer.byteLength(bulkPatch) > MAX_DIFF_OUTPUT_BYTES) {
          return createOmittedDiff(tab.path, file.path, file.originalPath, 'commit', 'too-large');
        }
        return {
          repoPath: tab.path,
          path: file.path,
          originalPath: file.originalPath,
          mode: 'commit',
          patch: bulkPatch,
          isBinary: false,
          loadedAt: new Date().toISOString()
        };
      }
      return loadCommitFileDiff(
        tab.path,
        { kind: 'commit', sha: detail.sha, path: file.path, originalPath: file.originalPath },
        env,
        binaryPaths ? { knownBinary: binaryPaths.has(file.path) } : undefined
      );
    });
    const parentSha = detail.parentShas[0];
    const objectSpecs: string[] = [];
    for (let i = 0; i < detail.files.length; i += 1) {
      const file = detail.files[i];
      if (diffs[i].omittedReason) continue;
      if (file.status !== 'added' && parentSha) {
        objectSpecs.push(`${parentSha}:${file.originalPath ?? file.path}`);
      }
      if (file.status !== 'deleted') {
        objectSpecs.push(`${detail.sha}:${file.path}`);
      }
    }
    const gitObjects = await loadGitObjectTextsBatch(tab.path, objectSpecs, env);
    const loadedPatches: ReviewPatchInput[] = detail.files.map((file, index) => {
      const diff = diffs[index];
      let fileContext: ReviewPatchInput['fileContext'];
      if (!diff.omittedReason) {
        const oldContents = file.status === 'added' || !parentSha
          ? ''
          : gitObjects.get(`${parentSha}:${file.originalPath ?? file.path}`);
        const newContents = file.status === 'deleted'
          ? ''
          : gitObjects.get(`${detail.sha}:${file.path}`);
        if (oldContents !== undefined && newContents !== undefined) {
          fileContext = { oldContents, newContents };
        }
      }
      return {
        path: file.path,
        originalPath: file.originalPath,
        status: file.status,
        source: 'commit',
        diff,
        fileContext
      };
    });
    return analyzeReviewPlan(tab.path, canonicalTarget, limitReviewPatchPayload(loadedPatches));
  }

  if (target.kind === 'branch') {
    const range = await resolveBranchReviewRange(tab.path, target.name, env);
    const files = await loadCommitRangeFiles(tab.path, range.baseSha, range.headSha, env);
    const [binaryPaths, bulkDiffs] = await Promise.all([
      loadBulkBinaryPaths(
        tab.path,
        ['diff', '--numstat', '-z', '--find-renames', '--find-copies', range.baseSha, range.headSha],
        env
      ),
      loadBulkDiffSections(
        tab.path,
        ['-c', 'core.quotepath=false', 'diff', '--patch', '--src-prefix=a/', '--dst-prefix=b/', '--find-renames', '--find-copies', range.baseSha, range.headSha],
        files,
        env
      )
    ]);
    const diffs = await mapWithConcurrency(files, 6, async (file): Promise<GitFileDiff> => {
      assertDiffPathsAreSafe(file.path, file.originalPath);
      if (binaryPaths?.has(file.path)) {
        return createOmittedDiff(tab.path, file.path, file.originalPath, 'selection', 'binary');
      }
      const bulkPatch = bulkDiffs?.get(file.path);
      if (bulkPatch !== undefined) {
        if (Buffer.byteLength(bulkPatch) > MAX_DIFF_OUTPUT_BYTES) {
          return createOmittedDiff(tab.path, file.path, file.originalPath, 'selection', 'too-large');
        }
        return {
          repoPath: tab.path,
          path: file.path,
          originalPath: file.originalPath,
          mode: 'selection',
          patch: bulkPatch,
          isBinary: false,
          loadedAt: new Date().toISOString()
        };
      }
      return loadCommitRangeFileDiff(
        tab.path,
        {
          kind: 'selection',
          shas: [range.headSha, range.baseSha],
          path: file.path,
          originalPath: file.originalPath
        },
        range,
        env
      );
    });
    const objectSpecs: string[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (diffs[i].omittedReason) continue;
      if (file.status !== 'added') {
        objectSpecs.push(`${range.baseSha}:${file.originalPath ?? file.path}`);
      }
      if (file.status !== 'deleted') {
        objectSpecs.push(`${range.headSha}:${file.path}`);
      }
    }
    const gitObjects = await loadGitObjectTextsBatch(tab.path, objectSpecs, env);
    const loadedPatches: ReviewPatchInput[] = files.map((file, index) => {
      const diff = diffs[index];
      let fileContext: ReviewPatchInput['fileContext'];
      if (!diff.omittedReason) {
        const oldContents = file.status === 'added'
          ? ''
          : gitObjects.get(`${range.baseSha}:${file.originalPath ?? file.path}`);
        const newContents = file.status === 'deleted'
          ? ''
          : gitObjects.get(`${range.headSha}:${file.path}`);
        if (oldContents !== undefined && newContents !== undefined) {
          fileContext = { oldContents, newContents };
        }
      }
      return {
        path: file.path,
        originalPath: file.originalPath,
        status: file.status,
        source: 'commit',
        diff,
        fileContext
      };
    });
    return {
      ...await analyzeReviewPlan(
        tab.path,
        { kind: 'branch', name: target.name, sha: range.headSha },
        limitReviewPatchPayload(loadedPatches)
      ),
      baseSha: range.baseSha
    };
  }

  const status = await loadStatus(tab.path, env, [], {
    untrackedFiles: target.scope === 'staged' ? 'no' : 'all',
    aheadBehind: false
  });
  const requests = status.files.flatMap((file) => {
    const sources: Array<{ staged: boolean; source: ReviewPatchInput['source'] }> = [];

    if ((target.scope === 'all' || target.scope === 'staged') && file.staged) {
      sources.push({ staged: true, source: 'staged' });
    }

    if ((target.scope === 'all' || target.scope === 'unstaged') && file.unstaged) {
      sources.push({ staged: false, source: 'unstaged' });
    }

    return sources.map((source) => ({ file, ...source }));
  });
  const stagedFiles = requests.filter((req) => req.staged).map((req) => req.file);
  const trackedUnstagedFiles = requests
    .filter((req) => !req.staged && req.file.status !== 'untracked')
    .map((req) => req.file);
  const untrackedPaths = requests
    .filter((req) => !req.staged && req.file.status === 'untracked')
    .map((req) => req.file.path);
  for (const path of untrackedPaths) assertSafeRelativePath(path);
  const [stagedBinaryPaths, stagedBulkDiffs, unstagedBinaryPaths, unstagedBulkDiffs, untrackedPatches] = await Promise.all([
    stagedFiles.length > 0
      ? loadBulkBinaryPaths(tab.path, ['diff', '--cached', '--numstat', '-z', '--find-renames', '--find-copies'], env)
      : Promise.resolve(undefined),
    stagedFiles.length > 0
      ? loadBulkDiffSections(
          tab.path,
          ['-c', 'core.quotepath=false', 'diff', '--cached', '--patch', '--src-prefix=a/', '--dst-prefix=b/', '--find-renames', '--find-copies'],
          stagedFiles,
          env
        )
      : Promise.resolve(undefined),
    trackedUnstagedFiles.length > 0
      ? loadBulkBinaryPaths(tab.path, ['diff', '--numstat', '-z', '--find-renames', '--find-copies'], env)
      : Promise.resolve(undefined),
    trackedUnstagedFiles.length > 0
      ? loadBulkDiffSections(
          tab.path,
          ['-c', 'core.quotepath=false', 'diff', '--patch', '--src-prefix=a/', '--dst-prefix=b/', '--find-renames', '--find-copies'],
          trackedUnstagedFiles,
          env
        )
      : Promise.resolve(undefined),
    loadUntrackedPatches(tab.path, untrackedPaths, env, {
      maxFileBytes: MAX_DIFF_OUTPUT_BYTES,
      maxTotalBytes: MAX_REVIEW_PLAN_PATCH_BYTES
    })
  ]);

  const diffs = await mapWithConcurrency(requests, 6, async ({ file, staged }): Promise<GitFileDiff> => {
    assertSafeRelativePath(file.path);
    assertDiffPathsAreSafe(file.path, file.originalPath);
    const mode = staged ? 'wip-staged' : 'wip-unstaged';
    if (staged || file.status !== 'untracked') {
      const binaryPaths = staged ? stagedBinaryPaths : unstagedBinaryPaths;
      const bulkDiffs = staged ? stagedBulkDiffs : unstagedBulkDiffs;
      if (binaryPaths?.has(file.path)) {
        return createOmittedDiff(tab.path, file.path, file.originalPath, mode, 'binary');
      }
      const bulkPatch = bulkDiffs?.get(file.path);
      if (bulkPatch !== undefined) {
        if (Buffer.byteLength(bulkPatch) > MAX_DIFF_OUTPUT_BYTES) {
          return createOmittedDiff(tab.path, file.path, file.originalPath, mode, 'too-large');
        }
        return {
          repoPath: tab.path,
          path: file.path,
          originalPath: file.originalPath,
          mode,
          patch: bulkPatch,
          isBinary: false,
          loadedAt: new Date().toISOString()
        };
      }
    } else {
      const untracked = untrackedPatches.get(file.path);
      if (untracked && untracked.kind !== 'text') {
        return createOmittedDiff(tab.path, file.path, file.originalPath, mode, untracked.kind);
      }
      if (untracked) {
        return {
          repoPath: tab.path,
          path: file.path,
          originalPath: file.originalPath,
          mode,
          patch: untracked.patch,
          isBinary: false,
          loadedAt: new Date().toISOString()
        };
      }
    }
    return loadWipFileDiff(
      tab.path,
      { kind: 'wip', path: file.path, staged },
      env,
      file,
      {
        includeStageablePatch: false,
        knownBinary: staged
          ? stagedBinaryPaths?.has(file.path)
          : file.status !== 'untracked'
            ? unstagedBinaryPaths?.has(file.path)
            : undefined
      }
    );
  });

  const objectSpecs: string[] = [];
  const worktreePaths = new Set<string>();
  for (let i = 0; i < requests.length; i += 1) {
    if (diffs[i].omittedReason) continue;
    const { file, staged } = requests[i];
    const fileStatus = staged ? file.indexStatus : file.worktreeStatus;
    if (fileStatus !== 'added' && fileStatus !== 'untracked') {
      objectSpecs.push(staged ? `HEAD:${file.originalPath ?? file.path}` : `:${file.path}`);
    }
    if (fileStatus !== 'deleted') {
      if (staged) {
        objectSpecs.push(`:${file.path}`);
      } else {
        worktreePaths.add(file.path);
      }
    }
  }
  const worktreePathList = [...worktreePaths];
  const [gitObjects, worktreeTexts] = await Promise.all([
    loadGitObjectTextsBatch(tab.path, objectSpecs, env),
    mapWithConcurrency(worktreePathList, 12, async (filePath) => {
      const untracked = untrackedPatches.get(filePath);
      return untracked?.kind === 'text' ? untracked.contents : loadWorktreeText(tab.path, filePath);
    })
  ]);
  const worktreeTextByPath = new Map<string, string | undefined>();
  for (let i = 0; i < worktreePathList.length; i += 1) {
    worktreeTextByPath.set(worktreePathList[i], worktreeTexts[i]);
  }

  const loadedPatches: ReviewPatchInput[] = requests.map(({ file, staged, source }, index) => {
    const diff = diffs[index];
    const fileStatus = staged ? file.indexStatus : file.worktreeStatus;
    let fileContext: ReviewPatchInput['fileContext'];
    if (!diff.omittedReason) {
      const oldContents = fileStatus === 'added' || fileStatus === 'untracked'
        ? ''
        : gitObjects.get(staged ? `HEAD:${file.originalPath ?? file.path}` : `:${file.path}`);
      const newContents = fileStatus === 'deleted'
        ? ''
        : staged
          ? gitObjects.get(`:${file.path}`)
          : worktreeTextByPath.get(file.path);
      if (oldContents !== undefined && newContents !== undefined) {
        fileContext = { oldContents, newContents };
      }
    }
    return {
      path: file.path,
      originalPath: file.originalPath,
      status: fileStatus,
      source,
      diff,
      fileContext
    };
  });
  return analyzeReviewPlan(tab.path, target, limitReviewPatchPayload(loadedPatches));
}

type CommitRange = {
  baseSha: string;
  headSha: string;
};

async function resolveBranchReviewRange(
  repoPath: string,
  branchName: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<CommitRange> {
  const headSha = await resolveCommit(repoPath, `refs/heads/${branchName}`, env);

  if (!headSha) {
    throw new Error(`Local branch ${branchName} was not found.`);
  }

  const baseCandidates = await branchReviewBaseCandidates(repoPath, branchName, env);

  for (const candidate of baseCandidates) {
    const candidateSha = await resolveCommit(repoPath, candidate, env);

    if (!candidateSha) {
      continue;
    }

    const mergeBase = await gitExecutor.run(['merge-base', headSha, candidateSha], {
      cwd: repoPath,
      env,
      allowedExitCodes: [1]
    });
    const baseSha = mergeBase.stdout.trim();

    if (mergeBase.exitCode === 0 && baseSha) {
      return { baseSha, headSha };
    }
  }

  throw new Error(`Could not determine the default branch to compare ${branchName} against.`);
}

async function branchReviewBaseCandidates(
  repoPath: string,
  branchName: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string[]> {
  const [symrefsResult, upstreamResult] = await Promise.all([
    gitExecutor.run(['for-each-ref', '--format=%(symref)', 'refs/remotes'], { cwd: repoPath, env }),
    gitExecutor.run(['for-each-ref', '--format=%(upstream)', `refs/heads/${branchName}`], {
      cwd: repoPath,
      env
    })
  ]);
  const upstream = upstreamResult.stdout.trim();
  const preferredRemote = /^refs\/remotes\/([^/]+)\//.exec(upstream)?.[1] ?? 'origin';
  const remoteDefaults = symrefsResult.stdout
    .split('\n')
    .map((ref) => ref.trim())
    .filter((ref) => /^refs\/remotes\/[^/]+\/.+/.test(ref))
    .sort((left, right) => {
      const leftPreferred = left.startsWith(`refs/remotes/${preferredRemote}/`);
      const rightPreferred = right.startsWith(`refs/remotes/${preferredRemote}/`);
      return Number(rightPreferred) - Number(leftPreferred) || left.localeCompare(right);
    });

  return [...new Set([
    ...remoteDefaults,
    'refs/heads/main',
    'refs/heads/master',
    `refs/remotes/${preferredRemote}/main`,
    `refs/remotes/${preferredRemote}/master`,
    upstream
  ].filter(Boolean))];
}

async function resolveCommit(
  repoPath: string,
  revision: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string | undefined> {
  const result = await gitExecutor.run(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], {
    cwd: repoPath,
    env,
    allowedExitCodes: [1]
  });
  return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
}

export async function applyWipPatch(tab: DetailTab, input: GitPatchApplyInput): Promise<GitOperationResult> {
  const patch = normalizePatch(input.patch);
  const args = ['apply', '--recount', '--unidiff-zero', '--whitespace=nowarn'];

  if (input.mode !== 'discard') {
    args.push('--cached');
  }

  if (input.mode !== 'stage') {
    args.push('--reverse');
  }

  await gitExecutor.run(args, {
    cwd: tab.path,
    kind: 'mutation',
    env: createProfileCommandEnv(tab.assignedProfileId),
    input: patch
  });

  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function stageFile(tab: DetailTab, path: string): Promise<GitOperationResult> {
  assertSafeRelativePath(path);
  await gitExecutor.run(withLiteralPathspec('add', '--', path), {
    cwd: tab.path,
    kind: 'mutation',
    env: createProfileCommandEnv(tab.assignedProfileId)
  });
  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function unstageFile(tab: DetailTab, path: string): Promise<GitOperationResult> {
  assertSafeRelativePath(path);
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const status = await loadPathStatus(tab.path, path, env);
  const statusFile = status.files.find((file) => file.path === path);
  const pathspec = statusFile
    ? createDiffPathspec(path, statusFile.originalPath)
    : [...new Set([
        path,
        ...status.files
          .filter((file) => file.path.startsWith(`${path}/`) && file.originalPath)
          .map((file) => file.originalPath!)
      ])];

  if (status.branch.oid) {
    await gitExecutor.run(withLiteralPathspec('restore', '--staged', '--', ...pathspec), {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
    return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
  }

  await gitExecutor.run(withLiteralPathspec('rm', '--cached', '-r', '--quiet', '--', ...pathspec), {
    cwd: tab.path,
    kind: 'mutation',
    env
  });
  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function discardFile(tab: DetailTab, path: string): Promise<GitOperationResult> {
  assertSafeRelativePath(path);
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const status = await loadPathStatus(tab.path, path, env);
  const statusFile = status.files.find((file) => file.path === path);

  if (!statusFile || statusFile.status === 'ignored') {
    throw new Error('No changed file was found for that path.');
  }

  if (statusFile.conflicted) {
    throw new Error('Discarding conflicted files is not supported. Resolve or abort the in-progress operation first.');
  }

  const headExists = Boolean(status.branch.oid);
  const pathspec = createDiffPathspec(path, statusFile.originalPath);

  if (statusFile.staged) {
    if (headExists) {
      await gitExecutor.run(withLiteralPathspec('restore', '--staged', '--source=HEAD', '--', ...pathspec), {
        cwd: tab.path,
        kind: 'mutation',
        env
      });
    } else {
      await gitExecutor.run(withLiteralPathspec('rm', '--cached', '-r', '--quiet', '--', ...pathspec), {
        cwd: tab.path,
        kind: 'mutation',
        env
      });
    }
  }

  const restorePaths = headExists ? createHeadRestorePathspec(statusFile) : [];

  if (restorePaths.length > 0) {
    await gitExecutor.run(withLiteralPathspec('restore', '--worktree', '--source=HEAD', '--', ...restorePaths), {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  }

  if (shouldCleanDiscardedPath(statusFile) || !headExists) {
    await gitExecutor.run(withLiteralPathspec('clean', '-f', '-d', '--', path), {
      cwd: tab.path,
      kind: 'mutation',
      env
    });
  }

  return createOperationResult(tab.path);
}

export async function ignorePath(tab: DetailTab, input: GitIgnoreInput): Promise<GitOperationResult> {
  assertSafeRelativePath(input.path);
  if (/[\r\n]/u.test(input.path)) {
    throw new Error('File names containing line breaks cannot be added to .gitignore.');
  }
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const rule = createIgnoreRule(input);
  const ignoreFilePath = pathModule.join(tab.path, '.gitignore');
  const existingContents = await readGitIgnoreContents(ignoreFilePath);

  const existingRules = existingContents.split(/\r?\n/u);
  if (existingRules.includes(rule)) {
    return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
  }

  const status = await loadStatus(tab.path, env, [input.path]);
  const statusFile = status.files.find((file) => file.path === input.path);

  if (statusFile?.status !== 'untracked') {
    throw new Error('Only untracked files can be added to .gitignore.');
  }

  await appendGitIgnoreRule(ignoreFilePath, rule);

  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function discardAllChanges(tab: DetailTab): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);
  const status = await loadStatus(tab.path, env);

  if (!status.isDirty) {
    throw new Error('The working directory is already clean.');
  }

  if (status.conflictedCount > 0) {
    throw new Error('Discarding all changes is blocked during a conflict. Resolve or abort the in-progress operation first.');
  }

  if (status.branch.oid) {
    await gitExecutor.run(['reset', '--hard', 'HEAD'], { cwd: tab.path, kind: 'mutation', env });
  } else if (status.stagedCount > 0) {
    await gitExecutor.run(['rm', '--cached', '-r', '--quiet', '--', '.'], { cwd: tab.path, kind: 'mutation', env });
  }

  await gitExecutor.run(['clean', '-f', '-d', '--', '.'], { cwd: tab.path, kind: 'mutation', env });
  return createOperationResult(tab.path);
}

export async function stageAll(tab: DetailTab): Promise<GitOperationResult> {
  await gitExecutor.run(['add', '--all'], {
    cwd: tab.path,
    kind: 'mutation',
    env: createProfileCommandEnv(tab.assignedProfileId)
  });
  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function unstageAll(tab: DetailTab): Promise<GitOperationResult> {
  const env = createProfileCommandEnv(tab.assignedProfileId);

  if (await hasHead(tab.path)) {
    await gitExecutor.run(['reset', '-q', 'HEAD', '--'], { cwd: tab.path, kind: 'mutation', env });
    return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
  }

  await gitExecutor.run(['rm', '--cached', '-r', '--quiet', '--', '.'], { cwd: tab.path, kind: 'mutation', env });
  return createOperationResult(tab.path, undefined, WIP_QUERY_INVALIDATIONS);
}

export async function commitChanges(tab: DetailTab, input: GitCommitInput): Promise<GitOperationResult> {
  const message = input.message.trim();

  if (!message) {
    throw new Error('Commit message is required.');
  }

  if (input.messageOnly && !input.amend) {
    throw new Error('Message-only updates require an amend operation.');
  }

  const env = createProfileCommandEnv(tab.assignedProfileId);
  const headBefore = await getCurrentHead(tab.path, env);

  if (input.expectedHead && headBefore !== input.expectedHead) {
    throw new Error('HEAD changed before the commit message could be updated. Refresh and try again.');
  }

  const args = input.amend
    ? [
        'commit',
        '--amend',
        ...(input.messageOnly ? ['--only', '--allow-empty'] : []),
        '-m',
        message
      ]
    : ['commit', '-m', message];
  await gitExecutor.run(args, {
    cwd: tab.path,
    kind: 'mutation',
    env
  });
  const headAfter = await getCurrentHead(tab.path, env);
  const undoEntry = createUndoEntryForCommit(
    tab,
    input.amend ? 'amend' : 'commit',
    input.amend ? 'Undo amend' : 'Undo commit',
    headBefore,
    headAfter
  );

  return createOperationResult(tab.path, undoEntry);
}

type CommitMetadata = Pick<
  GitCommitDetail,
  | 'sha'
  | 'parentShas'
  | 'subject'
  | 'body'
  | 'bodyWithoutCoAuthors'
  | 'message'
  | 'author'
  | 'coAuthors'
  | 'committer'
>;

type ResolvedCommitSelection = {
  metadata: CommitMetadata[];
  range?: {
    baseSha: string;
    headSha: string;
  };
};

async function resolveCommitSelection(
  repoPath: string,
  shas: string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<ResolvedCommitSelection> {
  assertValidCommitSelection(shas);
  if (new Set(shas).size !== shas.length) {
    throw new Error('Commit selection must not contain duplicates.');
  }
  const metadata = await loadCommitMetadataBatch(repoPath, shas, env);
  const canonicalShas = metadata.map((commit) => commit.sha);

  if (canonicalShas.length !== shas.length || new Set(canonicalShas).size !== canonicalShas.length) {
    throw new Error('Commit selection must not contain duplicates.');
  }

  const newest = metadata[0];
  const oldest = metadata.at(-1);

  if (!newest || !oldest) {
    throw new Error('Select at least two commits.');
  }

  const oldestParentSha = oldest.parentShas[0];
  // One extra commit proves the selection is sparse; older history cannot
  // change that verdict and can be very large in long-lived repositories.
  const revListArgs = ['rev-list', '--first-parent', `--max-count=${canonicalShas.length + 1}`, newest.sha];

  if (oldestParentSha) {
    revListArgs.push(`^${oldestParentSha}`);
  }

  const chainResult = await gitExecutor.run(revListArgs, { cwd: repoPath, env });
  const chainShas = chainResult.stdout.trim().split('\n').filter(Boolean);
  const isContiguous =
    chainShas.length === canonicalShas.length &&
    chainShas.every((sha, index) => sha === canonicalShas[index]);

  if (!isContiguous) {
    return { metadata };
  }

  return {
    metadata,
    range: {
      baseSha: oldestParentSha ?? (await loadEmptyTreeSha(repoPath, env)),
      headSha: newest.sha
    }
  };
}

function assertValidCommitSelection(shas: string[]): void {
  if (shas.length < 2) {
    throw new Error('Select at least two commits.');
  }

  if (shas.length > MAX_COMMIT_SELECTION_SIZE) {
    throw new Error(`Select no more than ${MAX_COMMIT_SELECTION_SIZE} commits at once.`);
  }
}

async function loadEmptyTreeSha(
  repoPath: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string> {
  const result = await gitExecutor.run(['hash-object', '-t', 'tree', '--stdin'], {
    cwd: repoPath,
    env,
    input: ''
  });
  const sha = result.stdout.trim();

  if (!sha) {
    throw new Error('Git could not resolve the empty tree.');
  }

  return sha;
}

async function loadCommitRangeFiles(
  repoPath: string,
  baseSha: string,
  headSha: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitFileChangeDetail[]> {
  const result = await gitExecutor.run(
    ['diff', '--name-status', '-z', '--find-renames', '--find-copies', baseSha, headSha],
    { cwd: repoPath, env }
  );
  return parseNameStatus(result.stdout);
}

async function loadCommitRangeStats(
  repoPath: string,
  baseSha: string,
  headSha: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitCommitDetail['stats']> {
  const result = await gitExecutor.run(['diff', '--shortstat', baseSha, headSha], {
    cwd: repoPath,
    env
  });
  return parseShortStat(result.stdout);
}

function combineSelectionFiles(fileGroups: GitFileChangeDetail[][]): GitFileChangeDetail[] {
  const filesByPath = new Map<string, GitFileChangeDetail>();

  for (const files of fileGroups) {
    for (const file of files) {
      const existing = filesByPath.get(file.path);

      if (!existing) {
        filesByPath.set(file.path, file);
        continue;
      }

      if (!existing.originalPath && file.originalPath) {
        filesByPath.set(file.path, {
          ...existing,
          originalPath: file.originalPath,
          status: existing.status === 'deleted' ? existing.status : file.status
        });
      }
    }
  }

  return [...filesByPath.values()].sort((left, right) => left.path.localeCompare(right.path));
}

const COMMIT_METADATA_FORMAT =
  '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B%x00%(trailers:key=Co-Authored-By,valueonly,separator=%x1e)';
const COMMIT_METADATA_FIELD_COUNT = 10;

function parseCommitMetadataRecord(tokens: readonly string[], offset: number, requestedSha: string): CommitMetadata {
  const fullSha = tokens[offset];

  if (!fullSha) {
    throw new Error(`Commit ${requestedSha} was not found.`);
  }

  const message = (tokens[offset + 8] ?? '').trimEnd();
  const [subject = '(no subject)', ...bodyLines] = message.split('\n');
  const body = bodyLines.join('\n').trim();
  const coAuthors = parseCoAuthors(tokens[offset + 9] ?? '');

  return {
    sha: fullSha,
    parentShas: splitParents(tokens[offset + 1] ?? ''),
    subject,
    body,
    bodyWithoutCoAuthors: removeCoAuthorTrailers(body, coAuthors),
    message,
    author: {
      name: tokens[offset + 2] ?? '',
      email: tokens[offset + 3] || undefined,
      date: tokens[offset + 4] || undefined,
      avatarUrl: gravatarUrlForEmail(tokens[offset + 3], 96)
    },
    coAuthors,
    committer: {
      name: tokens[offset + 5] ?? '',
      email: tokens[offset + 6] || undefined,
      date: tokens[offset + 7] || undefined,
      avatarUrl: gravatarUrlForEmail(tokens[offset + 6], 96)
    }
  };
}

/** Metadata and line totals from one process: starting Git briefly blocks the main process. */
async function loadCommitSummary(
  repoPath: string,
  sha: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<{ metadata: CommitMetadata; stats: GitCommitDetail['stats'] }> {
  const result = await gitExecutor.run(
    [
      'show', '--date=iso-strict', `${COMMIT_METADATA_FORMAT}%x00`,
      '--first-parent', '--diff-merges=first-parent', '--shortstat', sha
    ],
    { cwd: repoPath, env }
  );
  const tokens = result.stdout.split('\0');

  return {
    metadata: parseCommitMetadataRecord(tokens, 0, sha),
    stats: parseShortStat(tokens[COMMIT_METADATA_FIELD_COUNT] ?? '')
  };
}

async function loadCommitMetadataBatch(
  repoPath: string,
  shas: readonly string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<CommitMetadata[]> {
  const result = await gitExecutor.run(
    ['show', '-s', '-z', '--date=iso-strict', COMMIT_METADATA_FORMAT, '--end-of-options', ...shas],
    { cwd: repoPath, env }
  );
  const tokens = result.stdout.split('\0');
  if (tokens[tokens.length - 1] === '') {
    tokens.pop();
  }
  const metadata: CommitMetadata[] = [];
  for (let i = 0; i + COMMIT_METADATA_FIELD_COUNT <= tokens.length; i += COMMIT_METADATA_FIELD_COUNT) {
    metadata.push(parseCommitMetadataRecord(tokens, i, shas[metadata.length] ?? ''));
  }
  return metadata;
}

function parseCoAuthors(value: string): GitCommitDetail['coAuthors'] {
  const coAuthors: GitCommitDetail['coAuthors'] = [];
  const seen = new Set<string>();

  for (const trailerValue of value.trim().split('\x1e')) {
    const match = trailerValue.trim().match(/^(.*?)\s*<([^<>]+)>$/);

    if (!match) {
      continue;
    }

    const name = match[1]?.trim() ?? '';
    const email = match[2]?.trim() ?? '';

    if (!name || !email) {
      continue;
    }

    const identity = `${name}\0${email.toLowerCase()}`;

    if (seen.has(identity)) {
      continue;
    }

    seen.add(identity);
    coAuthors.push({
      name,
      email,
      avatarUrl: gravatarUrlForEmail(email, 96)
    });
  }

  return coAuthors;
}

function removeCoAuthorTrailers(
  body: string,
  coAuthors: GitCommitDetail['coAuthors']
): string {
  if (coAuthors.length === 0) {
    return body;
  }

  const identities = new Set(
    coAuthors.map(({ name, email }) => `${name}\0${email?.toLowerCase() ?? ''}`)
  );

  return body
    .split('\n')
    .filter((line) => {
      const match = line.match(/^Co-Authored-By\s*:\s*(.*?)\s*<([^<>]+)>\s*$/i);

      if (!match) {
        return true;
      }

      const name = match[1]?.trim() ?? '';
      const email = match[2]?.trim().toLowerCase() ?? '';
      return !identities.has(`${name}\0${email}`);
    })
    .join('\n')
    .trim();
}

async function loadCommitFiles(
  repoPath: string,
  sha: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitFileChangeDetail[]> {
  const result = await gitExecutor.run(
    [
      'show',
      '--format=',
      '--first-parent',
      '--diff-merges=first-parent',
      '--name-status',
      '-z',
      '--find-renames',
      '--find-copies',
      sha
    ],
    { cwd: repoPath, env }
  );

  return parseNameStatus(result.stdout);
}

async function loadCommitStats(
  repoPath: string,
  sha: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitCommitDetail['stats']> {
  const result = await gitExecutor.run(
    ['show', '--format=', '--first-parent', '--diff-merges=first-parent', '--shortstat', sha],
    { cwd: repoPath, env }
  );
  return parseShortStat(result.stdout);
}

async function loadCommitFileDiff(
  repoPath: string,
  request: Extract<GitFileDiffRequest, { kind: 'commit' }>,
  env: NodeJS.ProcessEnv | undefined,
  options?: { knownBinary?: boolean }
): Promise<GitFileDiff> {
  assertDiffPathsAreSafe(request.path, request.originalPath);
  const pathspec = createDiffPathspec(request.path, request.originalPath);
  const isBinary = options?.knownBinary ?? (await isCommitFileBinary(repoPath, request.sha, pathspec, env));

  if (isBinary) {
    return createOmittedDiff(repoPath, request.path, request.originalPath, 'commit', 'binary');
  }

  let patch: string;

  try {
    patch = (
      await gitExecutor.run(
        withLiteralPathspec(
          'show',
          '--format=',
          '--first-parent',
          '--diff-merges=first-parent',
          '--patch',
          '--binary',
          '--find-renames',
          '--find-copies',
          request.sha,
          '--',
          ...pathspec
        ),
        { cwd: repoPath, env, maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES }
      )
    ).stdout;
  } catch (error) {
    if (error instanceof GitOutputLimitError) {
      return createOmittedDiff(repoPath, request.path, request.originalPath, 'commit', 'too-large');
    }

    throw error;
  }

  return {
    repoPath,
    path: request.path,
    originalPath: request.originalPath,
    mode: 'commit',
    patch,
    isBinary: false,
    loadedAt: new Date().toISOString()
  };
}

async function loadCommitSelectionFileDiff(
  repoPath: string,
  request: Extract<GitFileDiffRequest, { kind: 'selection' }>,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitFileDiff> {
  assertDiffPathsAreSafe(request.path, request.originalPath);
  const selection = await resolveCommitSelection(repoPath, request.shas, env);

  if (selection.range) {
    return loadCommitRangeFileDiff(repoPath, request, selection.range, env);
  }

  const segments = (
    await mapWithConcurrency(
      selection.metadata.slice().reverse(),
      SPARSE_SELECTION_CONCURRENCY,
      async (metadata) => {
        const files = await loadCommitFiles(repoPath, metadata.sha, env);
        const file = findSelectionFile(files, request.path, request.originalPath);

        if (!file) {
          return undefined;
        }

        const diff = await loadCommitFileDiff(
          repoPath,
          {
            kind: 'commit',
            sha: metadata.sha,
            path: file.path,
            originalPath: file.originalPath
          },
          env
        );

        return {
          sha: metadata.sha,
          shortSha: metadata.sha.slice(0, 8),
          subject: metadata.subject,
          patch: diff.patch,
          isBinary: diff.isBinary,
          omittedReason: diff.omittedReason
        };
      }
    )
  ).filter((segment) => segment !== undefined);

  return {
    repoPath,
    path: request.path,
    originalPath: request.originalPath,
    mode: 'selection',
    patch: '',
    segments,
    isBinary: false,
    loadedAt: new Date().toISOString()
  };
}

async function loadCommitRangeFileDiff(
  repoPath: string,
  request: Extract<GitFileDiffRequest, { kind: 'selection' }>,
  range: NonNullable<ResolvedCommitSelection['range']>,
  env: NodeJS.ProcessEnv | undefined
): Promise<GitFileDiff> {
  const pathspec = createDiffPathspec(request.path, request.originalPath);
  const binaryResult = await gitExecutor.run(
    withLiteralPathspec(
      'diff',
      '--numstat',
      '--find-renames',
      '--find-copies',
      range.baseSha,
      range.headSha,
      '--',
      ...pathspec
    ),
    { cwd: repoPath, env }
  );

  if (isBinaryNumstat(binaryResult.stdout)) {
    return createOmittedDiff(repoPath, request.path, request.originalPath, 'selection', 'binary');
  }

  try {
    const patch = (
      await gitExecutor.run(
        withLiteralPathspec(
          'diff',
          '--binary',
          '--patch',
          '--find-renames',
          '--find-copies',
          range.baseSha,
          range.headSha,
          '--',
          ...pathspec
        ),
        { cwd: repoPath, env, maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES }
      )
    ).stdout;

    return {
      repoPath,
      path: request.path,
      originalPath: request.originalPath,
      mode: 'selection',
      patch,
      isBinary: false,
      loadedAt: new Date().toISOString()
    };
  } catch (error) {
    if (error instanceof GitOutputLimitError) {
      return createOmittedDiff(repoPath, request.path, request.originalPath, 'selection', 'too-large');
    }

    throw error;
  }
}

function findSelectionFile(
  files: GitFileChangeDetail[],
  path: string,
  originalPath: string | undefined
): GitFileChangeDetail | undefined {
  const candidatePaths = new Set([path, originalPath].filter((candidate): candidate is string => Boolean(candidate)));
  return files.find(
    (file) => candidatePaths.has(file.path) || Boolean(file.originalPath && candidatePaths.has(file.originalPath))
  );
}

async function loadWipFileDiff(
  repoPath: string,
  request: Extract<GitFileDiffRequest, { kind: 'wip' }>,
  env: NodeJS.ProcessEnv | undefined,
  knownStatusFile?: GitFileChange,
  options?: { includeStageablePatch?: boolean; knownBinary?: boolean }
): Promise<GitFileDiff> {
  assertSafeRelativePath(request.path);
  // Review loading already has a fresh status snapshot for every selected file.
  const statusFile = knownStatusFile ?? (await loadPathStatus(repoPath, request.path, env))
    .files.find((file) => file.path === request.path);
  const originalPath = statusFile?.originalPath;
  assertDiffPathsAreSafe(request.path, originalPath);
  const mode = request.staged ? 'wip-staged' : 'wip-unstaged';
  const isBinary = options?.knownBinary ?? (request.staged
    ? await isStagedFileBinary(repoPath, request.path, statusFile, env)
    : await isUnstagedFileBinary(repoPath, request.path, statusFile, env));

  if (isBinary) {
    return createOmittedDiff(repoPath, request.path, originalPath, mode, 'binary');
  }

  const includeStageablePatch = options?.includeStageablePatch ?? true;
  let patch: string;
  let stageablePatch: string | undefined;

  try {
    if (includeStageablePatch) {
      [patch, stageablePatch] = await Promise.all([
        request.staged
          ? loadStagedPatch(repoPath, request.path, statusFile, env)
          : loadUnstagedPatch(repoPath, request.path, statusFile, env),
        request.staged
          ? loadStagedPatch(repoPath, request.path, statusFile, env, 0)
          : loadUnstagedPatch(repoPath, request.path, statusFile, env, 0)
      ]);
    } else {
      patch = request.staged
        ? await loadStagedPatch(repoPath, request.path, statusFile, env)
        : await loadUnstagedPatch(repoPath, request.path, statusFile, env);
    }
  } catch (error) {
    if (error instanceof GitOutputLimitError) {
      return createOmittedDiff(repoPath, request.path, originalPath, mode, 'too-large');
    }

    throw error;
  }

  return {
    repoPath,
    path: request.path,
    originalPath,
    mode,
    patch,
    ...(stageablePatch !== undefined ? { stageablePatch } : {}),
    isBinary: false,
    loadedAt: new Date().toISOString()
  };
}

async function loadStagedPatch(
  repoPath: string,
  path: string,
  statusFile: GitFileChange | undefined,
  env: NodeJS.ProcessEnv | undefined,
  unifiedContext?: number
): Promise<string> {
  return (
    await gitExecutor.run(
      [
        '--literal-pathspecs',
        'diff',
        '--cached',
        '--binary',
        '--patch',
        ...unifiedContextArgs(unifiedContext),
        '--find-renames',
        '--find-copies',
        '--',
        ...createDiffPathspec(path, statusFile?.originalPath)
      ],
      { cwd: repoPath, env, maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES }
    )
  ).stdout;
}

async function loadUnstagedPatch(
  repoPath: string,
  path: string,
  statusFile: GitFileChange | undefined,
  env: NodeJS.ProcessEnv | undefined,
  unifiedContext?: number
): Promise<string> {
  if (statusFile?.status === 'untracked') {
    return (
      await gitExecutor.run(
        withLiteralPathspec(
          'diff',
          '--no-index',
          '--binary',
          '--patch',
          ...unifiedContextArgs(unifiedContext),
          '--',
          '/dev/null',
          path
        ),
        {
          cwd: repoPath,
          env,
          allowedExitCodes: [1],
          maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES
        }
      )
    ).stdout;
  }

  return (
    await gitExecutor.run(
      [
        '--literal-pathspecs',
        'diff',
        '--binary',
        '--patch',
        ...unifiedContextArgs(unifiedContext),
        '--find-renames',
        '--find-copies',
        '--',
        ...createDiffPathspec(path, statusFile?.originalPath)
      ],
      { cwd: repoPath, env, maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES }
    )
  ).stdout;
}

function unifiedContextArgs(unifiedContext: number | undefined): string[] {
  return typeof unifiedContext === 'number' ? [`--unified=${unifiedContext}`] : [];
}

function normalizePatch(patch: string): string {
  if (!patch || !patch.includes('@@')) {
    throw new Error('A textual patch hunk is required.');
  }

  return patch.endsWith('\n') ? patch : `${patch}\n`;
}

function createDiffPathspec(path: string, originalPath: string | undefined): string[] {
  if (!originalPath || originalPath === path) {
    return [path];
  }

  return [originalPath, path];
}

async function isCommitFileBinary(
  repoPath: string,
  sha: string,
  pathspec: string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<boolean> {
  const result = await gitExecutor.run(
    withLiteralPathspec(
      'show',
      '--format=',
      '--first-parent',
      '--diff-merges=first-parent',
      '--numstat',
      '--find-renames',
      '--find-copies',
      sha,
      '--',
      ...pathspec
    ),
    { cwd: repoPath, env }
  );
  return isBinaryNumstat(result.stdout);
}

async function isStagedFileBinary(
  repoPath: string,
  path: string,
  statusFile: GitFileChange | undefined,
  env: NodeJS.ProcessEnv | undefined
): Promise<boolean> {
  const result = await gitExecutor.run(
    withLiteralPathspec(
      'diff',
      '--cached',
      '--numstat',
      '--find-renames',
      '--find-copies',
      '--',
      ...createDiffPathspec(path, statusFile?.originalPath)
    ),
    { cwd: repoPath, env }
  );
  return isBinaryNumstat(result.stdout);
}

async function isUnstagedFileBinary(
  repoPath: string,
  path: string,
  statusFile: GitFileChange | undefined,
  env: NodeJS.ProcessEnv | undefined
): Promise<boolean> {
  if (statusFile?.status === 'untracked') {
    const result = await gitExecutor.run(withLiteralPathspec('diff', '--no-index', '--numstat', '--', '/dev/null', path), {
      cwd: repoPath,
      env,
      allowedExitCodes: [1]
    });
    return isBinaryNumstat(result.stdout);
  }

  const result = await gitExecutor.run(
    withLiteralPathspec(
      'diff',
      '--numstat',
      '--find-renames',
      '--find-copies',
      '--',
      ...createDiffPathspec(path, statusFile?.originalPath)
    ),
    { cwd: repoPath, env }
  );
  return isBinaryNumstat(result.stdout);
}

function createOmittedDiff(
  repoPath: string,
  path: string,
  originalPath: string | undefined,
  mode: GitFileDiff['mode'],
  omittedReason: NonNullable<GitFileDiff['omittedReason']>
): GitFileDiff {
  return {
    repoPath,
    path,
    originalPath,
    mode,
    patch: '',
    isBinary: omittedReason === 'binary',
    omittedReason,
    loadedAt: new Date().toISOString()
  };
}

function isBinaryNumstat(output: string): boolean {
  return output.split('\n').some((line) => line.startsWith('-\t-\t'));
}

function withLiteralPathspec(...args: string[]): string[] {
  return ['--literal-pathspecs', ...args];
}

function assertDiffPathsAreSafe(path: string, originalPath: string | undefined): void {
  assertSafeRelativePath(path);

  if (originalPath) {
    assertSafeRelativePath(originalPath);
  }
}

function createHeadRestorePathspec(file: GitFileChange): string[] {
  if (file.indexStatus === 'added' || file.indexStatus === 'copied' || file.status === 'untracked') {
    return [];
  }

  if (file.indexStatus === 'renamed' && file.originalPath) {
    return [file.originalPath];
  }

  return [file.path];
}

function shouldCleanDiscardedPath(file: GitFileChange): boolean {
  return file.status === 'untracked' || file.indexStatus === 'added' || file.indexStatus === 'copied' || file.indexStatus === 'renamed';
}

function wipFileToDetail(file: GitFileChange): GitFileChangeDetail {
  return {
    path: file.path,
    originalPath: file.originalPath,
    status: file.status,
    staged: file.staged,
    unstaged: file.unstaged,
    conflicted: file.conflicted
  };
}

function assertSafeRelativePath(path: string): void {
  const normalizedPath = pathModule.normalize(path);

  if (!path || pathModule.isAbsolute(path) || normalizedPath === '..' || normalizedPath.startsWith(`..${pathModule.sep}`)) {
    throw new Error('A repository-relative file path is required.');
  }
}

function createIgnoreRule(input: GitIgnoreInput): string {
  const repositoryPath = input.path.split(pathModule.sep).join('/');

  if (input.mode === 'extension') {
    const extension = pathModule.posix.extname(repositoryPath);
    if (!extension) {
      throw new Error('That file has no extension to ignore.');
    }
    return `*${escapeGitIgnorePattern(extension)}`;
  }

  if (input.mode === 'folder') {
    const folder = pathModule.posix.dirname(repositoryPath);
    if (folder === '.') {
      throw new Error('That file is in the repository root and has no containing folder to ignore.');
    }
    return `/${escapeGitIgnorePattern(folder)}/`;
  }

  return `/${escapeGitIgnorePattern(repositoryPath)}`;
}

function escapeGitIgnorePattern(value: string): string {
  const escaped = value.replaceAll('\\', '\\\\').replace(/[?*[\]]/gu, '\\$&');
  return escaped.replace(/ +$/u, (spaces) => spaces.replaceAll(' ', '\\ '));
}

function isFileNotFoundError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isSymbolicLinkOpenError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ELOOP';
}

async function readGitIgnoreContents(ignoreFilePath: string): Promise<string> {
  let handle;

  try {
    handle = await open(ignoreFilePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      throw new Error('The repository-root .gitignore is not a regular file.');
    }
    return await handle.readFile('utf8');
  } catch (error) {
    if (isFileNotFoundError(error)) {
      return '';
    }
    if (isSymbolicLinkOpenError(error)) {
      throw new Error('Refusing to update a symbolic-link .gitignore file.', { cause: error });
    }
    throw error;
  } finally {
    await handle?.close();
  }
}

async function appendGitIgnoreRule(ignoreFilePath: string, rule: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let handle;

    try {
      handle = await open(
        ignoreFilePath,
        fsConstants.O_RDWR | fsConstants.O_APPEND | fsConstants.O_CREAT | fsConstants.O_NOFOLLOW,
        0o666
      );
      const beforeRead = await handle.stat();
      if (!beforeRead.isFile()) {
        throw new Error('The repository-root .gitignore is not a regular file.');
      }
      const contents = await handle.readFile('utf8');
      if (contents.split(/\r?\n/u).includes(rule)) {
        return;
      }

      const beforeAppend = await handle.stat();
      if (beforeAppend.size !== beforeRead.size || beforeAppend.mtimeMs !== beforeRead.mtimeMs) {
        continue;
      }

      const prefix = contents.length === 0 || contents.endsWith('\n') ? '' : '\n';
      await handle.write(`${prefix}${rule}\n`, undefined, 'utf8');
      return;
    } catch (error) {
      if (isSymbolicLinkOpenError(error)) {
        throw new Error('Refusing to update a symbolic-link .gitignore file.', { cause: error });
      }
      throw error;
    } finally {
      await handle?.close();
    }
  }

  throw new Error('.gitignore changed while adding the rule. Try the ignore action again.');
}

function splitParents(value: string): string[] {
  return value.split(' ').filter((parent) => parent.length > 0);
}

async function hasHead(repoPath: string): Promise<boolean> {
  try {
    await gitExecutor.run(['rev-parse', '--verify', 'HEAD'], { cwd: repoPath });
    return true;
  } catch (error) {
    if (error instanceof GitCommandError) {
      return false;
    }

    throw error;
  }
}

async function loadPathStatus(
  repoPath: string,
  path: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<Awaited<ReturnType<typeof loadStatus>>> {
  const scopedStatus = await loadStatus(repoPath, env, [path]);
  const matchesPath = (file: { path: string }): boolean => file.path === path || file.path.startsWith(`${path}/`);

  if (!scopedStatus.files.some((file) => matchesPath(file) && file.staged &&
    (file.indexStatus === 'added' || file.indexStatus === 'deleted'))) {
    return scopedStatus;
  }

  // A scoped path can hide the other side of a staged rename. Only additions
  // and deletions need the repository-wide fallback to recover that pairing.
  const fullStatus = await loadStatus(repoPath, env);
  return fullStatus.files.some(
    (file) => matchesPath(file) && file.originalPath
  )
    ? fullStatus
    : scopedStatus;
}

async function mapWithConcurrency<Value, Result>(
  values: readonly Value[],
  concurrency: number,
  mapper: (value: Value, index: number) => Promise<Result>
): Promise<Result[]> {
  const results = new Array<Result>(values.length);
  const workerCount = Math.min(Math.max(1, concurrency), values.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(values[index]!, index);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

async function loadBulkBinaryPaths(
  repoPath: string,
  args: string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<Set<string> | undefined> {
  try {
    const result = await gitExecutor.run(args, { cwd: repoPath, env });
    return parseBinaryPathsFromNumstatZ(result.stdout);
  } catch {
    return undefined;
  }
}

function parseBinaryPathsFromNumstatZ(output: string): Set<string> {
  const binaryPaths = new Set<string>();
  const tokens = output.split('\0');

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    const firstTab = token.indexOf('\t');
    if (firstTab === -1) continue;
    const secondTab = token.indexOf('\t', firstTab + 1);
    if (secondTab === -1) continue;
    const added = token.slice(0, firstTab);
    const deleted = token.slice(firstTab + 1, secondTab);
    const pathPart = token.slice(secondTab + 1);
    const isBinary = added === '-' && deleted === '-';

    if (pathPart.length === 0) {
      // Rename or copy: followed by oldPath and newPath NUL-terminated tokens.
      const newPath = tokens[index + 2];
      index += 2;
      if (isBinary && newPath) {
        binaryPaths.add(newPath);
      }
      continue;
    }

    if (isBinary) {
      binaryPaths.add(pathPart);
    }
  }

  return binaryPaths;
}

async function loadBulkDiffSections(
  repoPath: string,
  args: string[],
  files: ReadonlyArray<{ path: string; originalPath?: string }>,
  env: NodeJS.ProcessEnv | undefined
): Promise<Map<string, string> | undefined> {
  if (files.length === 0) {
    return new Map();
  }

  try {
    const result = await gitExecutor.run(args, {
      cwd: repoPath,
      env,
      maxStdoutBytes: MAX_REVIEW_PLAN_PATCH_BYTES
    });
    return splitBulkDiffByFile(result.stdout, files);
  } catch (error) {
    if (error instanceof GitOutputLimitError) {
      return undefined;
    }
    return undefined;
  }
}

function splitBulkDiffByFile(
  output: string,
  files: ReadonlyArray<{ path: string; originalPath?: string }>
): Map<string, string> {
  const sectionsByPath = new Map<string, string>();
  if (!output) {
    return sectionsByPath;
  }

  const headerToPath = new Map<string, string>();
  for (const file of files) {
    const oldPath = file.originalPath ?? file.path;
    headerToPath.set(`diff --git a/${oldPath} b/${file.path}`, file.path);
  }

  const prefix = 'diff --git ';
  const starts: number[] = [];
  let cursor = 0;

  while (cursor < output.length) {
    if (output.startsWith(prefix, cursor)) {
      starts.push(cursor);
    }
    const nextNewline = output.indexOf('\n', cursor);
    if (nextNewline === -1) break;
    cursor = nextNewline + 1;
  }

  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1] : output.length;
    const headerEnd = output.indexOf('\n', start);
    const headerLine = headerEnd === -1 ? output.slice(start, end) : output.slice(start, headerEnd);
    const matchedPath = headerToPath.get(headerLine);
    if (matchedPath && !sectionsByPath.has(matchedPath)) {
      sectionsByPath.set(matchedPath, output.slice(start, end));
    }
  }

  return sectionsByPath;
}

async function loadGitObjectTextsBatch(
  repoPath: string,
  objectSpecs: readonly string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<Map<string, string>> {
  const results = new Map<string, string>();
  if (objectSpecs.length === 0) {
    return results;
  }

  const uniqueSpecs = [...new Set(objectSpecs)];
  const batchableSpecs: string[] = [];
  const fallbackSpecs: string[] = [];
  for (const spec of uniqueSpecs) {
    if (spec.includes('\n') || spec.includes('\r')) {
      fallbackSpecs.push(spec);
    } else {
      batchableSpecs.push(spec);
    }
  }

  if (batchableSpecs.length > 0) {
    try {
      const checkResult = await gitExecutor.run(
        ['cat-file', '--batch-check=%(objecttype) %(objectsize)'],
        {
          cwd: repoPath,
          env,
          input: `${batchableSpecs.join('\n')}\n`
        }
      );
      const checkLines = checkResult.stdout.split('\n');
      const eligibleSpecs: string[] = [];
      let totalExpectedBytes = 0;

      for (let i = 0; i < batchableSpecs.length; i += 1) {
        const line = checkLines[i];
        if (!line) continue;
        const sep = line.indexOf(' ');
        if (sep === -1) continue;
        const objectType = line.slice(0, sep);
        const objectSize = Number(line.slice(sep + 1));
        if (objectType !== 'blob' || !Number.isFinite(objectSize) || objectSize < 0 || objectSize > MAX_DIFF_OUTPUT_BYTES) {
          continue;
        }
        // Stop requesting more blobs once we already exceed the review context cap by a comfortable margin.
        if (totalExpectedBytes + objectSize > MAX_REVIEW_PLAN_CONTEXT_BYTES * 2) {
          continue;
        }
        totalExpectedBytes += objectSize;
        eligibleSpecs.push(batchableSpecs[i]);
      }

      if (eligibleSpecs.length > 0) {
        const batchResult = await gitExecutor.run(['cat-file', '--batch'], {
          cwd: repoPath,
          env,
          input: `${eligibleSpecs.join('\n')}\n`,
          includeStdoutBuffer: true
        });
        const buffer = batchResult.stdoutBuffer;
        if (buffer) {
          let offset = 0;
          for (let i = 0; i < eligibleSpecs.length && offset < buffer.length; i += 1) {
            const lineEnd = buffer.indexOf(0x0a, offset);
            if (lineEnd === -1) break;
            const header = buffer.toString('utf8', offset, lineEnd);
            offset = lineEnd + 1;
            const lastSpace = header.lastIndexOf(' ');
            const size = lastSpace === -1 ? Number.NaN : Number(header.slice(lastSpace + 1));
            if (!Number.isFinite(size) || size < 0 || header.endsWith(' missing')) {
              continue;
            }
            if (offset + size > buffer.length) break;
            results.set(eligibleSpecs[i], buffer.toString('utf8', offset, offset + size));
            offset += size + 1; // Trailing LF after object content.
          }
        }
      }
    } catch {
      fallbackSpecs.push(...batchableSpecs);
    }
  }

  if (fallbackSpecs.length > 0) {
    const fallbackValues = await mapWithConcurrency(
      fallbackSpecs,
      6,
      (spec) => loadGitObjectText(repoPath, spec, env)
    );
    for (let i = 0; i < fallbackSpecs.length; i += 1) {
      const value = fallbackValues[i];
      if (value !== undefined) {
        results.set(fallbackSpecs[i], value);
      }
    }
  }

  return results;
}

async function loadGitObjectText(
  repoPath: string,
  object: string,
  env: NodeJS.ProcessEnv | undefined
): Promise<string | undefined> {
  try {
    return (
      await gitExecutor.run(['show', object], {
        cwd: repoPath,
        env,
        maxStdoutBytes: MAX_DIFF_OUTPUT_BYTES
      })
    ).stdout;
  } catch (error) {
    if (error instanceof GitCommandError || error instanceof GitOutputLimitError) {
      return undefined;
    }

    throw error;
  }
}

async function loadWorktreeText(repoPath: string, relativePath: string): Promise<string | undefined> {
  try {
    const filePath = pathModule.join(repoPath, relativePath);
    const fileStats = await stat(filePath);

    if (fileStats.size > MAX_DIFF_OUTPUT_BYTES) {
      return undefined;
    }

    const contents = await readFile(filePath, 'utf8');
    return Buffer.byteLength(contents) <= MAX_DIFF_OUTPUT_BYTES ? contents : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }
}

function limitReviewPatchPayload(patches: ReviewPatchInput[]): ReviewPatchInput[] {
  let loadedPatchBytes = 0;
  let loadedContextBytes = 0;

  return patches.map((patch) => {
    const patchBytes = Buffer.byteLength(patch.diff.patch);
    let limitedPatch = patch;

    if (loadedPatchBytes + patchBytes <= MAX_REVIEW_PLAN_PATCH_BYTES) {
      loadedPatchBytes += patchBytes;
    } else {
      limitedPatch = {
        ...patch,
        fileContext: undefined,
        diff: {
          ...patch.diff,
          patch: '',
          stageablePatch: undefined,
          isBinary: false,
          omittedReason: 'too-large'
        }
      };
    }

    if (!limitedPatch.fileContext) {
      return limitedPatch;
    }

    const contextBytes = Buffer.byteLength(limitedPatch.fileContext.oldContents) +
      Buffer.byteLength(limitedPatch.fileContext.newContents);

    if (loadedContextBytes + contextBytes > MAX_REVIEW_PLAN_CONTEXT_BYTES) {
      return { ...limitedPatch, fileContext: undefined };
    }

    loadedContextBytes += contextBytes;
    return limitedPatch;
  });
}

function createOperationResult(
  repoPath: string,
  undoEntry?: GitUndoEntry,
  invalidates: readonly GitQueryInvalidation[] = [
    'overview',
    'graph',
    'wip-detail',
    'file-diff',
    'review-plan'
  ]
): GitOperationResult {
  return {
    repoPath,
    happenedAt: new Date().toISOString(),
    undoEntry,
    invalidates: [...invalidates]
  };
}
