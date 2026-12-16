import type { GitReviewChunk, GitReviewPlan } from '@shared/types';
import { reviewGuidePatchLines } from '@shared/reviewGuide';

export type ReviewCheckpoint = {
  version: 1;
  baseSha: string;
  headSha: string;
  savedAt: string;
  chunks: Array<Pick<GitReviewChunk, 'id' | 'path' | 'patch'> & { unitId: string; seen: boolean }>;
  position?: { chunkId: string; path: string; offset: number };
};

const STORAGE_KEY = 'git-gud:pr-review-checkpoints:v1';
const MAX_CHECKPOINT_CHARS = 750_000;
const MAX_STORE_CHARS = 2_000_000;

type CheckpointStoreCache = {
  raw: string | null;
  entries: Record<string, ReviewCheckpoint>;
  serializedByKey: Record<string, string>;
};

const checkpointStoreCache = new WeakMap<Pick<Storage, 'getItem'>, CheckpointStoreCache>();

// Preserve signs, whitespace and context. Only hunk coordinates may differ.
// The grouping ID is deliberately excluded: grouping can change between visits.
export function reviewChangeKey(chunk: Pick<GitReviewChunk, 'path' | 'patch'>): string {
  const lines = chunk.patch.split('\n');
  const first = lines.findIndex((line) => line.startsWith('@@'));
  if (first < 0) {
    return JSON.stringify([chunk.path, '']);
  }

  const normalized: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith('index ')) continue;
    normalized.push(
      line.startsWith('@@ ')
        ? line.replace(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/, '@@')
        : line
    );
  }
  return JSON.stringify([chunk.path, normalized.join('\n')]);
}

export function changedReviewLines(chunk: Pick<GitReviewChunk, 'patch'>): string[] {
  const patchLines = reviewGuidePatchLines(chunk.patch);
  const changed: string[] = [];
  for (let i = 0; i < patchLines.length; i += 1) {
    const line = patchLines[i]!;
    if (line.text.startsWith('+')) {
      changed.push(`right:${line.right}`);
    } else if (line.text.startsWith('-')) {
      changed.push(`left:${line.left}`);
    }
  }
  return changed;
}

export function compareReviewCheckpoint(plan: GitReviewPlan, baseSha: string, checkpoint?: ReviewCheckpoint) {
  const hiddenIds = new Set<string>();
  if (!checkpoint) return { hiddenIds, previousChanges: [], matchingIds: hiddenIds };
  const before = new Map<string, ReviewCheckpoint['chunks']>();
  const checkpointKeys = new Array<string>(checkpoint.chunks.length);
  for (let i = 0; i < checkpoint.chunks.length; i += 1) {
    const chunk = checkpoint.chunks[i]!;
    const key = reviewChangeKey(chunk);
    checkpointKeys[i] = key;
    const bucket = before.get(key);
    if (bucket) bucket.push(chunk);
    else before.set(key, [chunk]);
  }
  const currentKeyByChunk = new Map<GitReviewChunk, string>();
  const counts = new Map<string, number>();
  for (const unit of plan.units) {
    for (const chunk of unit.chunks) {
      const key = reviewChangeKey(chunk);
      currentKeyByChunk.set(chunk, key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const previousChanges: ReviewCheckpoint['chunks'] = [];
  for (let i = 0; i < checkpoint.chunks.length; i += 1) {
    if (!counts.has(checkpointKeys[i]!)) {
      previousChanges.push(checkpoint.chunks[i]!);
    }
  }
  const matchingIds = new Set<string>();
  // A changed comparison base invalidates the old review even if a patch happens to match.
  if (baseSha !== checkpoint.baseSha) return { hiddenIds, previousChanges, matchingIds };
  const changedOldUnits = new Set(previousChanges.map((chunk) => chunk.unitId));
  for (const unit of plan.units) {
    const relatedChange = unit.chunks.some((chunk) => {
      const matches = before.get(currentKeyByChunk.get(chunk)!);
      return !matches || matches.some((match) => changedOldUnits.has(match.unitId));
    });
    for (const chunk of unit.chunks) {
      const key = currentKeyByChunk.get(chunk)!;
      const matches = before.get(key);
      if (!chunk.omittedReason && chunk.patch.includes('@@') && counts.get(key) === 1 &&
        matches?.length === 1 && matches[0].seen) {
        matchingIds.add(chunk.id);
        // Revisit directly related chunks when their block changes. This is deliberately conservative.
        if (!relatedChange) hiddenIds.add(chunk.id);
      }
    }
  }
  return { hiddenIds, previousChanges, matchingIds };
}

export function checkpointCoverage(
  chunks: readonly GitReviewChunk[],
  seen: ReadonlyMap<string, ReadonlySet<string>>,
  precomputedLines?: ReadonlyMap<string, readonly string[]>
) {
  let total = 0;
  let viewed = 0;
  for (const chunk of chunks) {
    const lines = precomputedLines?.get(chunk.id) ?? changedReviewLines(chunk);
    // Unpreviewable changes cannot count as read and must not make an empty review reach 50%.
    total += Math.max(1, lines.length);
    const chunkSeen = seen.get(chunk.id);
    if (chunkSeen && chunkSeen.size > 0) {
      for (let i = 0; i < lines.length; i += 1) {
        if (chunkSeen.has(lines[i]!)) viewed += 1;
      }
    }
  }
  return { total, viewed, eligible: total > 0 && viewed >= total / 2 };
}

function validCheckpoint(value: unknown): value is ReviewCheckpoint {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || typeof record.baseSha !== 'string' || typeof record.headSha !== 'string' ||
    typeof record.savedAt !== 'string' || !Number.isFinite(Date.parse(record.savedAt)) ||
    !Array.isArray(record.chunks) || record.chunks.length > 10_000) return false;
  if (!record.chunks.every((chunk: unknown) => {
    if (!chunk || typeof chunk !== 'object') return false;
    const row = chunk as Record<string, unknown>;
    return ['id', 'path', 'patch', 'unitId'].every((key) => typeof row[key] === 'string') && typeof row.seen === 'boolean';
  })) return false;
  if (record.position !== undefined) {
    if (!record.position || typeof record.position !== 'object') return false;
    const position = record.position as Record<string, unknown>;
    if (typeof position.chunkId !== 'string' || typeof position.path !== 'string' ||
      typeof position.offset !== 'number' || !Number.isFinite(position.offset)) return false;
  }
  return true;
}

function readCheckpointStore(storage: Pick<Storage, 'getItem'>): CheckpointStoreCache {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const cached = checkpointStoreCache.get(storage);
    if (cached && cached.raw === raw) {
      return cached;
    }

    if (!raw || raw.length > MAX_STORE_CHARS) {
      const empty: CheckpointStoreCache = { raw, entries: {}, serializedByKey: {} };
      checkpointStoreCache.set(storage, empty);
      return empty;
    }

    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      const empty: CheckpointStoreCache = { raw, entries: {}, serializedByKey: {} };
      checkpointStoreCache.set(storage, empty);
      return empty;
    }

    const entries: Record<string, ReviewCheckpoint> = {};
    for (const [entryKey, entryValue] of Object.entries(value)) {
      if (validCheckpoint(entryValue)) {
        entries[entryKey] = entryValue;
      }
    }

    const next: CheckpointStoreCache = { raw, entries, serializedByKey: {} };
    checkpointStoreCache.set(storage, next);
    return next;
  } catch {
    return { raw: null, entries: {}, serializedByKey: {} };
  }
}

