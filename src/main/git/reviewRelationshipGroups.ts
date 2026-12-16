import { isGraphqlReviewPath } from './reviewGraphqlRelationships';
import {
  codeMatchesGraphqlSymbol,
  normalizeReviewSymbol,
  reviewSymbolWords,
  type ReviewRenameCandidate
} from './reviewRelationshipFacts';
import {
  collectAcceptedRenames,
  selectPrimaryRename,
  selectRelationshipDisplay,
  type AcceptedRename
} from './reviewRenameRelationships';
import type { ReviewSyntaxIdentifier } from './reviewStructure';

export type ReviewRelationshipChunk = {
  id: string;
  path: string;
  category: 'source' | 'test' | 'spec';
  declarations: string[];
  enclosingSymbols: string[];
  graphqlSymbols: string[];
  graphqlQualifiedSymbols: string[];
  syntaxQualifiedSymbols: string[];
  syntaxIdentifiers: ReviewSyntaxIdentifier[];
  changedSyntaxIdentifiers: ReviewSyntaxIdentifier[];
  identifiers: Set<string>;
  changedIdentifiers: Set<string>;
  storySignals: Set<string>;
  renameCandidates: ReviewRenameCandidate[];
  pathConcepts: Set<string>;
  generated: boolean;
};

export type ReviewRelationshipGroup = {
  key: string;
  symbol: string;
  title: string;
  explanation: string;
  confidence: 'exact' | 'strong';
};

export type IndexedRelationshipGroup = ReviewRelationshipGroup & {
  primaryKey: string;
  aliasKeys: Set<string>;
  aliases: Set<string>;
  renameKeys: Set<string>;
  graphqlRelationship: boolean;
  relatedChunkCount: number;
};

export type ReviewRelationshipGroups = {
  groups: Map<string, IndexedRelationshipGroup>;
  occurrences: Map<string, Set<string>>;
};

type RelationshipMaps = {
  sourceDeclarations: Map<string, Set<string>>;
  sourceDeclarationNames: Map<string, Set<string>>;
  sourceEnclosing: Map<string, Set<string>>;
  sourceQualified: Map<string, Set<string>>;
  graphql: Map<string, Set<string>>;
  graphqlQualified: Map<string, Set<string>>;
  occurrences: Map<string, Set<string>>;
  displays: Map<string, Set<string>>;
};

const genericSymbols = new Set([
  'data',
  'description',
  'description:meta',
  'error',
  'errors',
  'field',
  'fields',
  'image',
  'item',
  'items',
  'keywords',
  'locale',
  'message',
  'name',
  'node',
  'nodes',
  'seo',
  'request',
  'response',
  'result',
  'state',
  'status',
  'title',
  'type',
  'value',
  'values'
]);

const genericSuffixes = new Set([
  'description',
  'image',
  'keywords',
  'locale',
  'request',
  'response',
  'result',
  'state',
  'status',
  'title',
  'value'
]);

export function buildReviewRelationshipGroups(chunks: ReviewRelationshipChunk[]): ReviewRelationshipGroups {
  const maps = collectRelationshipMaps(chunks);
  const structuralKeys = new Set([
    ...maps.sourceDeclarations.keys(),
    ...maps.sourceEnclosing.keys(),
    ...maps.sourceQualified.keys(),
    ...maps.graphql.keys(),
    ...maps.graphqlQualified.keys()
  ]);
  const acceptedRenames = collectAcceptedRenames(chunks, maps.displays, structuralKeys);
  const union = new SymbolUnion();
  const candidateKeys = new Set<string>();

  for (const source of [
    maps.sourceDeclarations,
    maps.sourceEnclosing,
    maps.sourceQualified,
    maps.graphql,
    maps.graphqlQualified
  ]) {
    for (const key of source.keys()) {
      candidateKeys.add(key);
      union.add(key);
    }
  }

  for (const rename of acceptedRenames) {
    candidateKeys.add(rename.fromKey);
    candidateKeys.add(rename.toKey);
    union.join(rename.fromKey, rename.toKey);
  }

  joinGraphqlCodeSymbols(
    union,
    maps,
    new Set(acceptedRenames.flatMap((rename) => [rename.fromKey, rename.toKey]))
  );

  const keysByRoot = new Map<string, Set<string>>();

  for (const key of candidateKeys) {
    const root = union.find(key);
    const keys = keysByRoot.get(root) ?? new Set<string>();
    keys.add(key);
    keysByRoot.set(root, keys);
  }

  return {
    groups: createGroups(chunks, maps, acceptedRenames, keysByRoot),
    occurrences: maps.occurrences
  };
}

