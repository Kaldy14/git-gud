import { describe, expect, it } from 'vitest';

import type { GitHubPullRequestDetail } from '@shared/types';

import { withRepositoryImages } from './pullRequestImages';

const source = 'https://github.com/acme/widgets/raw/main/screen.png';
const detail = {
  body: `![screen](${source})`,
  bodyImageUrls: { 'https://other': 'https://signed' },
  reviewComments: [{ id: 1, body: 'no image' }],
  conversationComments: [{ id: 2, body: `again ![screen](${source})` }],
  reviews: []
} as unknown as GitHubPullRequestDetail;

describe('withRepositoryImages', () => {
  it('adds loaded images to the texts that show them and keeps the others', () => {
    const resolved = withRepositoryImages(detail, { [source]: 'data:image/png;base64,aW1n' });

    expect(resolved.bodyImageUrls).toEqual({ 'https://other': 'https://signed', [source]: 'data:image/png;base64,aW1n' });
    expect(resolved.conversationComments[0]?.bodyImageUrls).toEqual({ [source]: 'data:image/png;base64,aW1n' });
    expect(resolved.reviewComments[0]).toBe(detail.reviewComments[0]);
  });

  it('keeps the detail itself while nothing has loaded', () => {
    expect(withRepositoryImages(detail, undefined)).toBe(detail);
    expect(withRepositoryImages(detail, {})).toBe(detail);
  });
});
