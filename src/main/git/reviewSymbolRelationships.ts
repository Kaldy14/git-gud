import { isGraphqlReviewPath } from './reviewGraphqlRelationships';
import {
  buildReviewRelationshipGroups,
  type IndexedRelationshipGroup,
  type ReviewRelationshipChunk,
  type ReviewRelationshipGroup
} from './reviewRelationshipGroups';
import {
  codeMatchesGraphqlSymbol,
  normalizeReviewSymbol,
  reviewSymbolWords
} from './reviewRelationshipFacts';
import type { ReviewSyntaxIdentifier, ReviewSyntaxIdentifierRole } from './reviewStructure';

export type { ReviewRelationshipChunk, ReviewRelationshipGroup } from './reviewRelationshipGroups';

export type ReviewGroupSelection = {
  group: ReviewRelationshipGroup;
  role: 'anchor' | 'usage';
  relationship: string;
};

export type SymbolAnchorIndex = {
  selectionsByChunkId: Map<string, ReviewGroupSelection>;
};

type ScoredGroup = {
  group: IndexedRelationshipGroup;
  score: number;
  evidenceRank: number;
  role: ReviewGroupSelection['role'];
  relationship: string;
};

type NormalizedChunkEvidence = {
  declarationKeys: Set<string>;
  enclosingKeys: Set<string>;
  qualifiedCodeKeys: Set<string>;
  graphqlKeys: Set<string>;
  qualifiedGraphqlKeys: Set<string>;
  changedIdentifierKeys: Set<string>;
  storyWords: Set<string>;
  syntaxRoles: Map<string, ReviewSyntaxIdentifierRole>;
  changedSyntaxRoles: Map<string, ReviewSyntaxIdentifierRole>;
  renames: Array<{ fromKey: string; toKey: string }>;
};

const minimumRelationshipScore = 48;

type PreparedRelationshipGroup = {
  group: IndexedRelationshipGroup;
  symbolWords: ReadonlySet<string>;
};

type RelationshipGroupLookup = {
  byAliasKey: Map<string, PreparedRelationshipGroup[]>;
  graphqlByJoined: Map<string, PreparedRelationshipGroup[]>;
  graphqlByWord: Map<string, PreparedRelationshipGroup[]>;
};

function buildRelationshipGroupLookup(
  groups: Map<string, IndexedRelationshipGroup>
): RelationshipGroupLookup {
  const byAliasKey = new Map<string, PreparedRelationshipGroup[]>();
  const graphqlByJoined = new Map<string, PreparedRelationshipGroup[]>();
  const graphqlByWord = new Map<string, PreparedRelationshipGroup[]>();

  for (const group of groups.values()) {
    const prepared: PreparedRelationshipGroup = {
      group,
      symbolWords: new Set(reviewSymbolWords(group.symbol))
    };

    for (const key of group.aliasKeys) {
      const bucket = byAliasKey.get(key);
      if (bucket) bucket.push(prepared);
      else byAliasKey.set(key, [prepared]);
    }
    for (const key of group.renameKeys) {
      if (group.aliasKeys.has(key)) continue;
      const bucket = byAliasKey.get(key);
      if (bucket) bucket.push(prepared);
      else byAliasKey.set(key, [prepared]);
    }

    if (group.graphqlRelationship && group.renameKeys.size === 0) {
      const seenJoined = new Set<string>();
      const seenWords = new Set<string>();
      for (const alias of group.aliases) {
        const words = reviewSymbolWords(alias);
        if (words.length === 0) continue;
        const joined = words.join('');
        if (!seenJoined.has(joined)) {
          seenJoined.add(joined);
          const bucket = graphqlByJoined.get(joined);
          if (bucket) bucket.push(prepared);
          else graphqlByJoined.set(joined, [prepared]);
        }
        if (joined.length >= 6) {
          const firstWord = words[0]!;
          if (!seenWords.has(firstWord)) {
            seenWords.add(firstWord);
            const bucket = graphqlByWord.get(firstWord);
            if (bucket) bucket.push(prepared);
            else graphqlByWord.set(firstWord, [prepared]);
          }
        }
      }
    }
  }

  return { byAliasKey, graphqlByJoined, graphqlByWord };
}

