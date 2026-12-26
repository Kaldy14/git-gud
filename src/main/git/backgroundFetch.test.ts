import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchRepositoryInBackground } from './backgroundFetch';
import { gitExecutor } from './exec';

describe('background fetch', () => {
  let root: string;
  let remote: string;
  let clone: string;
  let objects: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "git-gud-fetch-it's: "));
    remote = join(root, 'remote');
    clone = join(root, 'clone');
    objects = join(clone, '.git', 'objects');
    git(root, 'init', '-b', 'main', remote);
    git(remote, 'commit', '--allow-empty', '-m', 'Base');
    git(root, 'clone', remote, clone);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const tab = (path = clone) => ({ path, assignedProfileId: undefined });
  const remoteHead = () => git(remote, 'rev-parse', 'main');
  const fetchedHead = () => git(clone, 'rev-parse', 'origin/main');

  /** Enough objects that Git stores them as one pack instead of loose files. */
  async function commitPackSizedChange(): Promise<void> {
    await Promise.all(Array.from({ length: 150 }, (_, index) =>
      writeFile(join(remote, `file-${index}`), randomBytes(4_000))));
    git(remote, 'add', '.');
    git(remote, 'commit', '-m', 'Large change');
  }

  async function temporaryFiles(): Promise<string[]> {
    return (await readdir(objects, { recursive: true })).filter((path) => path.includes('tmp_')).sort();
  }

  describe.runIf(process.platform !== 'win32')('on a transfer that stops halfway', () => {
    let releasePath: string;

    beforeEach(async () => {
      await commitPackSizedChange();
      releasePath = join(root, 'release');
      const uploadPack = join(root, 'halting-upload-pack');
      await writeFile(uploadPack, `#!/bin/sh
git-upload-pack "$@" | RELEASE="${releasePath}" perl -e '$| = 1; my $sent = 0;
while ((my $read = sysread(STDIN, my $chunk, 8192)) > 0) {
  syswrite(STDOUT, $chunk); $sent += $read;
  if ($sent > 200000) { select(undef, undef, undef, 0.02) until -e $ENV{RELEASE}; }
}'
`, { mode: 0o755 });
      git(clone, 'config', 'remote.origin.uploadpack', `"${uploadPack}"`);
    });

    async function waitForPartialPack(): Promise<void> {
      await vi.waitFor(async () => {
        const pack = (await temporaryFiles()).find((path) => /tmp_objdir-.*tmp_pack_/.test(path));
        expect(pack && (await stat(join(objects, pack))).size).toBeGreaterThan(50_000);
      }, { timeout: 10_000, interval: 20 });
    }

    it('leaves nothing behind when cancelled, spares packs of other processes, and catches up later', async () => {
      const foreignPack = join('pack', 'tmp_pack_other');
      await writeFile(join(objects, foreignPack), 'still being written by a terminal');
      const updateRefs = vi.fn((task: () => Promise<void>) => task());

      const cancelled = gitExecutor.withProgressContext('halted-fetch', () =>
        fetchRepositoryInBackground(tab(), updateRefs));
      const outcome = expect(cancelled).rejects.toThrow();
      await waitForPartialPack();
      const cancelledAt = Date.now();
      expect(gitExecutor.cancelOperation('halted-fetch')).toBe(true);
      await outcome;

      expect(Date.now() - cancelledAt).toBeLessThan(2_000);
      expect(await temporaryFiles()).toEqual([foreignPack]);
      // The caller locks the repository in here, so a download must not get this far.
      expect(updateRefs).not.toHaveBeenCalled();

      await writeFile(releasePath, '');
      await fetchRepositoryInBackground(tab(), updateRefs);
      expect(fetchedHead()).toBe(remoteHead());
      expect(updateRefs).toHaveBeenCalledOnce();
      expect(await temporaryFiles()).toEqual([foreignPack]);
      git(clone, 'fsck', '--connectivity-only');
    }, 30_000);

    it('uses the shared object directory from a linked worktree and keeps concurrent fetches apart', async () => {
      const worktree = join(root, 'linked');
      git(clone, 'worktree', 'add', worktree);
      const first = fetchRepositoryInBackground(tab(worktree));
      await waitForPartialPack();
      // Starts with a cleanup, which must not take the first fetch's files.
      const second = fetchRepositoryInBackground(tab());
      await vi.waitFor(async () => {
        expect((await readdir(objects)).filter((name) => name.startsWith('tmp_objdir-'))).toHaveLength(2);
      }, { timeout: 10_000, interval: 20 });
      await writeFile(releasePath, '');
      await Promise.all([first, second]);
      expect(fetchedHead()).toBe(remoteHead());
      expect(await temporaryFiles()).toEqual([]);
    }, 30_000);
  });

  it('removes what a killed Git Gud left, but not the directory of a running one', async () => {
    const exited = execFileSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).trim();
    const abandoned = join(objects, `tmp_objdir-git-gud-${exited}-abcdef`);
    const running = `tmp_objdir-git-gud-${process.ppid}-abcdef`;
    const otherApplication = `tmp_objdir-other-${exited}-abcdef`;
    await mkdir(join(abandoned, 'pack'), { recursive: true });
    await writeFile(join(abandoned, 'pack', 'tmp_pack_abcdef'), 'partial');
    await mkdir(join(objects, running));
    await mkdir(join(objects, otherApplication));
    await fetchRepositoryInBackground(tab());
    expect(await temporaryFiles()).toEqual([running, otherApplication]);
  });

  it.each(['remotes/origin', 'sync/origin'])('updates refs/%s only when the remote changed and preserves FETCH_HEAD', async (namespace) => {
    git(clone, 'config', 'remote.origin.fetch', `+refs/heads/*:refs/${namespace}/*`);
    git(remote, 'commit', '--allow-empty', '-m', 'Small change');
    git(remote, 'tag', 'v1');
    await writeFile(join(clone, '.git', 'FETCH_HEAD'), 'manual fetch marker\n');
    const updateRefs = vi.fn((task: () => Promise<void>) => task());
    await fetchRepositoryInBackground(tab(), updateRefs);
    expect(git(clone, 'rev-parse', `refs/${namespace}/main`)).toBe(remoteHead());
    expect(git(clone, 'rev-parse', 'v1')).toBe(remoteHead());
    await fetchRepositoryInBackground(tab(), updateRefs);
    expect(updateRefs).toHaveBeenCalledOnce();
    expect(await readFile(join(clone, '.git', 'FETCH_HEAD'), 'utf8')).toBe('manual fetch marker\n');
  });

  it('downloads again when the remote moves before the refs are updated', async () => {
    await commitPackSizedChange();
    let updates = 0;
    await fetchRepositoryInBackground(tab(), async (task) => {
      updates += 1;
      if (updates === 1) await commitPackSizedChange();
      await task();
    });
    expect(updates).toBe(2);
    expect(fetchedHead()).toBe(remoteHead());
    expect(await temporaryFiles()).toEqual([]);
  });

  it('keeps the working remotes current when another one is gone, and fails when all are', async () => {
    git(clone, 'remote', 'add', 'deleted', join(root, 'missing'));
    git(clone, 'remote', 'add', 'skipped', remote);
    git(clone, 'config', 'remote.skipped.skipFetchAll', 'true');
    git(remote, 'commit', '--allow-empty', '-m', 'Small change');
    await fetchRepositoryInBackground(tab());
    expect(fetchedHead()).toBe(remoteHead());
    expect(git(clone, 'for-each-ref', 'refs/remotes/skipped')).toBe('');
    git(clone, 'remote', 'remove', 'origin');
    await expect(fetchRepositoryInBackground(tab())).rejects.toThrow('missing');
  });

  it('reports a tag that Git refuses to move, without progress noise', async () => {
    git(clone, 'tag', 'moved');
    git(clone, 'config', 'remote.origin.tagOpt', '--tags');
    git(remote, 'commit', '--allow-empty', '-m', 'Small change');
    git(remote, 'tag', 'moved');
    await commitPackSizedChange();
    const error = await fetchRepositoryInBackground(tab()).catch((reason: unknown) => reason);
    expect(String(error)).toContain('would clobber existing tag');
    expect(String(error)).not.toContain('Counting objects');
    expect(await temporaryFiles()).toEqual([]);
  });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}
