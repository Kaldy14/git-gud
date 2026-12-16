import type { GitBranchState, GitFileChange, GitStatusCode, GitStatusSummary } from '@shared/types';

const ZERO_BRANCH: GitBranchState = {
  head: '(unknown)',
  ahead: 0,
  behind: 0,
  isDetached: false
};

export function parseStatusPorcelainV2(output: string): GitStatusSummary {
  const tokens = output.split('\0');
  const files: GitFileChange[] = [];
  const branch: GitBranchState = { ...ZERO_BRANCH };
  let stagedCount = 0;
  let unstagedCount = 0;
  let untrackedCount = 0;
  let conflictedCount = 0;
  let dirtyCount = 0;

  const recordFile = (file: GitFileChange): void => {
    files.push(file);
    if (file.staged) stagedCount += 1;
    if (file.unstaged) unstagedCount += 1;
    if (file.status === 'untracked') untrackedCount += 1;
    if (file.conflicted) conflictedCount += 1;
    if (file.status !== 'ignored') dirtyCount += 1;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (token.length === 0) {
      continue;
    }

    const prefix = token.charCodeAt(0);

    if (prefix === 35 /* # */ && token.charCodeAt(1) === 32) {
      parseBranchHeader(token, branch);
      continue;
    }

    if (prefix === 63 /* ? */ && token.charCodeAt(1) === 32) {
      recordFile(createFileChange(token.slice(2), undefined, 'untracked', 'untracked', false));
      continue;
    }

    if (prefix === 33 /* ! */ && token.charCodeAt(1) === 32) {
      recordFile(createFileChange(token.slice(2), undefined, 'ignored', 'ignored', false));
      continue;
    }

    if (prefix === 49 /* 1 */ && token.charCodeAt(1) === 32) {
      const path = sliceAfterSpaces(token, 8);
      recordFile(createFileChange(path, undefined, statusCharToCode(token[2]), statusCharToCode(token[3]), false));
      continue;
    }

    if (prefix === 50 /* 2 */ && token.charCodeAt(1) === 32) {
      const path = sliceAfterSpaces(token, 9);
      let nextIndex = index + 1;

      while (nextIndex < tokens.length && tokens[nextIndex].length === 0) {
        nextIndex += 1;
      }

      const originalPath = nextIndex < tokens.length ? tokens[nextIndex] : undefined;

      if (originalPath) {
        index = nextIndex;
      }

      recordFile(createFileChange(path, originalPath, statusCharToCode(token[2]), statusCharToCode(token[3]), false));
      continue;
    }

    if (prefix === 117 /* u */ && token.charCodeAt(1) === 32) {
      const path = sliceAfterSpaces(token, 10);
      recordFile(createFileChange(path, undefined, 'conflicted', 'conflicted', true));
    }
  }

  return {
    branch,
    files,
    stagedCount,
    unstagedCount,
    untrackedCount,
    conflictedCount,
    dirtyCount,
    isDirty: dirtyCount > 0
  };
}

function sliceAfterSpaces(token: string, count: number): string {
  let pos = -1;

  for (let i = 0; i < count; i += 1) {
    pos = token.indexOf(' ', pos + 1);

    if (pos === -1) {
      return '';
    }
  }

  return token.slice(pos + 1);
}

function parseBranchHeader(token: string, branch: GitBranchState): void {
  const [key, value] = splitHeader(token);

  if (key === 'branch.oid') {
    branch.oid = value === '(initial)' ? undefined : value;
    return;
  }

  if (key === 'branch.head') {
    branch.head = value;
    branch.isDetached = value === '(detached)';
    return;
  }

  if (key === 'branch.upstream') {
    branch.upstream = value;
    return;
  }

  if (key === 'branch.ab') {
    const match = /^\+(\d+) -(\d+)$/.exec(value);

    if (match) {
      branch.ahead = Number(match[1]);
      branch.behind = Number(match[2]);
    }
  }
}

function splitHeader(token: string): [string, string] {
  const separatorIndex = token.indexOf(' ', 2);

  if (separatorIndex === -1) {
    return [token.slice(2), ''];
  }

  return [token.slice(2, separatorIndex), token.slice(separatorIndex + 1)];
}

function createFileChange(
  path: string,
  originalPath: string | undefined,
  indexStatus: GitStatusCode,
  worktreeStatus: GitStatusCode,
  conflicted: boolean
): GitFileChange {
  const staged = !conflicted && indexStatus !== 'unmodified' && indexStatus !== 'untracked' && indexStatus !== 'ignored';
  const unstaged = !conflicted && (worktreeStatus !== 'unmodified' || indexStatus === 'untracked');
  const status = conflicted ? 'conflicted' : selectDisplayStatus(indexStatus, worktreeStatus);

  return {
    path,
    originalPath,
    indexStatus,
    worktreeStatus,
    status,
    staged,
    unstaged,
    conflicted
  };
}

function selectDisplayStatus(indexStatus: GitStatusCode, worktreeStatus: GitStatusCode): GitStatusCode {
  if (indexStatus === 'untracked' || worktreeStatus === 'untracked') {
    return 'untracked';
  }

  if (worktreeStatus !== 'unmodified') {
    return worktreeStatus;
  }

  return indexStatus;
}

function statusCharToCode(value: string | undefined): GitStatusCode {
  switch (value) {
    case undefined:
    case '.':
    case ' ':
      return 'unmodified';
    case 'M':
      return 'modified';
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case '?':
      return 'untracked';
    case '!':
      return 'ignored';
    case 'U':
      return 'conflicted';
    default:
      return 'modified';
  }
}
