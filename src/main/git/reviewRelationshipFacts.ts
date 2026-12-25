const ignoredIdentifiers = new Set([
  'async',
  'await',
  'boolean',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'data',
  'continue',
  'default',
  'delete',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'float',
  'for',
  'from',
  'function',
  'field',
  'fields',
  'if',
  'implements',
  'import',
  'interface',
  'item',
  'items',
  'name',
  'int',
  'let',
  'new',
  'null',
  'number',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'static',
  'string',
  'struct',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield'
]);

const ignoredPathConcepts = new Set([
  'api',
  'app',
  'apps',
  'component',
  'components',
  'dto',
  'file',
  'files',
  'generated',
  'graphql',
  'gql',
  'index',
  'input',
  'lib',
  'model',
  'models',
  'module',
  'package',
  'packages',
  'repository',
  'resolver',
  'route',
  'routes',
  'schema',
  'service',
  'spec',
  'src',
  'test',
  'tests',
  'type',
  'types',
  'util',
  'utils'
]);

const graphqlWrapperWords = new Set([
  'args',
  'document',
  'fields',
  'fragment',
  'input',
  'key',
  'mutation',
  'output',
  'query',
  'resolver',
  'subscription',
  'type'
]);

const ignoredStorySignalWords = new Set([
  ...ignoredIdentifiers,
  'array',
  'async',
  'boolean',
  'class',
  'const',
  'date',
  'error',
  'event',
  'export',
  'false',
  'function',
  'id',
  'import',
  'interface',
  'null',
  'number',
  'object',
  'return',
  'schema',
  'state',
  'status',
  'string',
  'true',
  'type',
  'undefined',
  'value',
  'values',
  'void'
]);

export type ReviewRenameCandidate = {
  from: string;
  to: string;
  score: number;
};

export function extractReviewIdentifiers(value: string): Set<string> {
  const identifiers = new Set<string>();

  for (const match of value.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
    const identifier = match[0];

    if (identifier.length >= 3 && !ignoredIdentifiers.has(identifier.toLowerCase())) {
      identifiers.add(identifier);
    }
  }

  return identifiers;
}

export function extractReviewStorySignals(value: string): Set<string> {
  const signals = new Set<string>();

  for (const line of value.split('\n')) {
    for (const match of line.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
      const words = reviewSymbolWords(match[0]).filter(isStorySignalWord);
      addStorySignals(signals, words);
    }

    for (const match of line.matchAll(/[A-Za-z_$][\w$]*(?:[.:-][A-Za-z\d_$]+)+/g)) {
      addDelimitedStorySignals(signals, match[0]);
    }
  }

  return signals;
}

