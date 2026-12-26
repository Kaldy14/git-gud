import { randomUUID } from 'node:crypto';

import type { RepoTab } from '@shared/types';

type FetchRepository = Pick<RepoTab, 'path' | 'commonDir' | 'assignedProfileId'>;
type FetchResult = 'succeeded' | 'skipped';

type AutoFetchDependencies = {
  lastFetchedAt: (commonDir: string) => string | undefined;
  fetch: (repository: FetchRepository, operationId: string) => Promise<FetchResult>;
  cancel: (operationId: string) => void;
};

type FetchAttempt = { completedAt: number; failures: number };
type ActiveFetch = {
  commonDir: string;
  startedAt: number;
  repoPath: string;
  assignedProfileId?: string;
  operationId: string;
  cancelled: boolean;
  done: Promise<void>;
};

// A repository that is far behind may download for many minutes. Once a fetch has
// run this long, one more may run beside it so the other repositories stay current.
const LONG_FETCH_MS = 60_000;
const MAX_ACTIVE_FETCHES = 2;

// Main-process timers keep running when the renderer is hidden or on a dashboard.
// Normally one fetch runs at a time, across all repositories and worktrees.
export class RepositoryAutoFetch {
  private repositories = new Map<string, FetchRepository>();
  private readonly attempts = new Map<string, FetchAttempt>();
  private readonly foreground = new Map<string, number>();
  private intervalMs = 0;
  private timer?: NodeJS.Timeout;
  private readonly active = new Map<string, ActiveFetch>();
  private stopped = false;

  constructor(private readonly dependencies: AutoFetchDependencies) {}

  sync(repositories: readonly FetchRepository[], intervalMinutes: number): void {
    this.repositories = new Map();
    for (const repository of repositories) {
      if (!this.repositories.has(repository.commonDir)) {
        this.repositories.set(repository.commonDir, repository);
      }
    }
    this.intervalMs = Math.max(0, intervalMinutes) * 60_000;
    for (const commonDir of this.attempts.keys()) {
      if (!this.repositories.has(commonDir)) this.attempts.delete(commonDir);
    }
    for (const fetch of this.active.values()) {
      if (this.intervalMs === 0 || !repositories.some(
        (repository) => repository.path === fetch.repoPath && repository.assignedProfileId === fetch.assignedProfileId
      )) {
        this.cancel(fetch);
      }
    }
    this.arm();
  }

  async runForeground<T>(commonDir: string, task: () => Promise<T>): Promise<T> {
    this.foreground.set(commonDir, (this.foreground.get(commonDir) ?? 0) + 1);
    try {
      const fetch = this.active.get(commonDir);
      if (fetch) {
        this.cancel(fetch);
        // Wait for Git to exit and release its locks before changing the repository.
        await fetch.done;
      }
      return await task();
    } finally {
      const remaining = (this.foreground.get(commonDir) ?? 1) - 1;
      if (remaining > 0) this.foreground.set(commonDir, remaining);
      else this.foreground.delete(commonDir);
      this.arm();
    }
  }

  stop(): void {
    this.stopped = true;
    this.clearTimer();
    for (const fetch of this.active.values()) this.cancel(fetch);
  }

  private cancel(fetch: ActiveFetch): void {
    if (fetch.cancelled) return;
    fetch.cancelled = true;
    this.dependencies.cancel(fetch.operationId);
  }

  /** When another fetch may start: now, once the running one counts as long, or never. */
  private nextSlotAt(): number {
    if (this.active.size >= MAX_ACTIVE_FETCHES) return Number.POSITIVE_INFINITY;
    return Math.max(0, ...[...this.active.values()].map((fetch) => fetch.startedAt + LONG_FETCH_MS));
  }

  private canFetch(commonDir: string): boolean {
    return !this.foreground.has(commonDir) && !this.active.has(commonDir);
  }

  private dueAt(commonDir: string): number {
    const attempt = this.attempts.get(commonDir);
    const lastFetchedAt = Date.parse(this.dependencies.lastFetchedAt(commonDir) ?? '');
    const retryDelay = attempt?.failures
      ? Math.max(this.intervalMs, Math.min(15 * 60_000, this.intervalMs * 2 ** Math.min(attempt.failures - 1, 10)))
      : this.intervalMs;
    return Math.max(
      Number.isNaN(lastFetchedAt) ? 0 : lastFetchedAt + this.intervalMs,
      attempt ? attempt.completedAt + retryDelay : 0
    );
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private arm(): void {
    this.clearTimer();
    if (this.stopped || this.intervalMs === 0) return;
    let nextDueAt = Number.POSITIVE_INFINITY;
    for (const commonDir of this.repositories.keys()) {
      if (this.canFetch(commonDir)) {
        nextDueAt = Math.min(nextDueAt, this.dueAt(commonDir));
      }
    }
    nextDueAt = Math.max(nextDueAt, this.nextSlotAt());
    if (!Number.isFinite(nextDueAt)) return;
    // Recheck distant timestamps without overflowing Node's timer range.
    const delay = Math.min(60 * 60_000, Math.max(1000, nextDueAt - Date.now()));
    this.timer = setTimeout(() => this.tick(), delay);
    this.timer.unref();
  }

  private tick(): void {
    this.timer = undefined;
    if (this.stopped || this.intervalMs === 0) return;
    if (this.nextSlotAt() > Date.now()) {
      this.arm();
      return;
    }
    // Serve the most overdue repository, not the first due tab. Otherwise a
    // slow round can make earlier tabs due again and starve the later ones.
    let repository: FetchRepository | undefined;
    let earliestDueAt = Number.POSITIVE_INFINITY;
    const now = Date.now();
    for (const candidate of this.repositories.values()) {
      if (!this.canFetch(candidate.commonDir)) continue;
      const dueAt = this.dueAt(candidate.commonDir);
      if (dueAt <= now && dueAt < earliestDueAt) {
        repository = candidate;
        earliestDueAt = dueAt;
      }
    }
    if (!repository) {
      this.arm();
      return;
    }
    const fetch: ActiveFetch = {
      commonDir: repository.commonDir,
      startedAt: Date.now(),
      repoPath: repository.path,
      assignedProfileId: repository.assignedProfileId,
      operationId: randomUUID(),
      cancelled: false,
      done: Promise.resolve()
    };
    this.active.set(fetch.commonDir, fetch);
    // Install the active fetch before invoking dependencies, so an arriving user
    // action can cancel even a fetch still waiting for a Git transaction.
    fetch.done = Promise.resolve().then(async () => {
      let failed = false;
      try {
        if (!fetch.cancelled) await this.dependencies.fetch(repository, fetch.operationId);
      } catch {
        failed = !fetch.cancelled;
      } finally {
        if (this.repositories.has(repository.commonDir)) {
          this.attempts.set(repository.commonDir, {
            completedAt: Date.now(),
            failures: failed ? (this.attempts.get(repository.commonDir)?.failures ?? 0) + 1 : 0
          });
        }
        this.active.delete(fetch.commonDir);
        this.arm();
      }
    });
    this.arm();
  }
}