function collectRelationshipMaps(chunks: ReviewRelationshipChunk[]): RelationshipMaps {
  const maps: RelationshipMaps = {
    sourceDeclarations: new Map(),
    sourceDeclarationNames: new Map(),
    sourceEnclosing: new Map(),
    sourceQualified: new Map(),
    graphql: new Map(),
    graphqlQualified: new Map(),
    occurrences: new Map(),
    displays: new Map()
  };
  const graphqlOwnerChunkIds = new Map<string, Set<string>>();

  for (const chunk of chunks) {
    for (const qualifiedSymbol of chunk.graphqlQualifiedSymbols) {
      const ownerKey = normalizeReviewSymbol(qualifiedSymbol.split('.')[0] ?? '');
      const chunkIds = graphqlOwnerChunkIds.get(ownerKey) ?? new Set<string>();
      chunkIds.add(chunk.id);
      graphqlOwnerChunkIds.set(ownerKey, chunkIds);
    }
  }
  const broadGraphqlOwnerKeys = new Set(
    [...graphqlOwnerChunkIds]
      .filter(([, chunkIds]) => chunkIds.size > 1)
      .map(([ownerKey]) => ownerKey)
  );

  for (const chunk of chunks) {
    addValues(maps.occurrences, maps.displays, chunk.identifiers, chunk.id);
    addValues(
      maps.occurrences,
      maps.displays,
      chunk.syntaxIdentifiers
        .filter((identifier) => identifier.role !== 'declaration' && identifier.role !== 'member')
        .flatMap((identifier) => identifier.qualifiedName ? [identifier.qualifiedName] : []),
      chunk.id
    );

    if (!chunk.generated) {
      addValues(
        maps.graphql,
        maps.displays,
        chunk.graphqlSymbols.filter((symbol) =>
          !broadGraphqlOwnerKeys.has(normalizeReviewSymbol(symbol))
        ),
        chunk.id
      );
      addValues(maps.graphqlQualified, maps.displays, chunk.graphqlQualifiedSymbols, chunk.id);
      addValues(maps.sourceDeclarations, maps.displays, chunk.declarations, chunk.id);
      addNames(maps.sourceDeclarationNames, chunk.declarations);
      addValues(maps.sourceEnclosing, maps.displays, chunk.enclosingSymbols, chunk.id);
      addValues(maps.sourceQualified, maps.displays, chunk.syntaxQualifiedSymbols, chunk.id);
    }
  }

  return maps;
}

