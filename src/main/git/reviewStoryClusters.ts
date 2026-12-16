import { normalizeReviewSymbol, reviewSymbolWords } from './reviewRelationshipFacts';
import type { ReviewSyntaxIdentifier } from './reviewStructure';

export type ReviewStoryChunk = {
  id: string;
  path: string;
  declarations: string[];
  enclosingSymbols: string[];
  graphqlSymbols: string[];
  syntaxQualifiedSymbols: string[];
  syntaxIdentifiers: ReviewSyntaxIdentifier[];
  changedSyntaxIdentifiers: ReviewSyntaxIdentifier[];
  identifiers: Set<string>;
  changedIdentifiers: Set<string>;
  storySignals: Set<string>;
  structuralFingerprints: string[];
  pathConcepts: Set<string>;
  generated: boolean;
  category: 'source' | 'test' | 'spec';
  contentKind: 'code' | 'imports';
  changeType: 'added' | 'deleted' | 'modified';
};

export type ReviewStoryGroup = {
  key: string;
  kind: 'relationship' | 'file' | 'translations';
  symbols: string[];
  chunks: ReviewStoryChunk[];
};

export type ReviewStoryCluster = {
  key: string;
  groupKeys: string[];
};

type GroupFacts = {
  group: ReviewStoryGroup;
  paths: Set<string>;
  concepts: Set<string>;
  identifiers: Set<string>;
  syntaxReferences: Set<string>;
  qualifyingStorySignals: Set<string>;
  structuralFingerprints: Set<string>;
  symbols: Set<string>;
  symbolWords: Set<string>;
  broadAcrossFeatures: boolean;
  proseOnly: boolean;
};

type StoryEdge = {
  left: string;
  right: string;
  score: number;
};

const ignoredStoryWords = new Set([
  'data',
  'admin',
  'authenticated',
  'client',
  'common',
  'config',
  'core',
  'description',
  'error',
  'field',
  'fields',
  'hub',
  'item',
  'items',
  'name',
  'node',
  'poc',
  'shared',
  'state',
  'status',
  'title',
  'type',
  'value',
  'values',
  'web'
]);

const maxStoryGroups = 8;
const maxStoryChunks = 40;
const maxStoryFiles = 25;

export function clusterReviewStories(groups: ReviewStoryGroup[]): ReviewStoryCluster[] {
  const facts = new Map(groups.map((group) => [group.key, collectGroupFacts(group)]));
  const union = new StoryUnion(groups);
  const edges = collectStoryEdges([...facts.values()]);

  for (const edge of edges) {
    union.tryJoin(edge.left, edge.right, maxStoryGroups, maxStoryChunks, maxStoryFiles);
  }

  return union.groups().map((groupKeys) => ({
    key: groupKeys.length === 1 ? groupKeys[0]! : `story:${groupKeys.slice().sort().join('&')}`,
    groupKeys: groupKeys.slice().sort()
  }));
}

export function createReviewStoryTitle(groups: ReviewStoryGroup[], fallback: string): string {
  if (groups.length <= 1) {
    return fallback;
  }

  const conceptCounts = new Map<string, { count: number; firstSeen: number }>();
  let conceptSequence = 0;

  groups.forEach((group) => {
    const primaryChunks = group.chunks.filter((chunk) =>
      !chunk.generated &&
      chunk.category === 'source' &&
      chunk.contentKind === 'code' &&
      chunk.changeType !== 'deleted'
    );
    const concepts = new Set(primaryChunks.flatMap((chunk) => [...chunk.pathConcepts]));

    for (const concept of concepts) {
      if (ignoredStoryWords.has(concept)) {
        continue;
      }

      const current = conceptCounts.get(concept);
      conceptCounts.set(concept, {
        count: (current?.count ?? 0) + 1,
        firstSeen: current?.firstSeen ?? conceptSequence
      });
      conceptSequence += 1;
    }
  });

  const minimumCount = Math.max(2, Math.ceil(groups.length / 3));
  const concepts = [...conceptCounts.entries()]
    .filter(([, value]) => value.count >= minimumCount)
    .sort((left, right) =>
      right[1].count - left[1].count ||
      left[1].firstSeen - right[1].firstSeen ||
      left[0].localeCompare(right[0])
    )
    .slice(0, 3)
    .sort((left, right) => left[1].firstSeen - right[1].firstSeen || left[0].localeCompare(right[0]))
    .map(([concept]) => formatConcept(concept));

  return concepts.length >= 2 ? concepts.join(' ') : fallback;
}