export function collectSymbolAnchors(chunks: ReviewRelationshipChunk[]): SymbolAnchorIndex {
  const { groups, occurrences } = buildReviewRelationshipGroups(chunks);
  const lookup = buildRelationshipGroupLookup(groups);
  const selectionsByChunkId = new Map<string, ReviewGroupSelection>();

  for (const chunk of chunks) {
    const selection = selectBestGroup(chunk, lookup, occurrences);

    if (selection) {
      selectionsByChunkId.set(chunk.id, selection);
    }
  }

  return { selectionsByChunkId };
}

export function selectChunkReviewGroup(
  chunk: ReviewRelationshipChunk,
  index: SymbolAnchorIndex
): ReviewGroupSelection | undefined {
  return index.selectionsByChunkId.get(chunk.id);
}

function collectCandidateGroupsForChunk(
  chunk: ReviewRelationshipChunk,
  evidence: NormalizedChunkEvidence,
  lookup: RelationshipGroupLookup
): Set<PreparedRelationshipGroup> {
  const candidates = new Set<PreparedRelationshipGroup>();
  const addForKey = (key: string): void => {
    const bucket = lookup.byAliasKey.get(key);
    if (!bucket) return;
    for (let i = 0; i < bucket.length; i += 1) {
      candidates.add(bucket[i]!);
    }
  };

  for (const key of evidence.declarationKeys) addForKey(key);
  for (const key of evidence.enclosingKeys) addForKey(key);
  for (const key of evidence.qualifiedCodeKeys) addForKey(key);
  for (const key of evidence.qualifiedGraphqlKeys) addForKey(key);
  for (const key of evidence.graphqlKeys) addForKey(key);
  for (const key of evidence.changedIdentifierKeys) addForKey(key);
  for (const key of evidence.syntaxRoles.keys()) addForKey(key);
  for (const key of evidence.changedSyntaxRoles.keys()) addForKey(key);
  for (const rename of evidence.renames) {
    addForKey(rename.fromKey);
    addForKey(rename.toKey);
  }

  if (lookup.graphqlByJoined.size > 0 || lookup.graphqlByWord.size > 0) {
    const addGraphqlMatches = (identifier: string): void => {
      const words = reviewSymbolWords(identifier);
      if (words.length === 0) return;
      const joinedBucket = lookup.graphqlByJoined.get(words.join(''));
      if (joinedBucket) {
        for (let i = 0; i < joinedBucket.length; i += 1) candidates.add(joinedBucket[i]!);
      }
      for (const word of words) {
        const wordBucket = lookup.graphqlByWord.get(word);
        if (wordBucket) {
          for (let i = 0; i < wordBucket.length; i += 1) candidates.add(wordBucket[i]!);
        }
      }
    };
    for (const id of chunk.identifiers) addGraphqlMatches(id);
    for (const id of chunk.enclosingSymbols) addGraphqlMatches(id);
    for (const id of chunk.syntaxQualifiedSymbols) addGraphqlMatches(id);
  }

  return candidates;
}