function createGroups(
  chunks: ReviewRelationshipChunk[],
  maps: RelationshipMaps,
  acceptedRenames: AcceptedRename[],
  keysByRoot: Map<string, Set<string>>
): Map<string, IndexedRelationshipGroup> {
  const groups = new Map<string, IndexedRelationshipGroup>();
  const chunkById = new Map<string, ReviewRelationshipChunk>();
  for (const chunk of chunks) {
    chunkById.set(chunk.id, chunk);
  }
  const hasAnyGraphql = maps.graphql.size > 0 || maps.graphqlQualified.size > 0;
  const externalGraphqlIndex = hasAnyGraphql ? buildGraphqlExternalIndex(chunks) : undefined;

  for (const aliasKeys of keysByRoot.values()) {
    const renames = acceptedRenames.filter((rename) => aliasKeys.has(rename.fromKey) && aliasKeys.has(rename.toKey));
    const sourceDeclarationIds = valuesForKeys(maps.sourceDeclarations, aliasKeys);
    const sourceEnclosingIds = valuesForKeys(maps.sourceEnclosing, aliasKeys);
    const sourceQualifiedIds = valuesForKeys(maps.sourceQualified, aliasKeys);
    const graphqlIds = new Set([
      ...valuesForKeys(maps.graphql, aliasKeys),
      ...valuesForKeys(maps.graphqlQualified, aliasKeys)
    ]);
    const occurrenceIds = valuesForKeys(maps.occurrences, aliasKeys);
    const relatedChunkCount = new Set([
      ...sourceDeclarationIds,
      ...sourceEnclosingIds,
      ...sourceQualifiedIds,
      ...graphqlIds,
      ...occurrenceIds
    ]).size;
    const anchorIds = new Set([
      ...sourceDeclarationIds,
      ...sourceEnclosingIds,
      ...sourceQualifiedIds,
      ...graphqlIds
    ]);
    const externalIds = new Set([...occurrenceIds].filter((id) => !anchorIds.has(id)));
    const sourceAnchorPaths = new Set<string>();
    for (const id of sourceDeclarationIds) {
      const chunk = chunkById.get(id);
      if (chunk) sourceAnchorPaths.add(chunk.path);
    }
    for (const id of sourceEnclosingIds) {
      const chunk = chunkById.get(id);
      if (chunk) sourceAnchorPaths.add(chunk.path);
    }
    for (const id of sourceQualifiedIds) {
      const chunk = chunkById.get(id);
      if (chunk) sourceAnchorPaths.add(chunk.path);
    }
    const hasRename = renames.length > 0;
    const ambiguousDeclarations = hasAmbiguousDeclarations(chunkById, sourceDeclarationIds);
    const ambiguousIdentity = !hasRename && valuesForKeys(maps.sourceDeclarationNames, aliasKeys).size > 1;
    const graphqlExternalIds = collectGraphqlExternalIds(externalGraphqlIndex, aliasKeys, graphqlIds);
    const hasUniqueSourceAnchor = sourceAnchorPaths.size === 1 &&
      !ambiguousDeclarations &&
      (sourceDeclarationIds.size > 0 || sourceQualifiedIds.size > 0 || externalIds.size > 0);
    const hasGraphqlRelationship = graphqlIds.size > 0 && graphqlExternalIds.size > 0;
    const primaryKey = selectPrimaryKey(aliasKeys, renames, maps);
    const tooGeneric = isOverlyGeneric(primaryKey, occurrenceIds.size, chunks.length);

    if (
      (!hasRename && !hasUniqueSourceAnchor && !hasGraphqlRelationship) ||
      ambiguousIdentity ||
      (tooGeneric && !hasRename && (
        (sourceDeclarationIds.size === 0 && sourceQualifiedIds.size === 0) || occurrenceIds.size > 4
      ))
    ) {
      continue;
    }

    const aliases = new Set([...aliasKeys].flatMap((key) => [...(maps.displays.get(key) ?? [])]));
    const rename = selectPrimaryRename(renames);
    const symbol = rename?.to ?? selectPrimaryDisplay(primaryKey, aliases, maps);
    const key = `relationship:${[...aliasKeys].sort().join('|')}`;

    groups.set(key, {
      key,
      symbol,
      title: rename ? `${rename.from} → ${rename.to}` : symbol,
      explanation: rename
        ? 'Detected rename with structural definition and reference evidence'
        : hasGraphqlRelationship
          ? 'Qualified GraphQL ownership and matching code references'
          : 'Declaration and matching references',
      confidence: rename ? 'exact' : 'strong',
      primaryKey,
      aliasKeys,
      aliases,
      renameKeys: new Set(renames.flatMap((candidate) => [candidate.fromKey, candidate.toKey])),
      graphqlRelationship: hasGraphqlRelationship,
      relatedChunkCount
    });
  }

  return groups;
}