function collectStoryEdges(groups: GroupFacts[]): StoryEdge[] {
  const edges: StoryEdge[] = [];
  const eligibleIndices: number[] = [];
  const bySignal = new Map<string, number[]>();
  const byPath = new Map<string, number[]>();
  const byFingerprint = new Map<string, number[]>();
  const bySymbol = new Map<string, number[]>();

  const addIndex = (map: Map<string, number[]>, key: string, idx: number): void => {
    const bucket = map.get(key);
    if (bucket) bucket.push(idx);
    else map.set(key, [idx]);
  };

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    if (group.group.kind === 'translations' || group.broadAcrossFeatures) {
      continue;
    }
    eligibleIndices.push(i);
    for (const signal of group.qualifyingStorySignals) addIndex(bySignal, signal, i);
    for (const filePath of group.paths) addIndex(byPath, filePath, i);
    for (const fp of group.structuralFingerprints) addIndex(byFingerprint, fp, i);
    for (const sym of group.symbols) addIndex(bySymbol, sym, i);
  }

  const byReference = new Map<string, number[]>();
  for (const idx of eligibleIndices) {
    const group = groups[idx]!;
    for (const id of group.identifiers) addIndex(byReference, id, idx);
    for (const ref of group.syntaxReferences) {
      if (!group.identifiers.has(ref)) {
        addIndex(byReference, ref, idx);
      }
    }
  }

  const candidateNeighbors = new Set<number>();

  for (const leftIndex of eligibleIndices) {
    const left = groups[leftIndex]!;
    candidateNeighbors.clear();

    const addNeighbors = (bucket: number[] | undefined): void => {
      if (!bucket) return;
      for (let k = 0; k < bucket.length; k += 1) {
        const rightIndex = bucket[k]!;
        if (rightIndex > leftIndex) {
          candidateNeighbors.add(rightIndex);
        }
      }
    };

    for (const signal of left.qualifyingStorySignals) addNeighbors(bySignal.get(signal));
    for (const filePath of left.paths) addNeighbors(byPath.get(filePath));
    for (const fp of left.structuralFingerprints) addNeighbors(byFingerprint.get(fp));
    for (const id of left.identifiers) addNeighbors(bySymbol.get(id));
    for (const ref of left.syntaxReferences) addNeighbors(bySymbol.get(ref));
    for (const sym of left.symbols) addNeighbors(byReference.get(sym));

    for (const rightIndex of candidateNeighbors) {
      const right = groups[rightIndex]!;
      const sharedPaths = intersectionSize(left.paths, right.paths);
      const sharedConcepts = intersectionSize(left.concepts, right.concepts);
      const sharedIdentifiers = intersectionSize(left.identifiers, right.identifiers);
      const sharedFingerprints = intersectionSize(left.structuralFingerprints, right.structuralFingerprints);
      const crossReferences = crossReferenceCount(left, right) + (
        sharedPaths > 0 ? syntaxCrossReferenceCount(left, right) : 0
      );
      const sharedStorySignals = collectSharedStorySignals(left, right);
      const distinctiveSharedWords = sharedStorySignals.words.filter((word) =>
        !left.concepts.has(word) || !right.concepts.has(word)
      );
      const bothRelationships =
        left.group.kind === 'relationship' &&
        right.group.kind === 'relationship';
      let relationshipSignalMatch = !bothRelationships;
      if (bothRelationships && sharedStorySignals.signals.length > 0) {
        const commonSymbolWords = intersection(left.symbolWords, right.symbolWords);
        relationshipSignalMatch = sharedStorySignals.signals.some((signal) => {
          const signalWords = storySignalWords(signal);
          if (signalWords.size <= 1) return false;
          let touchesSymbol = false;
          for (const word of signalWords) {
            if (left.symbolWords.has(word) || right.symbolWords.has(word)) {
              touchesSymbol = true;
              break;
            }
          }
          if (!touchesSymbol) return false;
          for (const word of signalWords) {
            if (!commonSymbolWords.has(word) || !left.concepts.has(word) || !right.concepts.has(word)) {
              return true;
            }
          }
          return false;
        });
      }
      const semanticSignalsCanMerge =
        !(left.proseOnly && right.proseOnly) &&
        relationshipSignalMatch &&
        (
          sharedFingerprints === 0 ||
          sharedConcepts > 0 ||
          crossReferences > 0
        );
      const focusedSameFiles =
        sharedPaths >= 2 &&
        left.paths.size === sharedPaths &&
        right.paths.size === sharedPaths &&
        sharedPaths <= 2 &&
        sharedConcepts >= 2;
      const shouldMerge =
        (semanticSignalsCanMerge && (
          sharedStorySignals.exact > 0 ||
          sharedStorySignals.pairs > 0 ||
          distinctiveSharedWords.length >= 2 ||
          (
            distinctiveSharedWords.length > 0 &&
            (
              sharedConcepts > 0 ||
              distinctiveSharedWords.some((word) =>
                left.symbolWords.has(word) || right.symbolWords.has(word)
              )
            )
          )
        )) ||
        focusedSameFiles ||
        (crossReferences > 0 && (sharedPaths > 0 || sharedConcepts > 0)) ||
        (sharedFingerprints > 0 && (sharedPaths > 0 || sharedConcepts > 0 || crossReferences > 0));

      if (!shouldMerge) {
        continue;
      }

      edges.push({
        left: left.group.key,
        right: right.group.key,
        score:
          sharedStorySignals.exact * 70 +
          sharedStorySignals.pairs * 50 +
          distinctiveSharedWords.length * 20 +
          sharedFingerprints * 25 +
          crossReferences * 20 +
          sharedPaths * 8 +
          sharedIdentifiers * 5 +
          sharedConcepts * 3
      });
    }
  }

  return edges.sort((left, right) =>
    right.score - left.score ||
    left.left.localeCompare(right.left) ||
    left.right.localeCompare(right.right)
  );
}