export function extractStructuredLiteralStorySignals(value: string): Set<string> {
  const signals = new Set<string>();

  for (const literal of value.matchAll(/["'`]([^"'`]*)["'`]/g)) {
    for (const token of literal[1]?.matchAll(/[A-Za-z_$][\w$]*(?:[.:-][A-Za-z\d_$]+)*/g) ?? []) {
      if (/[_:.-]/u.test(token[0])) {
        addDelimitedStorySignals(signals, token[0]);
      }
    }
  }

  return signals;
}

type PreparedRenameIdentifier = {
  raw: string;
  key: string;
  words: readonly string[];
  wordSet: ReadonlySet<string>;
};

export function extractReviewRenameCandidates(
  deletedIdentifiers: ReadonlySet<string>,
  addedIdentifiers: ReadonlySet<string>
): ReviewRenameCandidate[] {
  if (deletedIdentifiers.size === 0 || addedIdentifiers.size === 0) {
    return [];
  }

  const preparedAdded: PreparedRenameIdentifier[] = [];
  const addedByWord = new Map<string, PreparedRenameIdentifier[]>();

  for (const raw of addedIdentifiers) {
    const words = cachedReviewSymbolWords(raw);
    if (words.length === 0) continue;
    const key = words.join(':');
    const wordSet = new Set(words);
    const entry: PreparedRenameIdentifier = { raw, key, words, wordSet };
    preparedAdded.push(entry);
    for (const word of wordSet) {
      const bucket = addedByWord.get(word);
      if (bucket) {
        bucket.push(entry);
      } else {
        addedByWord.set(word, [entry]);
      }
    }
  }

  const candidates: ReviewRenameCandidate[] = [];

  for (const from of deletedIdentifiers) {
    const fromWords = cachedReviewSymbolWords(from);
    if (fromWords.length === 0) continue;
    const fromKey = fromWords.join(':');
    const fromWordSet = new Set(fromWords);

    // score >= 0.5 mathematically requires sharing at least one word (since max without shared words is 0.1).
    const matchedAdded = new Set<PreparedRenameIdentifier>();
    for (const word of fromWordSet) {
      const bucket = addedByWord.get(word);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i += 1) {
        matchedAdded.add(bucket[i]!);
      }
    }

    const fromLast = fromWords[fromWords.length - 1];
    for (const target of matchedAdded) {
      if (fromKey === target.key) {
        continue;
      }

      if (
        fromWords.length > 1 &&
        target.words.length > 1 &&
        fromLast !== target.words[target.words.length - 1] &&
        !isSymbolWordExtension(fromWords, target.words)
      ) {
        continue;
      }

      const score = reviewSymbolSimilarityFromWords(fromWords, fromWordSet, target.words, target.wordSet);

      if (score >= 0.5) {
        candidates.push({ from, to: target.raw, score });
      }
    }
  }

  return candidates.sort((left, right) =>
    right.score - left.score ||
    right.from.length + right.to.length - (left.from.length + left.to.length) ||
    left.from.localeCompare(right.from) ||
    left.to.localeCompare(right.to)
  );
}

function isSymbolWordExtension(left: readonly string[], right: readonly string[]): boolean {
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;

  if (shorter.length >= longer.length) {
    return false;
  }

  for (let index = 0; index < shorter.length; index += 1) {
    if (shorter[index] !== longer[index]) {
      return false;
    }
  }

  return true;
}

type ReviewSymbolParts = { words: readonly string[]; key: string };

// Grouping visits every symbol many times. A cache smaller than the review's symbols empties itself on each pass.
const MAX_SYMBOL_PARTS_CACHE = 262_144;
const symbolPartsCache = new Map<string, ReviewSymbolParts>();

function reviewSymbolParts(value: string): ReviewSymbolParts {
  const cached = symbolPartsCache.get(value);
  if (cached !== undefined) {
    return cached;
  }
  const words = value
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z\d]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (symbolPartsCache.size >= MAX_SYMBOL_PARTS_CACHE) {
    symbolPartsCache.clear();
  }
  const parts = { words, key: words.join(':') };
  symbolPartsCache.set(value, parts);
  return parts;
}

function cachedReviewSymbolWords(value: string): readonly string[] {
  return reviewSymbolParts(value).words;
}

export function normalizeReviewSymbol(value: string): string {
  return reviewSymbolParts(value).key;
}

export function reviewSymbolWords(value: string): string[] {
  return [...cachedReviewSymbolWords(value)];
}

function reviewSymbolSimilarityFromWords(
  leftWords: readonly string[],
  leftSet: ReadonlySet<string>,
  rightWords: readonly string[],
  rightSet: ReadonlySet<string>
): number {
  let sharedCount = 0;
  const [smaller, larger] = leftSet.size <= rightSet.size ? [leftSet, rightSet] : [rightSet, leftSet];
  for (const word of smaller) {
    if (larger.has(word)) {
      sharedCount += 1;
    }
  }
  const longestSize = Math.max(leftSet.size, rightSet.size);
  const shortestSize = Math.min(leftSet.size, rightSet.size);
  const coverage = sharedCount / longestSize;
  const containment = sharedCount / shortestSize;
  const sameFirst = leftWords[0] === rightWords[0];
  const sameLast = leftWords[leftWords.length - 1] === rightWords[rightWords.length - 1];

  return Math.min(1, coverage * 0.7 + containment * 0.2 + (sameFirst ? 0.05 : 0) + (sameLast ? 0.05 : 0));
}

export function reviewSymbolSimilarity(left: string, right: string): number {
  const leftWords = cachedReviewSymbolWords(left);
  const rightWords = cachedReviewSymbolWords(right);

  if (leftWords.length === 0 || rightWords.length === 0) {
    return 0;
  }

  return reviewSymbolSimilarityFromWords(leftWords, new Set(leftWords), rightWords, new Set(rightWords));
}

export function codeMatchesGraphqlSymbol(codeSymbol: string, graphqlSymbol: string): boolean {
  const codeWords = cachedReviewSymbolWords(codeSymbol);
  const graphqlWords = cachedReviewSymbolWords(graphqlSymbol);
  const graphqlJoined = graphqlWords.join('');

  if (codeWords.join('') === graphqlJoined) {
    return true;
  }

  if (graphqlJoined.length < 6 || graphqlWords.length > codeWords.length) {
    return false;
  }

  for (let start = 0; start <= codeWords.length - graphqlWords.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < graphqlWords.length; offset += 1) {
      if (codeWords[start + offset] !== graphqlWords[offset]) {
        matched = false;
        break;
      }
    }
    if (!matched) {
      continue;
    }

    const extraCount = codeWords.length - graphqlWords.length;
    if (extraCount <= 1) {
      return true;
    }
    let allWrappers = true;
    for (let i = 0; i < start; i += 1) {
      if (!graphqlWrapperWords.has(codeWords[i]!)) {
        allWrappers = false;
        break;
      }
    }
    if (allWrappers) {
      for (let i = start + graphqlWords.length; i < codeWords.length; i += 1) {
        if (!graphqlWrapperWords.has(codeWords[i]!)) {
          allWrappers = false;
          break;
        }
      }
    }
    if (allWrappers) {
      return true;
    }
  }

  return false;
}

export function extractReviewPathConcepts(filePath: string): Set<string> {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const withoutExtension = normalizedPath.replace(/\.[^./]+$/, '');
  const concepts = new Set<string>();

  for (const word of reviewSymbolWords(withoutExtension)) {
    if (word.length >= 3 && !ignoredPathConcepts.has(word)) {
      concepts.add(word);
    }
  }

  return concepts;
}

function addStorySignals(signals: Set<string>, words: string[]): void {
  const distinctWords = [...new Set(words)];

  if (distinctWords.length === 1) {
    const word = distinctWords[0]!;

    if (word.length >= 5) {
      signals.add(`word:${word}`);
    }
    return;
  }

  if (distinctWords.length >= 2) {
    signals.add(`exact:${distinctWords.join(':')}`);
    addStoryWordPairs(signals, distinctWords);

    for (const word of distinctWords) {
      if (word.length >= 5) {
        signals.add(`word:${word}`);
      }
    }
  }
}

function addDelimitedStorySignals(signals: Set<string>, value: string): void {
  const words = reviewSymbolWords(value);
  addStorySignals(signals, words.filter(isStorySignalWord));

  if (
    value.includes('-') &&
    words.length >= 2 &&
    words[0]?.length === 1 &&
    words.slice(1).every(isStorySignalWord)
  ) {
    signals.add(`exact:${words.join(':')}`);
    addStoryWordPairs(signals, words);
  }
}

function addStoryWordPairs(signals: Set<string>, words: string[]): void {
  for (let leftIndex = 0; leftIndex < words.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < words.length; rightIndex += 1) {
      const left = words[leftIndex]!;
      const right = words[rightIndex]!;

      if (left !== right) {
        signals.add(`pair:${[left, right].sort().join(':')}`);
      }
    }
  }
}

function isStorySignalWord(word: string): boolean {
  return word.length >= 2 &&
    !/^\d+$/u.test(word) &&
    !ignoredStorySignalWords.has(word);
}
