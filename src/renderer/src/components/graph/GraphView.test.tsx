import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { GraphView } from './GraphView';

function renderHistory(props: Partial<ComponentProps<typeof GraphView>> = {}): string {
  const client = new QueryClient();
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <GraphView
          rows={[]}
          linkedWorktreeBranches={new Set()}
          bulkSelectedShas={[]}
          isLoading
          isFetching
          hasMore={false}
          onSelectRow={vi.fn()}
          onBulkSelectionChange={vi.fn()}
          onLoadMore={vi.fn()}
          {...props}
        />
      </QueryClientProvider>
    );
  } finally {
    client.clear();
  }
}

describe('commit history loading', () => {
  it('uses the header grid and announces the wait without selectable placeholder commits', () => {
    const html = renderHistory({ columns: { author: true, date: true, sha: true } });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Loading commit history…');
    expect(html).toContain('graph-skeleton-rail');
    expect(html).not.toContain('role="option"');
    const grids = [...html.matchAll(/grid-template-columns:([^";]+)/g)].map((match) => match[1]);
    expect(grids.length).toBeGreaterThan(1);
    expect(new Set(grids).size).toBe(1);
  });

  it('keeps loaded rows in place when fetching in the background', () => {
    const html = renderHistory({
      isLoading: false,
      rows: [{
        sha: 'abc', parentShas: [], subject: 'Cached commit', author: { name: 'Test', initials: 'T', color: '#ccc' },
        node: { lane: 0, kind: 'commit' }, rails: [], files: [], dateLabel: 'Today'
      }]
    });
    expect(html).toContain('Today');
    expect(html).not.toContain('graph-skeleton');
  });

  it('keeps empty and failed histories distinct from a pending load', () => {
    expect(renderHistory({ hasNoCommits: true })).toContain('No commits yet');
    expect(renderHistory({ isLoading: false, isFetching: false })).toContain('No commits found.');
    expect(renderHistory({ isLoading: false, errorMessage: 'History unavailable' })).toContain('History unavailable');
  });
});
