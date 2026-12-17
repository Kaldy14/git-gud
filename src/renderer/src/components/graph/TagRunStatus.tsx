import type { ReactElement } from 'react';
import { Ban, Check, Clock3, LoaderCircle, Minus, Workflow, X } from 'lucide-react';
import { Tooltip } from 'radix-ui';

import { isQueuedWorkflowRun, workflowRunPresentation } from '@renderer/components/dashboard/workflowRunPresentation';
import type { GitHubTagRun } from '@shared/types';

function RunIcon({ run }: { run: GitHubTagRun }): ReactElement {
  const { tone } = workflowRunPresentation(run);
  const queued = isQueuedWorkflowRun(run);
  const Icon = tone === 'success' ? Check : tone === 'danger' ? X :
    queued ? Clock3 : tone === 'running' ? LoaderCircle : run.conclusion === 'cancelled' ? Ban : Minus;

  return (
    <Icon
      aria-hidden="true"
      className="tag-run-icon"
      data-tone={queued ? 'queued' : tone}
      size={13}
      strokeWidth={tone === 'danger' || tone === 'success' ? 3 : 2.5}
    />
  );
}

export function TagRunStatus({ runs }: { runs: GitHubTagRun[] }): ReactElement {
  const primary = runs.find((run) => workflowRunPresentation(run).tone === 'danger') ??
    runs.find((run) => run.status === 'in-progress') ??
    runs.find(isQueuedWorkflowRun) ??
    runs.find((run) => run.conclusion === 'cancelled') ??
    runs.find((run) => run.conclusion === 'success') ?? runs[0];
  return <RunIcon run={primary} />;
}

export function TagRunTooltip({ tag, runs, children }: {
  tag: string;
  runs: GitHubTagRun[];
  children: ReactElement;
}): ReactElement {
  return (
    <Tooltip.Provider delayDuration={250}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="tag-run-tooltip" side="right" sideOffset={10} collisionPadding={12}>
            <div className="flex items-center gap-1.5 text-[var(--text-2)]">
              <Workflow size={13} aria-hidden="true" />
              GitHub Actions
              <span className="ml-auto truncate">{tag}</span>
            </div>
            {runs.map((run, index) => {
              const { label, tone } = workflowRunPresentation(run);
              return (
                <div key={index} className="flex items-center gap-1.5">
                  <RunIcon run={run} />
                  <span className="truncate">{run.name}</span>
                  <span className="text-[var(--text-3)]">#{run.runNumber}</span>
                  <span className="tag-run-label ml-auto" data-tone={tone}>{label}</span>
                </div>
              );
            })}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
