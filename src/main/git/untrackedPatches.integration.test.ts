import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { gitExecutor } from './exec';
import { loadReviewPlan } from './repositoryDetails';
import { loadUntrackedPatches } from './untrackedPatches';

const limits = { maxFileBytes: 8 * 1024 * 1024, maxTotalBytes: 24 * 1024 * 1024 };

describe('untracked patches', () => {
  let repoPath: string;

  beforeEach(async () => {
    repoPath = await mkdtemp(join(tmpdir(), 'git-gud-untracked-'));
    await gitExecutor.run(['init', '-b', 'main'], { cwd: repoPath, kind: 'mutation' });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(repoPath, { recursive: true, force: true });
  });

  async function write(path: string, contents: string | Buffer): Promise<string> {
    await mkdir(dirname(join(repoPath, path)), { recursive: true });
    await writeFile(join(repoPath, path), contents);
    return path;
  }

  async function gitPatch(path: string): Promise<string> {
    const args = ['-c', 'diff.mnemonicPrefix=false', '-c', 'diff.noprefix=false', '--literal-pathspecs',
      'diff', '--no-index', '--binary', '--patch', '--abbrev=7', '--', '/dev/null', path];
    return (await gitExecutor.run(args, { cwd: repoPath, allowedExitCodes: [1] })).stdout;
  }

  it('matches Git byte for byte', async () => {
    const paths = await Promise.all([
      write('plain.txt', 'one\ntwo\n'),
      write('no-newline.txt', 'one\ntwo'),
      write('one-line.txt', 'one\n'),
      write('one-line-no-newline.txt', 'one'),
      write('empty.txt', ''),
      write('blank.txt', '\n'),
      write('nested/dir/with space.txt', 'x\n\ny\n\n'),
      write('carriage-return.txt', 'one\r\ntwo\r\n'),
      write('unicode-contents.md', 'žluťoučký kůň 🐎\n'),
      write('bom.txt', '\ufeffone\n'),
      write('script.sh', '#!/bin/sh\n')
    ]);
    await chmod(join(repoPath, 'script.sh'), 0o755);
    const patches = await loadUntrackedPatches(repoPath, paths, undefined, limits);

    for (const path of paths) {
      expect(patches.get(path), path).toMatchObject({ kind: 'text', patch: await gitPatch(path) });
    }
  });

  it('recognizes binary files and files over the limits without reading them whole', async () => {
    const paths = [
      await write('image.bin', Buffer.from([1, 2, 0, 3])),
      await write('first.txt', 'a'.repeat(60)),
      await write('large.txt', 'a'.repeat(3000)),
      await write('large.bin', Buffer.alloc(3000)),
      await write('over-total.txt', 'b'.repeat(60)),
      await write('still-fits.txt', 'c'.repeat(20))
    ];
    const patches = await loadUntrackedPatches(repoPath, paths, undefined, { maxFileBytes: 2000, maxTotalBytes: 100 });

    expect(paths.map((path) => patches.get(path)?.kind)).toEqual(
      ['binary', 'text', 'too-large', 'binary', 'too-large', 'text']
    );
  });

  it('leaves files that Git would convert, quote or show differently to Git', async () => {
    await write('.gitattributes', '*.lock -diff\n*.big filter=lfs\n*.win text eol=crlf\n');
    const paths = [
      await write('pnpm.lock', 'lock\n'),
      await write('movie.big', 'pointer\n'),
      await write('converted.win', 'one\r\n'),
      await write('unconverted.win', 'one\n'),
      await write('přehled.txt', 'one\n'),
      await write('quo"te.txt', 'one\n'),
      'missing.txt',
      'link.txt'
    ];
    await symlink('converted.win', join(repoPath, 'link.txt'));
    const patches = await loadUntrackedPatches(repoPath, paths, undefined, limits);

    expect([...patches.keys()]).toEqual(['unconverted.win']);
  });

  it('leaves carriage returns to Git when the repository converts line endings', async () => {
    await gitExecutor.run(['config', 'core.autocrlf', 'input'], { cwd: repoPath, kind: 'mutation' });
    const paths = [await write('dos.txt', 'one\r\n'), await write('unix.txt', 'one\n')];

    expect([...(await loadUntrackedPatches(repoPath, paths, undefined, limits)).keys()]).toEqual(['unix.txt']);
  });

  it('reviews many untracked files without a process per file', async () => {
    await Promise.all(Array.from({ length: 300 }, (_, index) => write(`generated/${index}.ts`, `export const a${index} = 1;\n`)));
    await write('přehled.txt', 'fallback\n');
    const run = vi.spyOn(gitExecutor, 'run');
    const plan = await loadReviewPlan({ path: repoPath }, { kind: 'wip', scope: 'all' });

    expect(plan.fileContexts).toHaveLength(301);
    expect(plan.fileContexts.find((context) => context.path === 'přehled.txt')?.newContents).toBe('fallback\n');
    expect(plan.fileContexts.find((context) => context.path === 'generated/7.ts')).toMatchObject({
      oldContents: '', newContents: 'export const a7 = 1;\n'
    });
    expect(run.mock.calls.length).toBeLessThan(8);
  });
});