function hasAmbiguousDeclarations(
  chunkById: ReadonlyMap<string, ReviewRelationshipChunk>,
  declarationIds: ReadonlySet<string>
): boolean {
  if (declarationIds.size <= 1) {
    return false;
  }

  let firstScope: string | undefined;

  for (const id of declarationIds) {
    const chunk = chunkById.get(id);
    if (!chunk) continue;
    const scope = normalizedScopeKey(chunk.enclosingSymbols);
    if (!scope) {
      return true;
    }
    if (firstScope === undefined) {
      firstScope = scope;
    } else if (scope !== firstScope) {
      return true;
    }
  }

  return false;
}

function normalizedScopeKey(symbols: Iterable<string>): string {
  return [...symbols].map(normalizeReviewSymbol).filter(Boolean).sort().join('|');
}

type GraphqlExternalIndex = {
  byJoined: Map<string, Array<{ chunkId: string; identifier: string }>>;
  byWord: Map<string, Array<{ chunkId: string; identifier: string }>>;
};

function buildGraphqlExternalIndex(chunks: readonly ReviewRelationshipChunk[]): GraphqlExternalIndex {
  const byJoined = new Map<string, Array<{ chunkId: string; identifier: string }>>();
  const byWord = new Map<string, Array<{ chunkId: string; identifier: string }>>();

  for (const chunk of chunks) {
    if (isGraphqlReviewPath(chunk.path)) continue;
    const seenIdentifiers = new Set<string>();
    const addIdentifier = (identifier: string): void => {
      if (seenIdentifiers.has(identifier)) return;
      seenIdentifiers.add(identifier);
      const words = reviewSymbolWords(identifier);
      if (words.length === 0) return;
      const entry = { chunkId: chunk.id, identifier };
      const joined = words.join('');
      const joinedBucket = byJoined.get(joined);
      if (joinedBucket) joinedBucket.push(entry);
      else byJoined.set(joined, [entry]);

      const seenWords = new Set<string>();
      for (const word of words) {
        if (seenWords.has(word)) continue;
        seenWords.add(word);
        const wordBucket = byWord.get(word);
        if (wordBucket) wordBucket.push(entry);
        else byWord.set(word, [entry]);
      }
    };

    for (const id of chunk.identifiers) addIdentifier(id);
    for (const id of chunk.enclosingSymbols) addIdentifier(id);
    for (const id of chunk.syntaxQualifiedSymbols) addIdentifier(id);
  }

  return { byJoined, byWord };
}

function collectGraphqlExternalIds(
  externalIndex: GraphqlExternalIndex | undefined,
  aliasKeys: ReadonlySet<string>,
  graphqlIds: ReadonlySet<string>
): Set<string> {
  const matched = new Set<string>();
  if (graphqlIds.size === 0 || !externalIndex) {
    return matched;
  }

  for (const key of aliasKeys) {
    const alias = key.replaceAll(':', '');
    const aliasWords = reviewSymbolWords(alias);
    if (aliasWords.length === 0) continue;
    const joined = aliasWords.join('');

    const exactBucket = externalIndex.byJoined.get(joined);
    if (exactBucket) {
      for (const entry of exactBucket) {
        if (!graphqlIds.has(entry.chunkId)) {
          matched.add(entry.chunkId);
        }
      }
    }

    if (joined.length >= 6) {
      const firstWordBucket = externalIndex.byWord.get(aliasWords[0]!);
      if (firstWordBucket) {
        for (const entry of firstWordBucket) {
          if (graphqlIds.has(entry.chunkId) || matched.has(entry.chunkId)) continue;
          if (codeMatchesGraphqlSymbol(entry.identifier, alias)) {
            matched.add(entry.chunkId);
          }
        }
      }
    }
  }

  return matched;
}