function selectBestGroup(
  chunk: ReviewRelationshipChunk,
  lookup: RelationshipGroupLookup,
  occurrences: Map<string, Set<string>>
): ReviewGroupSelection | undefined {
  const evidence = normalizeChunkEvidence(chunk);
  const candidateGroups = collectCandidateGroupsForChunk(chunk, evidence, lookup);
  const candidates: ScoredGroup[] = [];
  for (const prepared of candidateGroups) {
    const scored = scoreChunkForGroup(chunk, evidence, prepared, occurrences);
    if (scored) {
      candidates.push(scored);
    }
  }
  candidates.sort((left, right) =>
    right.evidenceRank - left.evidenceRank ||
    right.group.relatedChunkCount - left.group.relatedChunkCount ||
    right.score - left.score ||
    right.group.aliasKeys.size - left.group.aliasKeys.size ||
    right.group.symbol.length - left.group.symbol.length ||
    left.group.title.localeCompare(right.group.title)
  );

  let best = candidates[0];

  if (best && chunk.category !== 'source') {
    const broaderProductionRelationship = candidates
      .filter((candidate) =>
        candidate.score >= minimumRelationshipScore &&
        candidate.group.relatedChunkCount > best!.group.relatedChunkCount
      )
      .sort((left, right) =>
        right.group.relatedChunkCount - left.group.relatedChunkCount ||
        right.evidenceRank - left.evidenceRank ||
        right.score - left.score ||
        left.group.title.localeCompare(right.group.title)
      )[0];

    if (broaderProductionRelationship) {
      best = broaderProductionRelationship;
    }
  }

  if (best?.role === 'anchor' && best.group.renameKeys.size === 0) {
    const broaderReference = candidates
      .filter((candidate) =>
        (
          candidate.group.renameKeys.size > 0 ||
          (
            candidate.role === 'usage' &&
            (
              candidate.evidenceRank >= 3 ||
              (chunk.syntaxIdentifiers.length === 0 && candidate.evidenceRank >= 2)
            )
          )
        ) &&
        candidate.group.relatedChunkCount > best!.group.relatedChunkCount
      )
      .sort((left, right) =>
        right.group.relatedChunkCount - left.group.relatedChunkCount ||
        right.evidenceRank - left.evidenceRank ||
        right.score - left.score ||
        left.group.title.localeCompare(right.group.title)
      )[0];

    if (broaderReference) {
      best = broaderReference;
    }
  }

  const next = candidates[1];

  if (!best || best.score < minimumRelationshipScore) {
    return undefined;
  }

  if (
    next &&
    next.group.key !== best.group.key &&
    best.evidenceRank === next.evidenceRank &&
    best.group.relatedChunkCount === next.group.relatedChunkCount &&
    best.score - next.score < 10
  ) {
    return undefined;
  }

  return {
    group: best.group,
    role: best.role,
    relationship: best.relationship
  };
}

