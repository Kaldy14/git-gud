import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analyzeReviewPlan,
  clearReviewAnalysisCache,
  setReviewAnalysisWorkerFactory,
  type ReviewAnalysisRequest,
  type ReviewAnalysisResponse,
  type ReviewAnalysisWorker
} from './reviewAnalysis';
import { runReviewAnalysisTask } from './reviewAnalysisTasks';
import { createReviewFileContexts, type ReviewPatchInput } from './reviewPlan';
import { attachReviewSyntax } from './reviewSyntaxAttachment';

const target = { kind: 'commit', sha: 'abc' } as const;
const patch: ReviewPatchInput = {
  path: 'src/one.ts',
  status: 'added',
  source: 'commit',
  diff: {
    repoPath: '/repo', path: 'src/one.ts', mode: 'commit', isBinary: false, loadedAt: '',
    patch: 'diff --git a/src/one.ts b/src/one.ts\n--- /dev/null\n+++ b/src/one.ts\n@@ -0,0 +1 @@\n+export const one = 1;\n'
  },
  fileContext: { oldContents: '', newContents: 'export const one = 1;\n' }
};

/** Behaves like a worker thread: messages are copied and answered later. */
class FakeWorker implements ReviewAnalysisWorker {
  readonly requests: ReviewAnalysisRequest[] = [];
  readonly terminate = vi.fn(async () => 0);
  private onMessage: (response: ReviewAnalysisResponse) => void = () => undefined;
  private onError: (error: Error) => void = () => undefined;

  constructor(private readonly answers = true) {}

  readonly on: ReviewAnalysisWorker['on'] = (event: string, listener: unknown): void => {
    if (event === 'message') this.onMessage = listener as typeof this.onMessage;
    else this.onError = listener as typeof this.onError;
  };

  postMessage(request: ReviewAnalysisRequest): void {
    this.requests.push(structuredClone(request));
    if (!this.answers) return;
    void runReviewAnalysisTask(structuredClone(request.task)).then((result) =>
      this.onMessage(structuredClone({ id: request.id, result })));
  }

  answer(response: ReviewAnalysisResponse): void {
    this.onMessage(response);
  }

  fail(error: Error): void {
    this.onError(error);
  }
}

describe('review analysis worker', () => {
  afterEach(() => {
    setReviewAnalysisWorkerFactory(undefined);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns the same plan from a worker and from the calling thread', async () => {
    const direct = await analyzeReviewPlan('/repo', target, [patch]);
    const worker = new FakeWorker();
    setReviewAnalysisWorkerFactory(() => worker);
    const threaded = await analyzeReviewPlan('/repo', target, [patch]);

    expect(worker.requests).toHaveLength(1);
    expect(threaded.units).toHaveLength(1);
    expect(threaded.fileContexts[0]?.syntax?.language).toBe('typescript');
    expect({ ...threaded, loadedAt: '' }).toEqual({ ...direct, loadedAt: '' });
  });

  it('answers overlapping requests by id and reports a failed task', async () => {
    const worker = new FakeWorker(false);
    setReviewAnalysisWorkerFactory(() => worker);
    const first = analyzeReviewPlan('/repo', target, []);
    const second = analyzeReviewPlan('/repo', target, []);
    const [firstId, secondId] = worker.requests.map(({ id }) => id);
    const plan = await runReviewAnalysisTask({ kind: 'plan', repoPath: '/second', target, patches: [] });

    worker.answer({ id: secondId!, result: plan });
    worker.answer({ id: firstId!, error: 'Could not group the review.' });
    await expect(second).resolves.toMatchObject({ repoPath: '/second' });
    await expect(first).rejects.toThrow('Could not group the review.');
  });

  it('runs in the calling thread when the worker cannot start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const worker = new FakeWorker(false);
    const factory = vi.fn(() => worker);
    setReviewAnalysisWorkerFactory(factory);
    const plan = analyzeReviewPlan('/repo', target, [patch]);
    worker.fail(new Error('Cannot find module'));

    await expect(plan).resolves.toMatchObject({ repoPath: '/repo' });
    await expect(analyzeReviewPlan('/repo', target, [patch])).resolves.toMatchObject({ repoPath: '/repo' });
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a task that brought down a working worker, and starts a new one next time', async () => {
    const workers = [new FakeWorker(false), new FakeWorker()];
    const factory = vi.fn(() => workers[factory.mock.calls.length - 1]!);
    setReviewAnalysisWorkerFactory(factory);
    const warmUp = analyzeReviewPlan('/repo', target, []);
    workers[0]!.answer({
      id: workers[0]!.requests[0]!.id,
      result: await runReviewAnalysisTask({ kind: 'plan', repoPath: '/repo', target, patches: [] })
    });
    await warmUp;
    const crashed = analyzeReviewPlan('/repo', target, [patch]);
    workers[0]!.fail(new Error('Worker terminated'));

    await expect(crashed).rejects.toThrow('Review analysis stopped: Worker terminated');
    await expect(analyzeReviewPlan('/repo', target, [patch])).resolves.toMatchObject({ repoPath: '/repo' });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('stops an idle worker and never starts one only to clear its cache', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const worker = new FakeWorker();
    const factory = vi.fn(() => worker);
    setReviewAnalysisWorkerFactory(factory);
    clearReviewAnalysisCache('/repo');
    expect(factory).not.toHaveBeenCalled();

    await analyzeReviewPlan('/repo', target, [patch]);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3 * 60_000);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

describe('review file contexts', () => {
  it('match the contexts of a full plan, with their syntax', async () => {
    const plan = await analyzeReviewPlan('/repo', target, [patch]);

    expect(createReviewFileContexts(await attachReviewSyntax('/repo', patch))).toEqual(plan.fileContexts);
    expect(createReviewFileContexts({ ...patch, fileContext: undefined })).toEqual([]);
  });
});
