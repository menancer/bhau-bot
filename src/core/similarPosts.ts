export const SIMILAR_WINDOW_MS = 12 * 60 * 60 * 1000;
export const MAX_SIMILAR_CANDIDATES = 10;

export type RecentPost = {
  id: string;
  title: string;
  body: string;
  permalink: string;
  flairText: string;
  createdAt: Date;
  removed: boolean;
  spam: boolean;
};

/**
 * Posts made in the 12 hours before `target` was submitted, newest first.
 * The AI decides which (if any) is genuinely similar.
 */
export function selectSimilarCandidates(
  posts: readonly RecentPost[],
  target: { id: string; createdAt: Date }
): RecentPost[] {
  const end = target.createdAt.getTime();
  const start = end - SIMILAR_WINDOW_MS;
  return posts
    .filter((p) => p.id !== target.id && !p.removed && !p.spam)
    .filter((p) => {
      const t = p.createdAt.getTime();
      return t >= start && t < end;
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, MAX_SIMILAR_CANDIDATES);
}

export function absoluteRedditUrl(permalink: string): string {
  return permalink.startsWith('http')
    ? permalink
    : `https://www.reddit.com${permalink}`;
}
