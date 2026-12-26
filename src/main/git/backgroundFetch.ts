import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, delimiter, join, resolve } from 'node:path';

import type { RepoTab } from '@shared/types';

import { createProfileCommandEnv } from '../profiles';
import { GitCommandError, type GitCommandOptions, gitExecutor } from './exec';
import { loadRemotes } from './repositoryOverview';

type FetchTab = Pick<RepoTab, 'path' | 'assignedProfileId'>;
type RefUpdateRunner = (task: () => Promise<void>) => Promise<void>;

// `--progress` makes a working transfer report at least every few seconds, so
// silence means it hangs. The overall limit only stops one that merely trickles.
const STALL_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 60_000;
const REF_UPDATE_TIMEOUT_MS = 10 * 60_000;
// Longer than any download can live, for a process ID that was reused.
const ABANDONED_AFTER_MS = 24 * 60 * 60_000;

// Git's own `gc` also removes `tmp_objdir-*` directories once they are two weeks old.
const PRIVATE_PREFIX = 'tmp_objdir-git-gud-';
// Names, not paths: a linked worktree or symlink can spell the same directory differently.
const privateDirectoriesInUse = new Set<string>();

/**
 * Fetches every remote without leaving partial packs behind. A killed `git fetch`
 * keeps its unfinished `tmp_pack_*` and cannot resume it, so each attempt on a slow
 * connection would cost its full size in disk space.
 *
 * Objects are therefore downloaded into a private directory that is always deleted,
 * and moved into the repository only when complete. The refs move in a second, short
 * fetch. Only that step runs inside `updateRefs`, so a long download holds no lock.
 */
export async function fetchRepositoryInBackground(
  tab: FetchTab,
  updateRefs: RefUpdateRunner = (task) => task()
): Promise<void> {
  const env = { ...createProfileCommandEnv(tab.assignedProfileId), GIT_TERMINAL_PROMPT: '0' };
  const objectsPath = await loadObjectsPath(tab.path, env);
  await removeAbandonedDirectories(objectsPath);

  let fetchedAny = false;
  let firstError: unknown;
  for (const remote of await loadFetchableRemotes(tab.path, env)) {
    try {
      await fetchRemote(tab.path, remote, env, objectsPath, updateRefs);
      fetchedAny = true;
    } catch (error) {
      firstError ??= error;
    }
  }
  // One deleted or unreachable remote must not push the working ones into backoff.
  if (!fetchedAny && firstError) throw firstError;
}

async function fetchRemote(
  repoPath: string,
  remote: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string,
  updateRefs: RefUpdateRunner
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    if (!await downloadObjects(repoPath, remote, env, objectsPath)) return;
    try {
      await updateRefs(() => updateRefsWithoutDownload(repoPath, remote, env, objectsPath));
      return;
    } catch (error) {
      // Exit code 1 means Git rejected single refs. Anything else is most likely a
      // push that landed between the two steps, which a second round picks up.
      if (attempt === 2 || !(error instanceof GitCommandError) || error.exitCode === 1) throw error;
    }
  }
}

/** Returns whether the remote has ref changes to apply. */
async function downloadObjects(
  repoPath: string,
  remote: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string
): Promise<boolean> {
  return withPrivateDirectory(objectsPath, async (privatePath) => {
    const result = await gitExecutor.run(['fetch', '--dry-run', ...fetchArguments(remote)], {
      ...fetchOptions(repoPath, env, objectsPath, privatePath),
      timeoutMs: DOWNLOAD_TIMEOUT_MS
    }).catch((error: unknown) => {
      // Rejected refs exit with 1. The real fetch then decides what it can still
      // update, and reports the rejection.
      if (error instanceof GitCommandError && error.exitCode === 1 && error.stderr.includes(' -> ')) return error;
      throw error;
    });
    if (!result.stderr.includes(' -> ')) return false;
    await moveObjects(privatePath, objectsPath);
    return true;
  });
}

async function updateRefsWithoutDownload(
  repoPath: string,
  remote: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string
): Promise<void> {
  await withPrivateDirectory(objectsPath, async (privatePath) => {
    // With a file in place of the pack directory Git can use the objects it already
    // has, but fails instead of downloading when the remote has moved on again.
    await writeFile(join(privatePath, 'pack'), '');
    await gitExecutor.run(['-c', 'fetch.unpackLimit=1', 'fetch', ...fetchArguments(remote)], {
      ...fetchOptions(repoPath, env, objectsPath, privatePath),
      timeoutMs: REF_UPDATE_TIMEOUT_MS
    });
  });
}

function fetchArguments(remote: string): string[] {
  return [
    '--prune', '--progress', '--no-auto-gc', '--no-write-fetch-head',
    '--no-write-commit-graph', '--no-recurse-submodules', '--', remote
  ];
}

