import type { GitReviewPlan, GitReviewTarget } from '@shared/types';

import type { ReviewAnalysisResults, ReviewAnalysisTask } from './reviewAnalysisTasks';
import type { ReviewPatchInput } from './reviewPlan';
import type { ReviewPatchSyntax } from './reviewStructure';
import type { ReviewTypeDefinitionInput, ReviewTypeDefinitionResult } from './reviewTypeDefinition';

/** The part of a `worker_threads` Worker this module uses. */
export type ReviewAnalysisWorker = {
  postMessage: (message: ReviewAnalysisRequest) => void;
  on: {
    (event: 'message', listener: (response: ReviewAnalysisResponse) => void): unknown;
    (event: 'error', listener: (error: Error) => void): unknown;
  };
  terminate: () => Promise<unknown>;
};
export type ReviewAnalysisRequest = { id: number; task: ReviewAnalysisTask };
export type ReviewAnalysisResponse =
  | { id: number; result: ReviewAnalysisResults[ReviewAnalysisTask['kind']] }
  | { id: number; error: string };

type PendingTask = {
  task: ReviewAnalysisTask;
  resolve: (result: ReviewAnalysisResults[ReviewAnalysisTask['kind']]) => void;
  reject: (error: Error) => void;
};

// Parsers and the TypeScript grammar hold tens of megabytes, so an idle worker is stopped.
const IDLE_WORKER_LIFETIME_MS = 2 * 60_000;

let createWorker: (() => ReviewAnalysisWorker) | undefined;
let worker: ReviewAnalysisWorker | undefined;
let hasAnswered = false;
let nextTaskId = 0;
let idleTimer: NodeJS.Timeout | undefined;
const pendingTasks = new Map<number, PendingTask>();

/**
 * Review analysis parses every changed file and can take seconds, so the app runs it on a worker.
 * Without a factory, as in tests and benchmarks, tasks run in the calling thread.
 */
export function setReviewAnalysisWorkerFactory(factory: (() => ReviewAnalysisWorker) | undefined): void {
  stopWorker();
  createWorker = factory;
}

export async function analyzeReviewPlan(
  repoPath: string,
  target: GitReviewTarget,
  patches: ReviewPatchInput[]
): Promise<GitReviewPlan> {
  return await runTask({ kind: 'plan', repoPath, target, patches }) as GitReviewPlan;
}

export async function analyzeReviewSyntax(
  repoPath: string,
  patch: ReviewPatchInput
): Promise<ReviewPatchSyntax | undefined> {
  return await runTask({ kind: 'syntax', repoPath, patch }) as ReviewPatchSyntax | undefined;
}

/** Type checks the project around a symbol, which takes a second or more in a large one. */
export async function findReviewTypeDefinition(
  input: ReviewTypeDefinitionInput
): Promise<ReviewTypeDefinitionResult | undefined> {
  return await runTask({ kind: 'type-definition', input }) as ReviewTypeDefinitionResult | undefined;
}

/** Forgets parsed documents, for one repository or for all of them. */
export function clearReviewAnalysisCache(repoPath?: string): void {
  // Without a worker there is nothing to forget: it starts with an empty cache.
  if (worker) void runTask({ kind: 'clear-cache', repoPath }).catch(() => undefined);
}

function runTask(task: ReviewAnalysisTask): Promise<ReviewAnalysisResults[ReviewAnalysisTask['kind']]> {
  const activeWorker = worker ?? startWorker();

  if (!activeWorker) return runInCallingThread(task);

  clearTimeout(idleTimer);
  const id = nextTaskId;
  nextTaskId += 1;

  return new Promise((resolve, reject) => {
    pendingTasks.set(id, { task, resolve, reject });
    activeWorker.postMessage({ id, task });
  });
}

async function runInCallingThread(
  task: ReviewAnalysisTask
): Promise<ReviewAnalysisResults[ReviewAnalysisTask['kind']]> {
  const { runReviewAnalysisTask } = await import('./reviewAnalysisTasks');
  return runReviewAnalysisTask(task);
}

function startWorker(): ReviewAnalysisWorker | undefined {
  if (!createWorker) return undefined;

  try {
    const started = createWorker();
    hasAnswered = false;
    started.on('message', (response) => handleResponse(started, response));
    started.on('error', (error) => handleWorkerFailure(started, error));
    worker = started;
  } catch (error) {
    console.warn('Review analysis runs without a worker:', error);
    createWorker = undefined;
  }

  return worker;
}

function handleResponse(source: ReviewAnalysisWorker, response: ReviewAnalysisResponse): void {
  if (source !== worker) return;

  hasAnswered = true;
  const pending = pendingTasks.get(response.id);
  pendingTasks.delete(response.id);

  if (pendingTasks.size === 0) {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(stopWorker, IDLE_WORKER_LIFETIME_MS);
    idleTimer.unref();
  }

  if ('error' in response) pending?.reject(new Error(response.error));
  else pending?.resolve(response.result);
}

function handleWorkerFailure(source: ReviewAnalysisWorker, error: Error): void {
  if (source !== worker) return;

  const tasks = [...pendingTasks.values()];
  const failedToStart = !hasAnswered && !isOutOfMemory(error);
  pendingTasks.clear();
  stopWorker();

  if (failedToStart) {
    console.warn('Review analysis runs without a worker:', error);
    createWorker = undefined;
    for (const { task, resolve, reject } of tasks) runInCallingThread(task).then(resolve, reject);
    return;
  }

  // Repeating a task that brought down the worker could bring down the app.
  for (const { reject } of tasks) reject(new Error(`Review analysis stopped: ${error.message}`));
}

function stopWorker(): void {
  clearTimeout(idleTimer);
  const stopped = worker;
  worker = undefined;
  void stopped?.terminate();
}

function isOutOfMemory(error: Error): boolean {
  return (error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY';
}