function collectGroupFacts(group: ReviewStoryGroup): GroupFacts {
  const relationshipChunks = group.chunks.filter((chunk) =>
    !chunk.generated &&
    chunk.category === 'source' &&
    chunk.contentKind === 'code' &&
    chunk.changeType !== 'deleted'
  );
  const evidenceChunks = relationshipChunks.length > 0 ? relationshipChunks : [];
  const storyChunks = group.chunks.filter((chunk) => !chunk.generated);
  const identifiers = normalizedValues(evidenceChunks.flatMap((chunk) => [
    ...chunk.declarations,
    ...chunk.enclosingSymbols,
    ...chunk.graphqlSymbols,
    ...chunk.syntaxQualifiedSymbols,
    ...chunk.changedIdentifiers
  ]));
  const syntaxReferences = normalizedValues(evidenceChunks.flatMap((chunk) =>
    chunk.syntaxIdentifiers
      .filter((identifier) =>
        identifier.role !== 'import' &&
        identifier.role !== 'declaration' &&
        identifier.role !== 'member'
      )
      .flatMap((identifier) => [identifier.name, identifier.qualifiedName ?? ''])
  ));

  for (const word of ignoredStoryWords) {
    identifiers.delete(normalizeReviewSymbol(word));
  }

  const storyPaths = new Set(storyChunks.map((chunk) => chunk.path));
  const conceptPathCounts = new Map<string, Set<string>>();

  for (const chunk of storyChunks) {
    for (const concept of chunk.pathConcepts) {
      if (ignoredStoryWords.has(concept)) {
        continue;
      }

      const conceptPaths = conceptPathCounts.get(concept) ?? new Set<string>();
      conceptPaths.add(chunk.path);
      conceptPathCounts.set(concept, conceptPaths);
    }
  }

  const dominantConceptCoverage = Math.max(
    0,
    ...[...conceptPathCounts.values()].map((conceptPaths) => conceptPaths.size / Math.max(storyPaths.size, 1))
  );
  const storySignalCounts = new Map<string, number>();

  for (const chunk of storyChunks) {
    for (const signal of chunk.storySignals) {
      storySignalCounts.set(signal, (storySignalCounts.get(signal) ?? 0) + 1);
    }
  }

  const qualifyingStorySignals = new Set<string>();
  for (const [signal, count] of storySignalCounts) {
    if (hasStorySignalCoverage(count, storyChunks.length)) {
      qualifyingStorySignals.add(signal);
    }
  }

  return {
    group,
    paths: storyPaths,
    concepts: new Set(
      storyChunks.flatMap((chunk) =>
        [...chunk.pathConcepts].filter((concept) => !ignoredStoryWords.has(concept))
      )
    ),
    identifiers,
    syntaxReferences,
    qualifyingStorySignals,
    structuralFingerprints: new Set(evidenceChunks.flatMap((chunk) => chunk.structuralFingerprints)),
    symbols: normalizedValues(group.symbols),
    symbolWords: new Set(group.symbols.flatMap(reviewSymbolWords)),
    broadAcrossFeatures:
      group.kind === 'relationship' &&
      storyPaths.size >= 12 &&
      dominantConceptCoverage < 0.7,
    proseOnly:
      storyChunks.length > 0 &&
      storyChunks.every((chunk) => isProseReviewPath(chunk.path))
  };
}

