/** Exact flair values that bhau-bot never answers (compared case-insensitively). */
export const EXCLUDED_FLAIRS: readonly string[] = [
  'Buy/Sell/Rent',
  'Ride Recap: Solo + Short Ride',
  'Ride Recap: Solo + Long Ride',
  'Ride Recap: Group + Short Ride',
  'Ride Recap: Group + Long Ride',
  'Looking for riders (not group)',
  'Looking for Biker Group',
  'Product/service promotion/Survey',
  'NSFW',
  'Spoiler',
  'Mod Post',
];

const normalize = (s: string): string =>
  s.trim().replace(/\s+/g, ' ').toLowerCase();
const EXCLUDED = new Set(EXCLUDED_FLAIRS.map(normalize));

export function isExcludedFlair(flairText: string | undefined): boolean {
  return EXCLUDED.has(normalize(flairText ?? ''));
}

export type PostStatusFields = {
  removed: boolean;
  spam: boolean;
  locked: boolean;
  removedByCategory: string | undefined;
  authorName: string;
};

/** Removed, spam-filtered, deleted or locked posts are never answered. */
export function unavailableReason(post: PostStatusFields): string | null {
  if (post.removed || post.spam) return 'removed';
  if (post.removedByCategory) return `removed (${post.removedByCategory})`;
  if (post.authorName === '[deleted]') return 'deleted';
  if (post.locked) return 'locked';
  return null;
}

/** Comment authors that don't count as someone answering the post. */
export const IGNORED_COMMENT_AUTHORS: readonly string[] = ['AutoModerator'];

const IGNORED_AUTHORS = new Set(
  IGNORED_COMMENT_AUTHORS.map((a) => a.toLowerCase())
);

export function isIgnoredCommentAuthor(author: string): boolean {
  return IGNORED_AUTHORS.has(author.toLowerCase());
}

/** Echo-comment exception: only this many top-level comments are reviewed. */
export const MAX_REVIEWABLE_COMMENTS = 15;