function fetchOptions(
  repoPath: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string,
  privatePath: string
): GitCommandOptions {
  // Quoted because an unquoted entry ends at the first `:` (or `;` on Windows).
  const alternates = [`"${objectsPath.replace(/["\\]/g, '\\$&')}"`];
  const inherited = env.GIT_ALTERNATE_OBJECT_DIRECTORIES ?? process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
  if (inherited) alternates.push(inherited);
  return {
    cwd: repoPath,
    kind: 'fetch',
    env: {
      ...env,
      GIT_OBJECT_DIRECTORY: privatePath,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: alternates.join(delimiter)
    },
    cancellable: true,
    idleTimeoutMs: STALL_TIMEOUT_MS
  };
}

async function loadFetchableRemotes(repoPath: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const [remotes, skipped] = await Promise.all([
    loadRemotes(repoPath, env),
    // The remotes that `git fetch --all` leaves out.
    gitExecutor.run(
      ['config', '--null', '--type=bool', '--get-regexp', '^remote\\..*\\.(skipfetchall|skipdefaultupdate)$'],
      { cwd: repoPath, env, allowedExitCodes: [0, 1] }
    )
  ]);
  const skippedNames = new Set(skipped.stdout.split('\0')
    .map((entry) => /^remote\.(.*)\.[^.]+\ntrue$/s.exec(entry)?.[1]));
  return remotes
    .filter((remote) => remote.fetchUrl && !skippedNames.has(remote.name))
    .map((remote) => remote.name);
}

/** Linked worktrees resolve to the object directory they share. */
async function loadObjectsPath(repoPath: string, env: NodeJS.ProcessEnv): Promise<string> {
  const result = await gitExecutor.run(['rev-parse', '--git-path', 'objects'], { cwd: repoPath, env });
  return resolve(repoPath, result.stdout.replace(/\r?\n$/, ''));
}

async function withPrivateDirectory<T>(objectsPath: string, task: (path: string) => Promise<T>): Promise<T> {
  const path = await mkdtemp(join(objectsPath, `${PRIVATE_PREFIX}${process.pid}-`));
  privateDirectoriesInUse.add(basename(path));
  try {
    return await task(path);
  } finally {
    // The executor settles only after Git and its children have closed their output.
    await removeDirectory(path);
    privateDirectoriesInUse.delete(basename(path));
  }
}

/**
 * Removes what a crashed or force-quit Git Gud left behind. Only directories carrying
 * our own name are considered: a `tmp_pack_*` may belong to any running Git process.
 */
async function removeAbandonedDirectories(objectsPath: string): Promise<void> {
  for (const name of await readdir(objectsPath)) {
    if (!name.startsWith(PRIVATE_PREFIX)) continue;
    const path = join(objectsPath, name);
    if (privateDirectoriesInUse.has(name)) continue;
    const ownerPid = Number.parseInt(name.slice(PRIVATE_PREFIX.length), 10);
    if (ownerPid === process.pid || !isProcessAlive(ownerPid) || await isOlderThan(path, ABANDONED_AFTER_MS)) {
      await removeDirectory(path);
    }
  }
}

function isProcessAlive(pid: number): boolean {
  if (!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function isOlderThan(path: string, ageMs: number): Promise<boolean> {
  const info = await stat(path).catch(() => undefined);
  return info !== undefined && Date.now() - info.mtimeMs > ageMs;
}

// A failed removal is retried by the next fetch's sweep, so it never fails this one.
async function removeDirectory(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

async function moveObjects(fromPath: string, toPath: string): Promise<void> {
  for (const entry of await readdir(fromPath, { withFileTypes: true })) {
    const from = join(fromPath, entry.name);
    const to = join(toPath, entry.name);
    if (/^[0-9a-f]{2}$/.test(entry.name)) {
      // A directory that is still missing moves whole, with the permissions Git gave
      // it (`core.sharedRepository`). An existing one refuses this and is merged.
      await rename(from, to).catch(() => moveObjectFiles(from, to));
    } else if (entry.name === 'pack') {
      await moveObjectFiles(from, to);
    }
  }
}

async function moveObjectFiles(fromPath: string, toPath: string): Promise<void> {
  await mkdir(toPath, { recursive: true });
  const existing = new Set(await readdir(toPath));
  const names = (await readdir(fromPath))
    // A `.keep` would exempt the pack from every later repack.
    .filter((name) => !name.startsWith('tmp_') && !name.endsWith('.keep') && !existing.has(name))
    // Git discovers a pack through its index, so that file goes last.
    .sort((left, right) => Number(left.endsWith('.idx')) - Number(right.endsWith('.idx')));
  for (const name of names) await rename(join(fromPath, name), join(toPath, name));
}