function selectPrimaryKey(
  aliasKeys: ReadonlySet<string>,
  renames: AcceptedRename[],
  maps: RelationshipMaps
): string {
  const primaryRename = selectPrimaryRename(renames);

  if (primaryRename) {
    return primaryRename.toKey;
  }

  const qualifiedCodeKey = [...aliasKeys]
    .filter((key) =>
      maps.graphqlQualified.has(key) &&
      (maps.sourceDeclarations.has(key) || maps.sourceEnclosing.has(key) || maps.sourceQualified.has(key))
    )
    .sort((left, right) => right.length - left.length || left.localeCompare(right))[0];

  if (qualifiedCodeKey) {
    return qualifiedCodeKey;
  }

  const graphqlKey = [...aliasKeys]
    .filter((key) => maps.graphql.has(key))
    .sort((left, right) =>
      reviewSymbolWords(left).length - reviewSymbolWords(right).length ||
      left.length - right.length ||
      left.localeCompare(right)
    )[0];

  if (graphqlKey) {
    return graphqlKey;
  }

  return [...aliasKeys].sort((left, right) =>
    (maps.displays.get(right)?.size ?? 0) - (maps.displays.get(left)?.size ?? 0) ||
    reviewSymbolWords(right).length - reviewSymbolWords(left).length ||
    right.length - left.length ||
    left.localeCompare(right)
  )[0]!;
}

function joinGraphqlCodeSymbols(
  union: SymbolUnion,
  maps: RelationshipMaps,
  protectedRenameKeys: ReadonlySet<string>
): void {
  if (maps.graphql.size === 0) {
    return;
  }

  const codeKeys = new Set([
    ...maps.sourceDeclarations.keys(),
    ...maps.sourceEnclosing.keys(),
    ...maps.sourceQualified.keys()
  ]);

  if (codeKeys.size === 0) {
    return;
  }

  type CodeEntry = {
    codeKey: string;
    wordCount: number;
    displays: string[];
  };

  const codeByJoined = new Map<string, CodeEntry[]>();
  const codeByWord = new Map<string, CodeEntry[]>();

  for (const codeKey of codeKeys) {
    const displays = [...(maps.displays.get(codeKey) ?? [codeKey])];
    const entry: CodeEntry = {
      codeKey,
      wordCount: reviewSymbolWords(codeKey).length,
      displays
    };
    const seenJoined = new Set<string>();
    const seenWords = new Set<string>();
    for (const display of displays) {
      const words = reviewSymbolWords(display);
      if (words.length === 0) continue;
      const joined = words.join('');
      if (!seenJoined.has(joined)) {
        seenJoined.add(joined);
        const bucket = codeByJoined.get(joined);
        if (bucket) bucket.push(entry);
        else codeByJoined.set(joined, [entry]);
      }
      for (const word of words) {
        if (!seenWords.has(word)) {
          seenWords.add(word);
          const bucket = codeByWord.get(word);
          if (bucket) bucket.push(entry);
          else codeByWord.set(word, [entry]);
        }
      }
    }
  }

  for (const graphqlKey of maps.graphql.keys()) {
    if (genericSymbols.has(graphqlKey)) {
      continue;
    }

    const graphqlWordCount = reviewSymbolWords(graphqlKey).length;
    const graphqlDisplays = [...(maps.displays.get(graphqlKey) ?? [graphqlKey])];
    const candidateEntries = new Set<CodeEntry>();

    for (const graphqlDisplay of graphqlDisplays) {
      const words = reviewSymbolWords(graphqlDisplay);
      if (words.length === 0) continue;
      const joined = words.join('');
      const joinedBucket = codeByJoined.get(joined);
      if (joinedBucket) {
        for (const entry of joinedBucket) candidateEntries.add(entry);
      }
      if (joined.length >= 6) {
        const firstWordBucket = codeByWord.get(words[0]!);
        if (firstWordBucket) {
          for (const entry of firstWordBucket) candidateEntries.add(entry);
        }
      }
    }

    for (const entry of candidateEntries) {
      const codeKey = entry.codeKey;
      if (
        graphqlKey !== codeKey &&
        (protectedRenameKeys.has(graphqlKey) || protectedRenameKeys.has(codeKey))
      ) {
        continue;
      }

      if (graphqlWordCount === 1 && entry.wordCount - graphqlWordCount > 1) {
        continue;
      }

      const matches = entry.displays.some((codeDisplay) =>
        graphqlDisplays.some((graphqlDisplay) => codeMatchesGraphqlSymbol(codeDisplay, graphqlDisplay))
      );

      if (matches) {
        union.join(graphqlKey, codeKey);
      }
    }
  }
}

