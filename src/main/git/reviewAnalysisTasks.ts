import type { GitReviewPlan, GitReviewTarget } from '@shared/types';

import { buildReviewPlan, type ReviewPatchInput } from './reviewPlan';
import type { ReviewPatchSyntax } from './reviewStructure';
import { clearReviewSyntaxCache, clearReviewSyntaxCacheForRepository } from './reviewSyntax';
import { attachReviewSyntax } from './reviewSyntaxAttachment';
import type { ReviewTypeDefinitionInput, ReviewTypeDefinitionResult } from './reviewTypeDefinition';

export type ReviewAnalysisTask =
  | { kind: 'plan'; repoPath: string; target: GitReviewTarget; patches: ReviewPatchInput[] }
  | { kind: 'syntax'; repoPath: string; patch: ReviewPatchInput }
  | { kind: 'type-definition'; input: ReviewTypeDefinitionInput }
  | { kind: 'clear-cache'; repoPath?: string };

export type ReviewAnalysisResults = {
  plan: GitReviewPlan;
  syntax: ReviewPatchSyntax | undefined;
  'type-definition': ReviewTypeDefinitionResult | undefined;
  'clear-cache': undefined;
};

export async function runReviewAnalysisTask(
  task: ReviewAnalysisTask
): Promise<ReviewAnalysisResults[ReviewAnalysisTask['kind']]> {
  switch (task.kind) {
    case 'plan': {
      const patches: ReviewPatchInput[] = [];
      for (const patch of task.patches) patches.push(await attachReviewSyntax(task.repoPath, patch));
      return buildReviewPlan(task.repoPath, task.target, patches);
    }
    case 'syntax':
      return (await attachReviewSyntax(task.repoPath, task.patch)).syntax;
    case 'type-definition': {
      // The TypeScript compiler takes longer to load than all other analysis, so only a lookup loads it.
      const { resolveReviewTypeDefinition } = await import('./reviewTypeDefinition');
      return resolveReviewTypeDefinition(task.input);
    }
    case 'clear-cache':
      if (task.repoPath === undefined) clearReviewSyntaxCache();
      else clearReviewSyntaxCacheForRepository(task.repoPath);
      return undefined;
  }
}
