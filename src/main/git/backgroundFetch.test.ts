import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchRepositoryInBackground } from './backgroundFetch';
import { gitExecutor } from './exec';

describe('background fetch', () => {
  let root: string;
  let remote: string;
  let clone: string;
  let objects: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), `git-gud-fetch-it's${delimiter} `));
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
      const updateRefs = (task: () => Promise<void>) => gitExecutor.transaction(join(clone, '.git'), task);
      const first = fetchRepositoryInBackground(tab(worktree), updateRefs);
      await waitForPartialPack();
      // Starts with a cleanup, which must not take the first fetch's files.
      const second = fetchRepositoryInBackground(tab(), updateRefs);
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
    await writeFile(join(abandoned, 'writer-pid'), exited);
    if (process.platform === 'win32') await utimes(abandoned, 0, 0);
    await mkdir(join(objects, running));
    await writeFile(join(objects, running, 'writer-pid'), exited);
    await mkdir(join(objects, otherApplication));
    await fetchRepositoryInBackground(tab());
    expect((await readdir(objects)).filter((name) => name.startsWith('tmp_')).sort())
      .toEqual([running, otherApplication].sort());
  });

  it.runIf(process.platform !== 'win32')('waits for a Git process that outlived a killed Git Gud', async () => {
    const exited = execFileSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).trim();
    const orphaned = join(objects, `tmp_objdir-git-gud-${exited}-abcdef`);
    const writer = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    const stopped = new Promise((done) => writer.once('exit', done));
    try {
      await mkdir(orphaned);
      await writeFile(join(orphaned, 'writer-pid'), String(writer.pid));
      await utimes(orphaned, 0, 0);
      await fetchRepositoryInBackground(tab());
      expect(await readdir(orphaned)).toEqual(['writer-pid']);
    } finally {
      writer.kill();
    }
    await stopped;
    await fetchRepositoryInBackground(tab());
    expect(await temporaryFiles()).toEqual([]);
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

  it('moves refs only to what it downloaded when the remote moves on meanwhile', async () => {
    // Served as plain files, where Git downloads single objects rather than a pack.
    const server = createServer((request, response) => {
      readFile(join(remote, '.git', decodeURIComponent(request.url!.split('?')[0])))
        .then((content) => response.end(content), () => response.writeHead(404).end());
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      git(clone, 'remote', 'set-url', 'origin', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const publish = (message: string) => {
        git(remote, 'commit', '--allow-empty', '-m', message);
        git(remote, 'update-server-info');
        return remoteHead();
      };
      const downloaded = publish('Downloaded');
      const updateRefs = vi.fn(async (task: () => Promise<void>) => {
        publish('Pushed between the two steps');
        await task();
      });
      await fetchRepositoryInBackground(tab(), updateRefs);
      expect(updateRefs).toHaveBeenCalledOnce();
      expect(fetchedHead()).toBe(downloaded);
      git(clone, 'fsck', '--full');
    } finally {
      server.close();
    }
  });

  it('prunes, replaces a branch by a folder of the same name, and keeps what another fetch changed', async () => {
    git(remote, 'branch', 'topic');
    git(remote, 'branch', 'taken');
    git(clone, 'fetch');
    git(remote, 'branch', '-D', 'topic');
    git(remote, 'branch', 'topic/part');
    git(remote, 'commit', '--allow-empty', '-m', 'Change');
    git(remote, 'branch', '-f', 'taken', 'main');
    await fetchRepositoryInBackground(tab(), async (task) => {
      git(clone, 'update-ref', '-d', 'refs/remotes/origin/taken');
      await task();
    });
    expect(git(clone, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin').split('\n'))
      .toEqual(['HEAD', 'main', 'topic/part']);
    expect(fetchedHead()).toBe(remoteHead());
  });

  it('leaves a branch alone that was checked out meanwhile, but updates the HEAD branch of a bare repository', async () => {
    const bare = join(root, 'bare');
    const worktree = join(root, 'bare worktree');
    git(remote, 'branch', 'topic');
    git(root, 'clone', '--bare', remote, bare);
    git(bare, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/heads/*');
    git(bare, 'worktree', 'add', '--detach', worktree);
    const before = remoteHead();
    git(remote, 'commit', '--allow-empty', '-m', 'Change');
    git(remote, 'branch', '-f', 'topic', 'main');
    await fetchRepositoryInBackground(tab(worktree), async (task) => {
      git(worktree, 'checkout', 'topic');
      await task();
    });
    expect(git(bare, 'rev-parse', 'topic')).toBe(before);
    expect(git(bare, 'rev-parse', 'main')).toBe(remoteHead());
  });

  it('does not let one impossible ref hold back the others', async () => {
    // Named like the hooks whose refusal must stand.
    git(remote, 'branch', 'blocked-hook');
    git(remote, 'commit', '--allow-empty', '-m', 'Change');
    await fetchRepositoryInBackground(tab(), async (task) => {
      git(clone, 'update-ref', 'refs/remotes/origin/blocked-hook/child', 'HEAD');
      await task();
    }).then(() => expect.unreachable(), (error: unknown) => expect(String(error)).toContain('blocked'));
    expect(fetchedHead()).toBe(remoteHead());
  });

  it('keeps nothing it downloaded when cancelled while waiting to update the refs', async () => {
    await commitPackSizedChange();
    const before = git(clone, 'count-objects', '-v');
    await expect(gitExecutor.withProgressContext('cancelled-wait', () =>
      fetchRepositoryInBackground(tab(), async (task) => {
        gitExecutor.cancelOperation('cancelled-wait');
        await task();
      }))).rejects.toThrow('cancelled');
    expect(git(clone, 'count-objects', '-v')).toBe(before);
    expect(await temporaryFiles()).toEqual([]);
  });

  it.runIf(process.platform !== 'win32').each([
    { outcome: 'succeeds', hookExitCode: 0 }, { outcome: 'is refused', hookExitCode: 1 }
  ])('finishes a ref update that $outcome before a cancellation stops the round', async ({ hookExitCode }) => {
    git(clone, 'remote', 'add', 'second', remote);
    await commitPackSizedChange();
    const before = fetchedHead();
    await writeFile(join(clone, '.git', 'hooks', 'reference-transaction'),
      `#!/bin/sh\n[ "$1" != prepared ] || ! grep -q origin/main || exit ${hookExitCode}\n`, { mode: 0o755 });
    const update = vi.fn(async (task: () => Promise<void>) => {
      // The first command only reads refs; right after it the objects start to move.
      const stopListening = gitExecutor.onProgress((event) => {
        if (event.type !== 'close') return;
        stopListening();
        setImmediate(() => gitExecutor.cancelOperation('cancelled-move'));
      });
      await task();
    });
    await expect(gitExecutor.withProgressContext('cancelled-move', () =>
      fetchRepositoryInBackground(tab(), update))).rejects.toThrow('cancelled');
    expect(update).toHaveBeenCalledOnce();
    expect(fetchedHead()).toBe(hookExitCode === 0 ? remoteHead() : before);
    expect(git(clone, 'for-each-ref', 'refs/remotes/second')).toBe('');
    expect(await temporaryFiles()).toEqual([]);
  });

  it.runIf(process.platform !== 'win32')('respects a hook that refuses the update', async () => {
    git(remote, 'branch', 'side');
    git(clone, 'fetch');
    const before = git(clone, 'for-each-ref');
    await writeFile(join(clone, '.git', 'hooks', 'reference-transaction'),
      '#!/bin/sh\n[ "$1" != prepared ] || ! grep -q origin/side\n', { mode: 0o755 });
    git(remote, 'commit', '--allow-empty', '-m', 'Change');
    git(remote, 'branch', '-f', 'side', 'main');
    await expect(fetchRepositoryInBackground(tab())).rejects.toThrow('hook');
    expect(git(clone, 'for-each-ref')).toBe(before);
  });

  it('fetches a branch whose name contains a Unicode line separator', async () => {
    git(remote, 'branch', 'line\u2028separator');
    await fetchRepositoryInBackground(tab());
    expect(git(clone, 'rev-parse', 'origin/line\u2028separator')).toBe(remoteHead());
  });

  it('leaves the remote HEAD alone, since Git would move it outside the lock', async () => {
    git(clone, 'config', 'remote.origin.followRemoteHEAD', 'always');
    git(remote, 'checkout', '-b', 'other');
    await fetchRepositoryInBackground(tab());
    expect(git(clone, 'symbolic-ref', 'refs/remotes/origin/HEAD')).toBe('refs/remotes/origin/main');
  });

  it('reports a cancellation even when an earlier remote was fetched', async () => {
    git(clone, 'remote', 'add', 'second', remote);
    git(remote, 'commit', '--allow-empty', '-m', 'Change');
    let round: Promise<void> | undefined;
    await expect(gitExecutor.withProgressContext('cancelled-round', () => {
      round = fetchRepositoryInBackground(tab(), async (task) => {
        await task();
        gitExecutor.cancelOperation('cancelled-round');
      });
      return round;
    })).rejects.toThrow('cancelled');
    await expect(round).rejects.toThrow('cancelled');
  });

  it('keeps the working remotes current when another one is gone, and fails when all are', async () => {
    git(clone, 'remote', 'add', 'deleted', join(root, 'missing'));
    git(clone, 'remote', 'add', 'skipped', remote);
    git(clone, 'config', 'remote.skipped.skipFetchAll', 'true');
    git(clone, 'remote', 'add', 'enabled', remote);
    git(clone, 'config', 'remote.enabled.skipFetchAll', 'true');
    git(clone, 'config', '--add', 'remote.enabled.skipFetchAll', 'false');
    git(remote, 'commit', '--allow-empty', '-m', 'Small change');
    await fetchRepositoryInBackground(tab());
    expect(fetchedHead()).toBe(remoteHead());
    expect(git(clone, 'for-each-ref', 'refs/remotes/skipped')).toBe('');
    expect(git(clone, 'rev-parse', 'enabled/main')).toBe(remoteHead());
    git(clone, 'remote', 'remove', 'origin');
    git(clone, 'remote', 'remove', 'enabled');
    await expect(fetchRepositoryInBackground(tab())).rejects.toThrow('missing');
  });

  it('reports a tag that Git refuses to move and still updates the branches', async () => {
    git(clone, 'tag', 'moved');
    git(clone, 'config', 'remote.origin.tagOpt', '--tags');
    git(remote, 'commit', '--allow-empty', '-m', 'Small change');
    git(remote, 'tag', 'moved');
    await commitPackSizedChange();
    const error = await fetchRepositoryInBackground(tab()).catch((reason: unknown) => reason);
    expect(String(error)).toContain('refused to update refs/tags/moved');
    expect(fetchedHead()).toBe(remoteHead());
    expect(await temporaryFiles()).toEqual([]);
  });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}
