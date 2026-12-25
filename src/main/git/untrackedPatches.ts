import { createHash } from 'node:crypto';
import { lstat, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { gitExecutor } from './exec';

export type UntrackedPatch =
  | { kind: 'text'; patch: string; contents: string }
  | { kind: 'binary' }
  | { kind: 'too-large' };

type UntrackedPatchLimits = {
  /** Largest file that is read for a preview. */
  maxFileBytes: number;
  /** Files past this running total are reported as too large, because the plan would drop them anyway. */
  maxTotalBytes: number;
};

type UntrackedFile = { path: string; size: number; isExecutable: boolean };

const READ_CONCURRENCY = 12;
// Git treats a file as binary when its first 8000 bytes contain a NUL.
const BINARY_SNIFF_BYTES = 8000;
// Git quotes these in patch headers, so it writes those patches itself.
// eslint-disable-next-line no-control-regex
const QUOTED_PATH_PATTERN = /[\x00-\x1f"\\\x7f-\uffff]/;
// Any of these can change what Git shows for the file.
const CONTENT_ATTRIBUTES = ['diff', 'filter', 'ident', 'working-tree-encoding'];
// These only convert line endings, so they matter once the file has a carriage return.
const LINE_ENDING_ATTRIBUTES = ['text', 'eol', 'crlf'];

/**
 * Builds the patches of untracked files in memory, because asking Git costs two processes per file.
 * Files whose patch could differ from their plain contents are left out; the caller asks Git for those.
 */
export async function loadUntrackedPatches(
  repoPath: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv | undefined,
  limits: UntrackedPatchLimits
): Promise<Map<string, UntrackedPatch>> {
  const patches = new Map<string, UntrackedPatch>();
  const plainPaths = paths.filter((path) => !QUOTED_PATH_PATTERN.test(path));

  if (plainPaths.length === 0) return patches;

  const [attributes, files] = await Promise.all([
    loadConvertingAttributes(repoPath, plainPaths, env),
    mapConcurrently(plainPaths, (path) => inspectUntrackedFile(repoPath, path))
  ]);

  if (!attributes) return patches;

  let totalBytes = 0;
  const readable: Array<UntrackedFile & { exceedsLimit: boolean }> = [];

  for (const file of files) {
    if (!file || attributes.content.has(file.path)) continue;
    const exceedsLimit = file.size > limits.maxFileBytes || totalBytes + file.size > limits.maxTotalBytes;
    if (!exceedsLimit) totalBytes += file.size;
    readable.push({ ...file, exceedsLimit });
  }

  let convertsLineEndings: Promise<boolean> | undefined;

  await mapConcurrently(readable, async (file) => {
    try {
      const filePath = join(repoPath, file.path);

      if (file.exceedsLimit) {
        patches.set(file.path, { kind: await startsWithBinary(filePath) ? 'binary' : 'too-large' });
        return;
      }

      const bytes = await readFile(filePath);

      if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
        patches.set(file.path, { kind: 'binary' });
        return;
      }

      if (bytes.includes(0x0d)) {
        convertsLineEndings ??= hasAutoCrlf(repoPath, env);
        if (attributes.lineEndings.has(file.path) || await convertsLineEndings) return;
      }

      const contents = bytes.toString('utf8');
      const patch = createUntrackedPatch(file, bytes, contents);
      patches.set(file.path, Buffer.byteLength(patch) > limits.maxFileBytes
        ? { kind: 'too-large' }
        : { kind: 'text', patch, contents });
    } catch {
      // The file changed or disappeared while it was read. Git reports that state better.
    }
  });

  return patches;
}

function createUntrackedPatch(file: UntrackedFile, bytes: Buffer, contents: string): string {
  const objectId = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex').slice(0, 7);
  const header = `diff --git a/${file.path} b/${file.path}\n` +
    `new file mode ${file.isExecutable ? '100755' : '100644'}\nindex 0000000..${objectId}\n`;

  if (contents.length === 0) return header;

  const endsWithNewline = contents.endsWith('\n');
  const body = endsWithNewline ? contents.slice(0, -1) : contents;
  const lines = body.split('\n');
  const range = lines.length === 1 ? '+1' : `+1,${lines.length}`;
  // Git ends the header path with a tab when it contains a space.
  const pathEnd = file.path.includes(' ') ? '\t' : '';

  return `${header}--- /dev/null\n+++ b/${file.path}${pathEnd}\n@@ -0,0 ${range} @@\n+${lines.join('\n+')}\n` +
    (endsWithNewline ? '' : '\\ No newline at end of file\n');
}

async function inspectUntrackedFile(repoPath: string, path: string): Promise<UntrackedFile | undefined> {
  try {
    const stats = await lstat(join(repoPath, path));
    // Symlinks and nested repositories have their own patch format.
    return stats.isFile()
      ? { path, size: stats.size, isExecutable: process.platform !== 'win32' && (stats.mode & 0o100) !== 0 }
      : undefined;
  } catch {
    return undefined;
  }
}

async function startsWithBinary(filePath: string): Promise<boolean> {
  const file = await open(filePath);

  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(BINARY_SNIFF_BYTES), 0, BINARY_SNIFF_BYTES, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await file.close();
  }
}

async function loadConvertingAttributes(
  repoPath: string,
  paths: readonly string[],
  env: NodeJS.ProcessEnv | undefined
): Promise<{ content: Set<string>; lineEndings: Set<string> } | undefined> {
  try {
    const { stdout } = await gitExecutor.run(
      ['check-attr', '-z', '--stdin', ...CONTENT_ATTRIBUTES, ...LINE_ENDING_ATTRIBUTES],
      { cwd: repoPath, env, input: `${paths.join('\0')}\0` }
    );
    const content = new Set<string>();
    const lineEndings = new Set<string>();
    const tokens = stdout.split('\0');

    for (let index = 0; index + 2 < tokens.length; index += 3) {
      if (tokens[index + 2] === 'unspecified') continue;
      (CONTENT_ATTRIBUTES.includes(tokens[index + 1]!) ? content : lineEndings).add(tokens[index]!);
    }

    return { content, lineEndings };
  } catch {
    return undefined;
  }
}

async function hasAutoCrlf(repoPath: string, env: NodeJS.ProcessEnv | undefined): Promise<boolean> {
  const { stdout } = await gitExecutor.run(
    ['config', '--get', 'core.autocrlf'],
    { cwd: repoPath, env, allowedExitCodes: [0, 1] }
  );
  return !['', 'false', 'no', 'off', '0'].includes(stdout.trim().toLowerCase());
}

async function mapConcurrently<Value, Result>(
  values: readonly Value[],
  mapper: (value: Value) => Promise<Result>
): Promise<Result[]> {
  const results = new Array<Result>(values.length);
  let nextIndex = 0;

  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, values.length) }, async () => {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(values[index]!);
    }
  }));

  return results;
}
