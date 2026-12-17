import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { GitHubTagRun } from '@shared/types';

import { TagRunStatus } from './TagRunStatus';

const passed: GitHubTagRun = { name: 'Build', runNumber: 1, status: 'completed', conclusion: 'success' };
const running: GitHubTagRun = { name: 'Publish', runNumber: 2, status: 'in-progress' };

describe('graph tag status', () => {
  it('prioritizes failures and active work over successful workflows', () => {
    expect(renderToStaticMarkup(<TagRunStatus runs={[passed, running]} />)).toContain('data-tone="running"');
    expect(renderToStaticMarkup(
      <TagRunStatus runs={[passed, running, { ...passed, conclusion: 'timed-out' }]} />
    )).toContain('data-tone="danger"');
  });

  it('distinguishes queued, cancelled and successful runs', () => {
    expect(renderToStaticMarkup(<TagRunStatus runs={[{ ...running, status: 'queued' }]} />)).toContain('lucide-clock');
    expect(renderToStaticMarkup(<TagRunStatus runs={[{ ...passed, conclusion: 'cancelled' }]} />)).toContain('lucide-ban');
    expect(renderToStaticMarkup(<TagRunStatus runs={[passed]} />)).toContain('lucide-check');
  });
});