export function loadReviewCheckpoint(storage: Pick<Storage, 'getItem'>, key: string): ReviewCheckpoint | undefined {
  return readCheckpointStore(storage).entries[key];
}

export function saveReviewCheckpoint(storage: Pick<Storage, 'getItem' | 'setItem'>, key: string, checkpoint?: ReviewCheckpoint): boolean {
  try {
    const store = readCheckpointStore(storage);
    const entries: Record<string, ReviewCheckpoint> = { ...store.entries };
    const serializedByKey: Record<string, string> = { ...store.serializedByKey };
    delete entries[key];
    delete serializedByKey[key];
    if (checkpoint) {
      const serializedCheckpoint = JSON.stringify(checkpoint);
      if (serializedCheckpoint.length > MAX_CHECKPOINT_CHARS) return false;
      entries[key] = checkpoint;
      serializedByKey[key] = serializedCheckpoint;
    }
    const ordered = Object.entries(entries).sort((a, b) => b[1].savedAt.localeCompare(a[1].savedAt));
    if (ordered.length > 20) {
      ordered.length = 20;
    }

    // Assemble the JSON object from cached per-entry serializations so untouched
    // PR checkpoints are not re-stringified on every save.
    const serializedPairs: Array<{ key: string; checkpoint: ReviewCheckpoint; jsonKey: string; jsonValue: string; pairChars: number }> = [];
    let totalChars = 2; // "{}"
    for (const [entryKey, entryValue] of ordered) {
      const jsonKey = JSON.stringify(entryKey);
      let jsonValue = serializedByKey[entryKey];
      if (jsonValue === undefined) {
        jsonValue = JSON.stringify(entryValue);
        serializedByKey[entryKey] = jsonValue;
      }
      const pairChars = jsonKey.length + 1 + jsonValue.length;
      serializedPairs.push({ key: entryKey, checkpoint: entryValue, jsonKey, jsonValue, pairChars });
      totalChars += pairChars + (serializedPairs.length > 1 ? 1 : 0);
    }

    while (serializedPairs.length > 0 && totalChars > MAX_STORE_CHARS) {
      const removed = serializedPairs.pop()!;
      totalChars -= removed.pairChars + (serializedPairs.length > 0 ? 1 : 0);
    }

    const nextEntries: Record<string, ReviewCheckpoint> = {};
    const nextSerializedByKey: Record<string, string> = {};
    const parts = new Array<string>(serializedPairs.length);
    for (let i = 0; i < serializedPairs.length; i += 1) {
      const item = serializedPairs[i]!;
      nextEntries[item.key] = item.checkpoint;
      nextSerializedByKey[item.key] = item.jsonValue;
      parts[i] = `${item.jsonKey}:${item.jsonValue}`;
    }

    const serialized = `{${parts.join(',')}}`;
    storage.setItem(STORAGE_KEY, serialized);
    checkpointStoreCache.set(storage, {
      raw: serialized,
      entries: nextEntries,
      serializedByKey: nextSerializedByKey
    });
    return true;
  } catch { return false; }
}