function scoreChunkForGroup(
  chunk: ReviewRelationshipChunk,
  evidence: NormalizedChunkEvidence,
  prepared: PreparedRelationshipGroup,
  occurrences: Map<string, Set<string>>
): ScoredGroup | undefined {
  const { group, symbolWords } = prepared;
  const renamedHere = evidence.renames.some((rename) =>
    group.renameKeys.has(rename.fromKey) &&
    group.renameKeys.has(rename.toKey)
  );
  const declares = intersects(evidence.declarationKeys, group.aliasKeys);
  const encloses = intersects(evidence.enclosingKeys, group.aliasKeys);
  const qualifiedCode = intersects(evidence.qualifiedCodeKeys, group.aliasKeys);
  const definesPrimary = evidence.declarationKeys.has(group.primaryKey) ||
    evidence.enclosingKeys.has(group.primaryKey) ||
    evidence.qualifiedCodeKeys.has(group.primaryKey);
  const definesRename = intersects(evidence.declarationKeys, group.renameKeys) ||
    intersects(evidence.enclosingKeys, group.renameKeys) ||
    intersects(evidence.qualifiedCodeKeys, group.renameKeys);
  const qualifiedGraphql = intersects(evidence.qualifiedGraphqlKeys, group.aliasKeys);
  const graphql = intersects(evidence.graphqlKeys, group.aliasKeys);
  const exactIdentifierKeys = isGraphqlReviewPath(chunk.path)
    ? new Set<string>()
    : intersection(evidence.changedIdentifierKeys, group.aliasKeys);
  const changedSyntaxRole = strongestMatchingSyntaxRole(
    evidence.changedSyntaxRoles,
    group.aliasKeys
  );
  const syntaxRole = changedSyntaxRole ??
    strongestMatchingSyntaxRole(evidence.syntaxRoles, group.aliasKeys);
  let score = 0;
  let evidenceRank = 0;
  let role: ReviewGroupSelection['role'] = 'usage';
  let relationship = `References ${group.symbol}`;

  if (renamedHere) {
    score = 130;
    evidenceRank = 4;
    relationship = `Renames ${group.title}`;
  }

  if (declares || encloses) {
    const isDefinition = !chunk.generated && (definesPrimary || definesRename);
    score = Math.max(score, chunk.generated ? 92 : isDefinition ? (declares ? 120 : 110) : 96);
    evidenceRank = Math.max(evidenceRank, isDefinition ? 4 : 3);
    role = isDefinition ? 'anchor' : 'usage';
    relationship = chunk.generated
      ? `Generated from ${group.symbol}`
      : isDefinition && declares
        ? `Defines ${group.symbol}`
        : isDefinition
          ? `Changes ${group.symbol}`
          : `References ${group.symbol}`;
  }

  if (qualifiedCode) {
    const isDefinition = !chunk.generated && (definesPrimary || definesRename);
    score = Math.max(score, isDefinition ? 115 : 98);
    evidenceRank = Math.max(evidenceRank, isDefinition ? 4 : 3);
    role = isDefinition ? 'anchor' : 'usage';
    relationship = isDefinition
      ? `Changes scoped symbol ${group.symbol}`
      : `References scoped symbol ${group.symbol}`;
  }

  if (syntaxRole) {
    const isDefinition = syntaxRole === 'declaration' || syntaxRole === 'member';
    const stableSyntaxMatchesChangedStory =
      Boolean(changedSyntaxRole) ||
      intersects(evidence.storyWords, symbolWords);

    if (stableSyntaxMatchesChangedStory) {
      const roleScore = changedSyntaxRole
        ? syntaxRoleScore(syntaxRole)
        : Math.min(58, syntaxRoleScore(syntaxRole));
      score = Math.max(score, chunk.generated ? Math.min(roleScore, 92) : roleScore);
      evidenceRank = Math.max(
        evidenceRank,
        changedSyntaxRole
          ? isDefinition
            ? 4
            : syntaxRole === 'import'
              ? 2
              : 3
          : group.renameKeys.size > 0
            ? 2
            : 1
      );
      role = !chunk.generated && isDefinition ? 'anchor' : 'usage';
      relationship = chunk.generated
        ? `Generated from ${group.symbol}`
        : syntaxRoleRelationship(syntaxRole, group.symbol);
    }
  }

  if (qualifiedGraphql) {
    score = Math.max(score, chunk.generated ? 92 : 105);
    evidenceRank = Math.max(evidenceRank, chunk.generated ? 3 : 4);
    role = chunk.generated ? 'usage' : 'anchor';
    relationship = chunk.generated
      ? `Generated from ${group.symbol}`
      : `Changes GraphQL owner ${group.symbol}`;
  } else if (graphql) {
    score = Math.max(score, chunk.generated ? 76 : 82);
    evidenceRank = Math.max(evidenceRank, 3);
    role = chunk.generated ? 'usage' : 'anchor';
    relationship = chunk.generated
      ? `Generated from ${group.symbol}`
      : `Changes GraphQL symbol ${group.symbol}`;
  }

  for (const key of exactIdentifierKeys) {
    const frequency = occurrences.get(key)?.size ?? 1;
    const exactScore = group.renameKeys.has(key) ? 50 : Math.max(42, 70 - frequency * 2);

    score = Math.max(score, exactScore);
    evidenceRank = Math.max(evidenceRank, group.renameKeys.has(key) ? 1 : 2);
  }

  if (
    group.graphqlRelationship &&
    group.renameKeys.size === 0 &&
    score < 82 &&
    chunkMatchesGraphqlGroup(chunk, group)
  ) {
    score = Math.max(score, 58);
    evidenceRank = Math.max(evidenceRank, 2);
    relationship = `Matches qualified GraphQL symbol ${group.symbol}`;
  }

  if (score >= minimumRelationshipScore) {
    let pathOverlap = 0;
    for (const concept of chunk.pathConcepts) {
      if (symbolWords.has(concept)) {
        pathOverlap += 1;
      }
    }
    score += Math.min(8, pathOverlap * 3);
  }

  return score > 0 ? { group, score, evidenceRank, role, relationship } : undefined;
}

