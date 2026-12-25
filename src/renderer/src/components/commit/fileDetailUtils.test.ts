import { describe, expect, it } from 'vitest';
import { preloadPatchDiff } from '@pierre/diffs/ssr';

import {
  buildChangedFileTree,
  createDiffOptionsBase,
  createDiffRequest,
  expandFileTreePathAncestors,
  fileChangeIconKind,
  fileTreeAncestorPaths,
  flattenChangedFileTree,
  conflictedFolderPaths,
  findAdjacentFilePath,
  folderStagingActions,
  groupWipFiles,
  reflowCommitBody,
  toggleFileTreePath
} from './fileDetailUtils';
import type { CommitGraphRow, GitFileChangeDetail } from '@shared/types';

describe('findAdjacentFilePath', () => {
  const files = [
    file('apps/admin/src/a.ts'),
    file('apps/admin/src/b.ts'),
    file('apps/admin/src/c.ts')
  ];

  it('finds the next file', () => {
    expect(findAdjacentFilePath(files, 'apps/admin/src/a.ts', 1)).toBe('apps/admin/src/b.ts');
  });

  it('finds the previous file', () => {
    expect(findAdjacentFilePath(files, 'apps/admin/src/c.ts', -1)).toBe('apps/admin/src/b.ts');
  });

  it('returns undefined at list edges', () => {
    expect(findAdjacentFilePath(files, 'apps/admin/src/a.ts', -1)).toBeUndefined();
    expect(findAdjacentFilePath(files, 'apps/admin/src/c.ts', 1)).toBeUndefined();
  });

  it('falls back to the nearest edge when the selection is missing', () => {
    expect(findAdjacentFilePath(files, undefined, 1)).toBe('apps/admin/src/a.ts');
    expect(findAdjacentFilePath(files, 'apps/admin/src/missing.ts', -1)).toBe('apps/admin/src/c.ts');
  });
});

describe('createDiffRequest', () => {
  it('requests the combined diff for a multi-commit selection', () => {
    const selectedFile = { ...file('src/app.ts'), originalPath: 'src/old-app.ts' };

    expect(createDiffRequest(commitRow('newest'), selectedFile, 'unstaged', ['newest', 'older'])).toEqual({
      kind: 'selection',
      shas: ['newest', 'older'],
      path: 'src/app.ts',
      originalPath: 'src/old-app.ts'
    });
  });
});

describe('fileChangeIconKind', () => {
  it.each([
    ['modified', 'modified'],
    ['conflicted', 'modified'],
    ['added', 'added'],
    ['untracked', 'added'],
    ['deleted', 'deleted'],
    ['renamed', 'renamed'],
    ['copied', 'renamed']
  ] as const)('maps %s files to the %s header icon', (status, iconKind) => {
    expect(fileChangeIconKind(status)).toBe(iconKind);
  });
});

describe('buildChangedFileTree', () => {
  it('keeps every directory segment and groups directories before files', () => {
    const tree = buildChangedFileTree([
      file('README.md'),
      file('apps/storefront/src/index.ts'),
      file('apps/brand-store/src/components/checkout/checkout-wizard.tsx')
    ]);

    expect(tree.map((node) => [node.kind, node.path])).toEqual([
      ['directory', 'apps'],
      ['file', 'README.md']
    ]);

    const apps = tree[0];
    expect(apps?.kind).toBe('directory');

    if (apps?.kind !== 'directory') {
      throw new Error('Expected apps directory.');
    }

    expect(apps.children.map((node) => node.path)).toEqual([
      'apps/brand-store',
      'apps/storefront'
    ]);

    const brandStore = apps.children[0];
    expect(brandStore?.kind === 'directory' ? brandStore.children[0]?.path : undefined).toBe('apps/brand-store/src');
  });

  it('aggregates change counts for collapsed directory summaries', () => {
    const tree = buildChangedFileTree([
      file('apps/storefront/src/modified.ts'),
      { ...file('apps/storefront/src/added.ts'), status: 'added' },
      { ...file('apps/storefront/src/deleted.ts'), status: 'deleted' }
    ]);

    expect(tree[0]).toMatchObject({
      kind: 'directory',
      path: 'apps',
      counts: {
        modified: 1,
        added: 1,
        deleted: 1,
        renamed: 0,
        conflicted: 0
      }
    });
  });
});

