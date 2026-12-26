import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, delimiter, dirname, join, resolve } from 'node:path';

import type { RepoTab } from '@shared/types';

import { createProfileCommandEnv } from '../profiles';
import { GitCommandError, type GitCommandOptions, gitExecutor } from './exec';
import { loadRemotes } from './repositoryOverview';

type FetchTab = Pick<RepoTab, 'path' | 'assignedProfileId'>;
type RefUpdateRunner = (task: () => Promise<void>) => Promise<void>;
type RefChange = { ref: string; oldSha: string; newSha: string };
type Download = { changes: RefChange[]; rejectedRefs: string[] };

// `--progress` makes a working transfer report at least every few seconds, so
// silence means it hangs. The overall limit only stops one that merely trickles.
const STALL_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 60_000;
const REF_UPDATE_TIMEOUT_MS = 10 * 60_000;
// For an application process ID that was reused, and on Windows. Never applies while Git still runs.
const ABANDONED_AFTER_MS = 24 * 60 * 60_000;

// Git's own `gc` also removes `tmp_objdir-*` directories once they are two weeks old.
const PRIVATE_PREFIX = 'tmp_objdir-git-gud-';
const WRITER_FILE = 'writer-pid';
// Names, not paths: a linked worktree or symlink can spell the same directory differently.
const privateDirectoriesInUse = new Set<string>();

/**
 * Fetches every remote without leaving partial packs behind. A killed `git fetch`
 * keeps its unfinished `tmp_pack_*` and cannot resume it, so each attempt on a slow
 * connection would cost its full size in disk space.
 *
 * Objects are therefore downloaded into a private directory that is always deleted,
 * and moved into the repository only when complete. The refs then move to exactly the
 * commits that were downloaded, without contacting the remote again: it may have moved
 * on by then. Only that step runs inside `updateRefs`, so a long download holds no lock.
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
    // A cancelled round must not count as done because an earlier remote worked.
    gitExecutor.throwIfCurrentOperationCancelled();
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
  await withPrivateDirectory(objectsPath, async (privatePath) => {
    const { changes, rejectedRefs } = await downloadObjects(repoPath, remote, env, objectsPath, privatePath);
    if (changes.length > 0) {
      await updateRefs(async () => {
        const pending = await loadPendingChanges(repoPath, env, objectsPath, changes);
        if (pending.length === 0) return;
        // Not before the lock is held: a cancelled wait would leave a pack that no ref
        // uses, and the next round would download it again.
        // For the same reason both steps finish once started.
        await gitExecutor.finishBeforeCancelling(async () => {
          await moveObjects(privatePath, objectsPath);
          await applyRefChanges(repoPath, remote, env, pending);
        });
      });
    }
    if (rejectedRefs.length > 0) {
      throw new Error(`Git refused to update ${rejectedRefs.join(', ')} from ${remote}, `
        + 'because that would overwrite a local tag or a branch that is checked out or has diverged.');
    }
  });
}

/** Downloads all new objects and returns the ref changes Git would make with them. */
async function downloadObjects(
  repoPath: string,
  remote: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string,
  privatePath: string
): Promise<Download> {
  const result = await gitExecutor.run([
    // Unpacking a small pack into loose files reports no progress, so a slow one
    // would look stalled.
    '-c', 'fetch.unpackLimit=1',
    // Git moves the remote's HEAD even in a dry run, which would happen outside the lock.
    '-c', `remote.${remote}.followRemoteHEAD=never`,
    'fetch', '--dry-run', '--porcelain', '--prune', '--progress', '--no-auto-gc', '--no-write-fetch-head',
    '--no-write-commit-graph', '--no-recurse-submodules', '--', remote
  ], {
    ...downloadOptions(repoPath, env, objectsPath, privatePath),
    timeoutMs: DOWNLOAD_TIMEOUT_MS
  }).catch((error: unknown) => {
    if (error instanceof GitCommandError) {
      // Rejected refs exit with 1; the others can still be updated.
      if (error.exitCode === 1 && /^! /m.test(error.stdout)) return error;
      if (error.exitCode === 129) throw new Error('Auto-fetch needs Git 2.41 or newer.', { cause: error });
    }
    throw error;
  });
  return parseFetchedRefs(result.stdout);
}

/**
 * Parses `<flag> <old> <new> <ref>` lines. Git can list a followed tag twice. A name that
 * is not valid UTF-8 is left alone: decoded, it could name a different ref.
 */
function parseFetchedRefs(output: string): Download {
  const changes = new Map<string, RefChange>();
  const rejectedRefs: string[] = [];
  for (const line of output.split('\n')) {
    const [, flag, oldSha, newSha, ref] = /^(.) ([0-9a-f]+) ([0-9a-f]+) (refs\/[^]+)$/.exec(line) ?? [];
    if (!ref || flag === '=' || ref.includes('\uFFFD')) continue;
    if (flag === '!') rejectedRefs.push(ref);
    else changes.set(ref, { ref, oldSha, newSha });
  }
  return { changes: [...changes.values()], rejectedRefs };
}

/**
 * Drops refs that a terminal or another worktree moved in the meantime; its result stays.
 * Also drops branches checked out since the download, which only a refspec into
 * `refs/heads` can reach: `update-ref` would move them without their working files.
 */