function collectSharedStorySignals(
  left: GroupFacts,
  right: GroupFacts
): {
  exact: number;
  pairs: number;
  words: string[];
  signals: string[];
} {
  let exact = 0;
  let pairs = 0;
  const words: string[] = [];
  const signals: string[] = [];
  const [smaller, larger] = left.qualifyingStorySignals.size <= right.qualifyingStorySignals.size
    ? [left.qualifyingStorySignals, right.qualifyingStorySignals]
    : [right.qualifyingStorySignals, left.qualifyingStorySignals];

  for (const signal of smaller) {
    if (!larger.has(signal)) {
      continue;
    }

    signals.push(signal);

    if (signal.startsWith('exact:')) {
      exact += 1;
    } else if (signal.startsWith('pair:')) {
      pairs += 1;
    } else if (signal.startsWith('word:')) {
      words.push(signal.slice('word:'.length));
    }
  }

  return { exact, pairs, words, signals };
}

function hasStorySignalCoverage(count: number, chunkCount: number): boolean {
  return chunkCount > 0 && count / chunkCount >= 0.5;
}

function isProseReviewPath(filePath: string): boolean {
  return /\.(?:adoc|md|mdx|rst|txt)$/iu.test(filePath);
}

function storySignalWords(signal: string): Set<string> {
  return new Set(signal.slice(signal.indexOf(':') + 1).split(':'));
}

function intersection(left: ReadonlySet<string>, right: ReadonlySet<string>): Set<string> {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  const result = new Set<string>();
  for (const value of smaller) {
    if (larger.has(value)) {
      result.add(value);
    }
  }
  return result;
}

function crossReferenceCount(left: GroupFacts, right: GroupFacts): number {
  return Number(intersects(left.identifiers, right.symbols)) + Number(intersects(right.identifiers, left.symbols));
}

function syntaxCrossReferenceCount(left: GroupFacts, right: GroupFacts): number {
  return Number(intersects(left.syntaxReferences, right.symbols)) +
    Number(intersects(right.syntaxReferences, left.symbols));
}