function isOverlyGeneric(symbolKey: string, occurrenceCount: number, chunkCount: number): boolean {
  const words = reviewSymbolWords(symbolKey);
  return (
    genericSymbols.has(symbolKey) ||
    (words.length <= 2 && genericSuffixes.has(words.at(-1) ?? '') && occurrenceCount >= 12) ||
    (words.length <= 2 && occurrenceCount >= 8 && occurrenceCount / Math.max(chunkCount, 1) >= 0.15)
  );
}

function valuesForKeys(source: Map<string, Set<string>>, keys: ReadonlySet<string>): Set<string> {
  return new Set([...keys].flatMap((key) => [...(source.get(key) ?? [])]));
}

function addValues(
  target: Map<string, Set<string>>,
  displays: Map<string, Set<string>>,
  values: Iterable<string>,
  chunkId: string
): void {
  for (const value of values) {
    const key = normalizeReviewSymbol(value);

    if (!key) {
      continue;
    }

    const ids = target.get(key) ?? new Set<string>();
    const names = displays.get(key) ?? new Set<string>();
    ids.add(chunkId);
    names.add(value);
    target.set(key, ids);
    displays.set(key, names);
  }
}

function addNames(target: Map<string, Set<string>>, values: Iterable<string>): void {
  for (const value of values) {
    const key = normalizeReviewSymbol(value);

    if (!key) {
      continue;
    }

    const names = target.get(key) ?? new Set<string>();
    names.add(value);
    target.set(key, names);
  }
}

function selectPrimaryDisplay(
  primaryKey: string,
  displays: ReadonlySet<string>,
  maps: RelationshipMaps
): string {
  if (
    maps.sourceDeclarations.has(primaryKey) ||
    maps.sourceEnclosing.has(primaryKey) ||
    maps.sourceQualified.has(primaryKey)
  ) {
    return selectRelationshipDisplay(displays, primaryKey);
  }

  if (maps.graphql.has(primaryKey)) {
    return [...displays].sort((left, right) =>
      Number(/^[a-z]/.test(right)) - Number(/^[a-z]/.test(left)) ||
      left.length - right.length ||
      left.localeCompare(right)
    )[0] ?? selectRelationshipDisplay(displays, primaryKey);
  }

  return selectRelationshipDisplay(displays, primaryKey);
}

class SymbolUnion {
  private readonly parent = new Map<string, string>();

  add(value: string): void {
    if (!this.parent.has(value)) {
      this.parent.set(value, value);
    }
  }

  find(value: string): string {
    this.add(value);
    const parent = this.parent.get(value)!;

    if (parent === value) {
      return value;
    }

    const root = this.find(parent);
    this.parent.set(value, root);
    return root;
  }

  join(left: string, right: string): void {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);

    if (leftRoot !== rightRoot) {
      this.parent.set(rightRoot, leftRoot);
    }
  }
}
