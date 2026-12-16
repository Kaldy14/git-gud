export type BranchTreeNode<Item> =
  | {
      kind: 'branch';
      name: string;
      path: string;
      item: Item;
    }
  | {
      kind: 'folder';
      name: string;
      path: string;
      children: BranchTreeNode<Item>[];
    };

export function buildBranchTree<Item>(
  items: readonly Item[],
  getName: (item: Item) => string
): BranchTreeNode<Item>[] {
  type FolderNode = Extract<BranchTreeNode<Item>, { kind: 'folder' }>;
  const root: BranchTreeNode<Item>[] = [];
  const rootFolders = new Map<string, FolderNode>();
  const foldersByParent = new WeakMap<BranchTreeNode<Item>[], Map<string, FolderNode>>();
  foldersByParent.set(root, rootFolders);

  for (const item of items) {
    const path = getName(item);
    const segments = path.split('/');
    let children = root;
    let folderMap = rootFolders;
    let folderPath = '';

    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const isBranch = index === segments.length - 1;

      if (isBranch) {
        children.push({ kind: 'branch', name: segment, path, item });
        continue;
      }

      folderPath = index === 0 ? segment : `${folderPath}/${segment}`;
      let existingFolder = folderMap.get(segment);

      if (!existingFolder) {
        existingFolder = {
          kind: 'folder',
          name: segment,
          path: folderPath,
          children: []
        };
        children.push(existingFolder);
        folderMap.set(segment, existingFolder);
        const childMap = new Map<string, FolderNode>();
        foldersByParent.set(existingFolder.children, childMap);
        children = existingFolder.children;
        folderMap = childMap;
      } else {
        children = existingFolder.children;
        folderMap = foldersByParent.get(children)!;
      }
    }
  }

  return root;
}

export function prioritizeWorktreeBranches<Item>(
  items: readonly Item[],
  getName: (item: Item) => string,
  isCurrent: (item: Item) => boolean,
  worktreeBranchNames: ReadonlySet<string>
): Item[] {
  return [...items].sort((left, right) => {
    const priority = (item: Item): number =>
      isCurrent(item) ? 0 : worktreeBranchNames.has(getName(item)) ? 1 : 2;
    return priority(left) - priority(right) || getName(left).localeCompare(getName(right));
  });
}
