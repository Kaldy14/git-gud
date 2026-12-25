import type { GitHubPullRequestDetail } from '@shared/types';

type BodyWithImages = { body: string; bodyImageUrls?: Record<string, string> };

/** Puts the images that loaded after the detail into the texts showing them. Other texts keep their object. */
export function withRepositoryImages(
  detail: GitHubPullRequestDetail,
  images: Record<string, string> | undefined
): GitHubPullRequestDetail {
  if (!images || Object.keys(images).length === 0) return detail;

  const resolve = <Item extends BodyWithImages>(item: Item): Item => {
    const used = Object.entries(images).filter(([source]) => item.body.includes(source));
    return used.length > 0
      ? { ...item, bodyImageUrls: { ...item.bodyImageUrls, ...Object.fromEntries(used) } }
      : item;
  };

  return {
    ...resolve(detail),
    reviewComments: detail.reviewComments.map(resolve),
    conversationComments: detail.conversationComments.map(resolve),
    reviews: detail.reviews.map(resolve)
  };
}