describe('folderStagingActions', () => {
  function folder(files: GitFileChangeDetail[]) {
    const [node] = buildChangedFileTree(files);
    if (node?.kind !== 'directory') {
      throw new Error('Expected a directory node.');
    }
    return node;
  }

  it('prefers staging when any nested descendant has unstaged changes', () => {
    expect(folderStagingActions(folder([
      { ...file('src/staged.ts'), staged: true },
      { ...file('src/nested/deep/unstaged.ts'), unstaged: true }
    ]))).toEqual({ canStage: true, canUnstage: true, hasConflicts: false, primary: 'stage' });
  });

  it('falls back to unstaging when every descendant is fully staged', () => {
    expect(folderStagingActions(folder([
      { ...file('src/a.ts'), staged: true },
      { ...file('src/nested/deleted.ts'), status: 'deleted', staged: true }
    ]))).toEqual({ canStage: false, canUnstage: true, hasConflicts: false, primary: 'unstage' });
  });

  it('reports unresolved conflicts without treating them as stageable work', () => {
    expect(folderStagingActions(folder([
      { ...file('src/conflicted.ts'), status: 'conflicted', unstaged: true, conflicted: true }
    ]))).toEqual({ canStage: false, canUnstage: false, hasConflicts: true, primary: undefined });
    expect(folderStagingActions(folder([
      { ...file('src/conflicted.ts'), status: 'conflicted', unstaged: true, conflicted: true },
      { ...file('src/nested/unstaged.ts'), unstaged: true }
    ]))).toEqual({ canStage: true, canUnstage: false, hasConflicts: true, primary: 'stage' });
  });
});

describe('groupWipFiles', () => {
  it('places partially staged files in both groups without copying their flags', () => {
    const both = { ...file('src/both.ts'), staged: true, unstaged: true };
    const conflicted = { ...file('src/conflict.ts'), status: 'conflicted' as const, unstaged: true, conflicted: true };
    const groups = groupWipFiles([both, conflicted]);

    expect(groups.conflict).toEqual([conflicted]);
    expect(groups.unstaged[0]).toBe(both);
    expect(groups.staged[0]).toBe(both);
  });

  it('records every ancestor folder of a conflicted file', () => {
    expect([...conflictedFolderPaths([
      { ...file('a/b/conflict.ts'), conflicted: true },
      { ...file('c/clean.ts'), unstaged: true }
    ])]).toEqual(['a', 'a/b']);
  });
});

describe('placed folderStagingActions', () => {
  function folder(files: GitFileChangeDetail[]) {
    const [node] = buildChangedFileTree(files);
    if (node?.kind !== 'directory') {
      throw new Error('Expected a directory node.');
    }
    return node;
  }

  const both = { ...file('src/both.ts'), staged: true, unstaged: true };

  it('limits a partially staged folder to its group action', () => {
    expect(folderStagingActions(folder([both]), { placement: 'unstaged' }))
      .toEqual({ canStage: true, canUnstage: false, hasConflicts: false, primary: 'stage' });
    expect(folderStagingActions(folder([both]), { placement: 'staged' }))
      .toEqual({ canStage: false, canUnstage: true, hasConflicts: false, primary: 'unstage' });
  });

  it('reports conflicts from the full folder even when they render elsewhere', () => {
    expect(folderStagingActions(folder([both]), { placement: 'unstaged', conflictedFolders: new Set(['src']) }))
      .toMatchObject({ canStage: true, hasConflicts: true });
  });
});

describe('fileTreeAncestorPaths', () => {
  it('returns every parent path without the file itself', () => {
    expect(fileTreeAncestorPaths('apps/storefront/src/index.ts')).toEqual([
      'apps',
      'apps/storefront',
      'apps/storefront/src'
    ]);
  });

  it('allows a selected ancestor to collapse and expand again', () => {
    const selectedPath = 'apps/storefront/src/index.ts';
    const initial = new Set(fileTreeAncestorPaths(selectedPath));
    const collapsed = toggleFileTreePath(initial, 'apps/storefront');

    expect(collapsed.has('apps/storefront')).toBe(false);
    expect(toggleFileTreePath(collapsed, 'apps/storefront').has('apps/storefront')).toBe(true);
  });

  it('reveals a newly selected file without discarding manual expansion', () => {
    const expanded = new Set(['packages', 'packages/api']);
    const next = expandFileTreePathAncestors(expanded, 'apps/storefront/src/index.ts');

    expect([...next]).toEqual([
      'packages',
      'packages/api',
      'apps',
      'apps/storefront',
      'apps/storefront/src'
    ]);
  });
});