async function loadPendingChanges(
  repoPath: string,
  env: NodeJS.ProcessEnv,
  objectsPath: string,
  changes: RefChange[]
): Promise<RefChange[]> {
  // A bare repository counts itself as a checkout of its HEAD, but has no files to protect.
  const barePath = await realpath(dirname(objectsPath));
  const listed = await gitExecutor.run(['for-each-ref', '--format=%(objectname) %(refname) %(worktreepath)'],
    { cwd: repoPath, kind: 'fetch', env, cancellable: true, timeoutMs: REF_UPDATE_TIMEOUT_MS });
  const current = new Map(listed.stdout.split('\n').map((line) => {
    const [, sha = '', ref = '', worktreePath = ''] = /^(\S+) ([^ ]+) (.*)$/.exec(line) ?? [];
    return [ref, { sha, checkedOut: worktreePath !== '' && resolve(worktreePath) !== barePath }];
  }));
  return changes.filter(({ ref, oldSha }) => {
    const { sha, checkedOut } = current.get(ref) ?? { sha: '', checkedOut: false };
    return !checkedOut && sha === (isZero(oldSha) ? '' : oldSha);
  });
}

async function applyRefChanges(
  repoPath: string,
  remote: string,
  env: NodeJS.ProcessEnv,
  changes: RefChange[]
): Promise<void> {
  const update = (batch: RefChange[]) => gitExecutor.run(['update-ref', '-m', `fetch ${remote}`, '--stdin', '-z'], {
    cwd: repoPath,
    kind: 'fetch',
    // Untranslated, for `isRefConflict`.
    env: { ...env, LC_ALL: 'C' },
    input: batch.map(refCommand).join(''),
    timeoutMs: REF_UPDATE_TIMEOUT_MS
  });

  // Deleted refs go first, because `origin/a` has to be gone before `origin/a/b` can exist.
  for (const batch of [changes.filter(isDeletion), changes.filter((change) => !isDeletion(change))]) {
    if (batch.length === 0) continue;
    try {
      await update(batch);
    } catch (error) {
      // The batch is all or nothing. One impossible ref, such as two names that differ
      // only in case on macOS, must not hold back the others. Any other failure stands,
      // above all a `reference-transaction` hook that refused the update.
      if (batch.length === 1 || !isRefConflict(error)) throw error;
      let firstConflict: unknown;
      for (const change of batch) {
        await update([change]).catch((reason: unknown) => {
          if (!isRefConflict(reason)) throw reason;
          firstConflict ??= reason;
        });
      }
      if (firstConflict) throw firstConflict;
    }
  }
}

function isRefConflict(error: unknown): boolean {
  return error instanceof GitCommandError && error.stderr.includes('cannot lock ref')
    // A refusing hook may print a conflict of its own. Ref names cannot contain spaces.
    && !/ aborted by .*hook$/m.test(error.stderr);
}

// Each command names the value it replaces, so Git refuses it if the ref moved.
function refCommand(change: RefChange): string {
  return isDeletion(change)
    ? `option no-deref\0delete ${change.ref}\0${change.oldSha}\0`
    : `update ${change.ref}\0${change.newSha}\0${change.oldSha}\0`;
}

function isDeletion(change: RefChange): boolean {
  return isZero(change.newSha);
}

function isZero(sha: string): boolean {
  return /^0+$/.test(sha);
}

function downloadOptions(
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
    idleTimeoutMs: STALL_TIMEOUT_MS,
    // Git outlives a killed Git Gud for a moment, and the sweep must wait for it.
    // Written synchronously, so there is no gap in which that could go unrecorded.
    onSpawn: (pid) => {
      try {
        writeFileSync(join(privatePath, WRITER_FILE), String(pid));
      } catch {
        // Without a record the sweep leaves the directory to `git gc`.
      }
    }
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
  // Both keys set the same switch and the last one wins.
  const skippedNames = new Map<string, boolean>();
  for (const entry of skipped.stdout.split('\0')) {
    const [, name, value] = /^remote\.(.*)\.[^.]+\n(true|false)$/s.exec(entry) ?? [];
    if (name) skippedNames.set(name, value === 'true');
  }
  return remotes
    .filter((remote) => remote.fetchUrl && !skippedNames.get(remote.name))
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
 * our own name are considered, and only once the Git that wrote into them has exited:
 * a `tmp_pack_*` may belong to any running Git process.
 */
async function removeAbandonedDirectories(objectsPath: string): Promise<void> {
  for (const name of await readdir(objectsPath)) {
    if (!name.startsWith(PRIVATE_PREFIX) || privateDirectoriesInUse.has(name)) continue;
    const path = join(objectsPath, name);
    const writer = Number(await readFile(join(path, WRITER_FILE), 'utf8').catch(() => ''));
    // On macOS and Linux Git leads its own process group, which includes its helpers.
    if (!writer || isProcessAlive(process.platform === 'win32' ? writer : -writer)) continue;
    const owner = Number.parseInt(name.slice(PRIVATE_PREFIX.length), 10);
    // Windows has no process group to ask about, so a helper may still be writing there.
    const abandoned = process.platform !== 'win32' && (owner === process.pid || !isProcessAlive(owner));
    if (abandoned || await isOlderThan(path, ABANDONED_AFTER_MS)) {
      await removeDirectory(path);
    }
  }
}

/** A negative ID asks about a whole process group. */
function isProcessAlive(pid: number): boolean {
  if (!pid) return false;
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
