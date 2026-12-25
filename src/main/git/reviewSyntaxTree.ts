import type { Node as SyntaxNode, Tree } from 'web-tree-sitter';

/**
 * Remembers parents and types of one tree's nodes. Tree-sitter finds a parent by walking down from
 * the root, and analysis asks for the same ancestors again for every identifier below them.
 */
export class SyntaxTreeNavigator {
  readonly nonCodeNodes = new Map<number, boolean>();
  readonly scopes = new Map<number, string | undefined>();
  private readonly parents = new Map<number, SyntaxNode | null>();
  private readonly types = new Map<number, string>();

  parent(node: SyntaxNode): SyntaxNode | null {
    let parent = this.parents.get(node.id);

    if (parent === undefined) {
      parent = node.parent;
      this.parents.set(node.id, parent);
    }

    return parent;
  }

  type(node: SyntaxNode): string {
    let type = this.types.get(node.id);

    if (type === undefined) {
      type = node.type;
      this.types.set(node.id, type);
    }

    return type;
  }
}

const navigators = new WeakMap<Tree, SyntaxTreeNavigator>();

export function syntaxTreeNavigator(tree: Tree): SyntaxTreeNavigator {
  let navigator = navigators.get(tree);

  if (!navigator) {
    navigator = new SyntaxTreeNavigator();
    navigators.set(tree, navigator);
  }

  return navigator;
}