describe('createDiffOptionsBase', () => {
  it('uses the readable copy of the selected Shiki theme for file diffs', () => {
    expect(createDiffOptionsBase('git-gud-dark')).toMatchObject({
      theme: 'git-gud-dark-plus',
      themeType: 'dark'
    });
    expect(createDiffOptionsBase('tokyo-night-storm')).toMatchObject({
      theme: 'git-gud-tokyo-night',
      themeType: 'dark'
    });
    expect(createDiffOptionsBase('git-gud-dark').unsafeCSS).toContain(
      'data-whitespace-only-change'
    );
    expect(createDiffOptionsBase('git-gud-dark').onPostRender).toBeTypeOf('function');
  });

  it('emphasizes only inserted indentation in whitespace-only changes', async () => {
    const patch = [
      'diff --git a/src/example.ts b/src/example.ts',
      '--- a/src/example.ts',
      '+++ b/src/example.ts',
      '@@ -1,5 +1,5 @@',
      ' const values = [',
      '-  first,',
      '-  second,',
      '-  third,',
      '+    first,',
      '+    second,',
      '+    third,',
      ' ];',
      ''
    ].join('\n');
    const { prerenderedHTML } = await preloadPatchDiff({
      patch,
      options: {
        ...createDiffOptionsBase('git-gud-dark'),
        diffStyle: 'unified'
      }
    });
    const renderedCode = prerenderedHTML.slice(prerenderedHTML.indexOf('<pre'));
    const deletionRows = [...renderedCode.matchAll(
      /<div data-line="\d+" data-line-type="change-deletion"[^>]*>(.*?)<\/div>/g
    )];
    const additionRows = [...renderedCode.matchAll(
      /<div data-line="\d+" data-line-type="change-addition"[^>]*>(.*?)<\/div>/g
    )];

    expect(deletionRows).toHaveLength(3);
    expect(deletionRows.every(([, contents]) => !contents.includes('data-diff-span'))).toBe(true);
    expect(additionRows).toHaveLength(3);
    expect(additionRows.map(([, contents]) =>
      contents.match(/<span data-diff-span=""><span[^>]*>(.*?)<\/span><\/span>/)?.[1]
    )).toEqual(['  ', '  ', '  ']);
  });
});

function file(path: string): GitFileChangeDetail {
  return {
    path,
    status: 'modified',
    staged: false,
    unstaged: false,
    conflicted: false
  };
}

function commitRow(sha: string): CommitGraphRow {
  return {
    sha,
    parentShas: [],
    subject: sha,
    author: { name: 'Test', initials: 'T', color: '#ffffff' },
    dateLabel: 'now',
    node: { lane: 0, kind: 'commit' },
    rails: [],
    files: []
  };
}

describe('diff presentation options', () => {
  it('marks changes with +/- glyphs as well as color and computes word-level changes', () => {
    const options = createDiffOptionsBase('git-gud-dark');

    expect(options.diffIndicators).toBe('classic');
    expect(options.lineDiffType).toBe('char');
  });
});

describe('reflowCommitBody', () => {
  it('joins hard-wrapped prose and keeps paragraph breaks', () => {
    expect(reflowCommitBody('Skipped jobs start folded into one card per\ndependency level.\n\nSearch hits stay\nvisible.')).toBe(
      'Skipped jobs start folded into one card per dependency level.\n\nSearch hits stay visible.'
    );
  });

  it('keeps list items apart and folds their wrapped continuations', () => {
    expect(reflowCommitBody('- first item wraps\n  onto a second line\n- second item\n1. numbered')).toBe(
      '- first item wraps onto a second line\n- second item\n1. numbered'
    );
  });

  it('leaves fenced and indented code untouched', () => {
    const fenced = 'Run this:\n```\ngit log\n  --oneline\n```';
    const indented = 'Example\n\n    const a = 1;\n    const b = 2;';

    expect(reflowCommitBody(fenced)).toBe(fenced);
    expect(reflowCommitBody(indented)).toBe(indented);
  });

  it('does not fold trailers, or a line introduced by a colon', () => {
    const trailers = 'Signed-off-by: A <a@b.c>\nReviewed-by: B <b@b.c>';
    const intro = 'Changes:\nrename the helper';

    expect(reflowCommitBody(trailers)).toBe(trailers);
    expect(reflowCommitBody(intro)).toBe(intro);
  });
});

describe('flattenChangedFileTree', () => {
  it('lists open folders with their children in display order and skips closed ones', () => {
    const file = (path: string) => ({ path, status: 'modified', staged: false, unstaged: true, conflicted: false }) as const;
    const tree = buildChangedFileTree([file('b/c/deep.ts'), file('b/one.ts'), file('a/hidden.ts'), file('root.ts')]);
    const rows = flattenChangedFileTree(tree, new Set(['b', 'b/c']));

    expect(rows.map(({ node, depth }) => `${depth}:${node.path}`)).toEqual([
      '0:a', '0:b', '1:b/c', '2:b/c/deep.ts', '1:b/one.ts', '0:root.ts'
    ]);
  });
});