function normalizedValues(values: Iterable<string>): Set<string> {
  return new Set([...values].map(normalizeReviewSymbol).filter(Boolean));
}

function intersects(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const value of smaller) {
    if (larger.has(value)) {
      return true;
    }
  }
  return false;
}

function intersectionSize(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let count = 0;

  for (const value of smaller) {
    if (larger.has(value)) {
      count += 1;
    }
  }

  return count;
}

function formatConcept(value: string): string {
  return value === 'seo'
    ? 'SEO'
    : value === 'sdk'
      ? 'SDK'
      : value === 'graphql'
        ? 'GraphQL'
        : reviewSymbolWords(value).map((word) => `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`).join(' ');
}

function unionSetSize(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let total = larger.size;
  for (const value of smaller) {
    if (!larger.has(value)) {
      total += 1;
    }
  }
  return total;
}

class StoryUnion {
  private readonly parent = new Map<string, string>();
  private readonly membersByRoot = new Map<string, string[]>();
  private readonly chunkIdsByRoot = new Map<string, Set<string>>();
  private readonly pathsByRoot = new Map<string, Set<string>>();

  constructor(groups: ReviewStoryGroup[]) {
    for (const group of groups) {
      this.parent.set(group.key, group.key);
      this.membersByRoot.set(group.key, [group.key]);
      const chunkIds = new Set<string>();
      const paths = new Set<string>();
      for (const chunk of group.chunks) {
        chunkIds.add(chunk.id);
        paths.add(chunk.path);
      }
      this.chunkIdsByRoot.set(group.key, chunkIds);
      this.pathsByRoot.set(group.key, paths);
    }
  }

  find(key: string): string {
    const parent = this.parent.get(key) ?? key;

    if (parent === key) {
      return key;
    }

    const root = this.find(parent);
    this.parent.set(key, root);
    return root;
  }

  tryJoin(
    left: string,
    right: string,
    maxGroups: number,
    maxChunks: number,
    maxFiles: number
  ): boolean {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);

    if (leftRoot === rightRoot) {
      return false;
    }

    const leftMembers = this.membersByRoot.get(leftRoot)!;
    const rightMembers = this.membersByRoot.get(rightRoot)!;
    if (leftMembers.length + rightMembers.length > maxGroups) {
      return false;
    }

    const leftChunkIds = this.chunkIdsByRoot.get(leftRoot)!;
    const rightChunkIds = this.chunkIdsByRoot.get(rightRoot)!;
    if (unionSetSize(leftChunkIds, rightChunkIds) > maxChunks) {
      return false;
    }

    const leftPaths = this.pathsByRoot.get(leftRoot)!;
    const rightPaths = this.pathsByRoot.get(rightRoot)!;
    if (unionSetSize(leftPaths, rightPaths) > maxFiles) {
      return false;
    }

    // Union by size into keepRoot
    const [keepRoot, dropRoot] = leftMembers.length >= rightMembers.length
      ? [leftRoot, rightRoot]
      : [rightRoot, leftRoot];
    this.parent.set(dropRoot, keepRoot);

    const keepMembers = this.membersByRoot.get(keepRoot)!;
    const dropMembers = this.membersByRoot.get(dropRoot)!;
    keepMembers.push(...dropMembers);
    this.membersByRoot.delete(dropRoot);

    const keepChunks = this.chunkIdsByRoot.get(keepRoot)!;
    for (const id of this.chunkIdsByRoot.get(dropRoot)!) keepChunks.add(id);
    this.chunkIdsByRoot.delete(dropRoot);

    const keepPaths = this.pathsByRoot.get(keepRoot)!;
    for (const p of this.pathsByRoot.get(dropRoot)!) keepPaths.add(p);
    this.pathsByRoot.delete(dropRoot);

    return true;
  }

  groups(): string[][] {
    return [...this.membersByRoot.values()];
  }
}