function chunkMatchesGraphqlGroup(
  chunk: ReviewRelationshipChunk,
  group: IndexedRelationshipGroup
): boolean {
  return [...chunk.identifiers, ...chunk.enclosingSymbols, ...chunk.syntaxQualifiedSymbols].some((identifier) =>
    [...group.aliases].some((alias) => codeMatchesGraphqlSymbol(identifier, alias))
  );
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

function strongestMatchingSyntaxRole(
  rolesByKey: ReadonlyMap<string, ReviewSyntaxIdentifierRole>,
  aliases: ReadonlySet<string>
): ReviewSyntaxIdentifierRole | undefined {
  let strongest: ReviewSyntaxIdentifierRole | undefined;

  for (const alias of aliases) {
    const role = rolesByKey.get(alias);

    if (!strongest || (role && syntaxRoleRank(role) < syntaxRoleRank(strongest))) {
      strongest = role ?? strongest;
    }
  }

  return strongest;
}

function normalizeChunkEvidence(chunk: ReviewRelationshipChunk): NormalizedChunkEvidence {
  const syntaxRoles = syntaxRolesByKey(chunk.syntaxIdentifiers);
  const changedSyntaxRoles = syntaxRolesByKey(chunk.changedSyntaxIdentifiers);

  return {
    declarationKeys: normalizedValues(chunk.declarations),
    enclosingKeys: normalizedValues(chunk.enclosingSymbols),
    qualifiedCodeKeys: normalizedValues(chunk.syntaxQualifiedSymbols),
    graphqlKeys: normalizedValues(chunk.graphqlSymbols),
    qualifiedGraphqlKeys: normalizedValues(chunk.graphqlQualifiedSymbols),
    changedIdentifierKeys: normalizedValues(chunk.changedIdentifiers),
    storyWords: storySignalWords(chunk.storySignals),
    syntaxRoles,
    changedSyntaxRoles,
    renames: chunk.renameCandidates.map((rename) => ({
      fromKey: normalizeReviewSymbol(rename.from),
      toKey: normalizeReviewSymbol(rename.to)
    }))
  };
}

function storySignalWords(signals: Iterable<string>): Set<string> {
  const words = new Set<string>();

  for (const signal of signals) {
    for (const word of signal.slice(signal.indexOf(':') + 1).split(':')) {
      words.add(word);
    }
  }

  return words;
}

function syntaxRolesByKey(
  identifiers: readonly ReviewSyntaxIdentifier[]
): Map<string, ReviewSyntaxIdentifierRole> {
  const syntaxRoles = new Map<string, ReviewSyntaxIdentifierRole>();

  for (const identifier of identifiers) {
    for (const value of [identifier.qualifiedName, identifier.name]) {
      const key = normalizeReviewSymbol(value ?? '');
      const current = syntaxRoles.get(key);

      if (key && (!current || syntaxRoleRank(identifier.role) < syntaxRoleRank(current))) {
        syntaxRoles.set(key, identifier.role);
      }
    }
  }

  return syntaxRoles;
}

function syntaxRoleRank(role: ReviewSyntaxIdentifierRole): number {
  return role === 'declaration'
    ? 0
    : role === 'member'
      ? 1
      : role === 'type-reference'
        ? 2
        : role === 'decorator'
          ? 3
          : role === 'call'
            ? 4
            : role === 'reference'
              ? 5
              : 6;
}

function syntaxRoleScore(role: ReviewSyntaxIdentifierRole): number {
  return role === 'declaration'
    ? 120
    : role === 'member'
      ? 115
      : role === 'type-reference'
        ? 80
        : role === 'decorator'
          ? 76
          : role === 'call'
            ? 74
            : role === 'reference'
              ? 70
              : 58;
}

function syntaxRoleRelationship(role: ReviewSyntaxIdentifierRole, symbol: string): string {
  return role === 'declaration'
    ? `Defines ${symbol}`
    : role === 'member'
      ? `Changes member ${symbol}`
      : role === 'type-reference'
        ? `Uses type ${symbol}`
        : role === 'decorator'
          ? `Uses decorator ${symbol}`
          : role === 'call'
            ? `Calls ${symbol}`
            : role === 'import'
              ? `Imports ${symbol}`
              : `References ${symbol}`;
}
