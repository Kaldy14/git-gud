import { parentPort } from 'node:worker_threads';

import type { ReviewAnalysisRequest, ReviewAnalysisResponse } from './reviewAnalysis';
import { runReviewAnalysisTask } from './reviewAnalysisTasks';

const port = parentPort;

if (!port) {
  throw new Error('The review analysis worker must run in a worker thread.');
}

// Tasks run one after another: they share parsers, and a cache clear must not overtake a plan.
let queue = Promise.resolve();

port.on('message', ({ id, task }: ReviewAnalysisRequest) => {
  queue = queue.then(async () => {
    let response: ReviewAnalysisResponse;

    try {
      response = { id, result: await runReviewAnalysisTask(task) };
    } catch (error) {
      response = { id, error: error instanceof Error ? error.message : 'Review analysis failed.' };
    }

    port.postMessage(response);
  });
});
