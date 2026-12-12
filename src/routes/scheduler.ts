import { Hono } from 'hono';
import { reddit, redis, scheduler as jobs } from '@devvit/web/server';
import type { Post, TaskRequest, TaskResponse } from '@devvit/web/server';
import type { T3 } from '@devvit/shared-types/tid.js';
import { callAi } from '../core/ai';
import {
  isIgnoredCommentAuthor,
  MAX_REVIEWABLE_COMMENTS,
} from '../core/eligibility';
import { ReplyStore } from '../core/replyStore';
import { getReplyMode } from '../core/settings';
import type { RecentPost } from '../core/similarPosts';
import {
  processPost,
  retryDelayMs,
  type Outcome,
  type PostState,
} from '../core/workflow';

export const scheduler = new Hono();

type CheckQuestionData = {
  postId: string;
  /** Number of earlier attempts that failed on the AI call. */
  attempt?: number;
};

const AI_TIMEOUT_MS = 45_000;
const RECENT_POSTS_LIMIT = 100;
const TOP_LEVEL_COMMENTS_CHECKED = 25;

function toRecentPost(post: Post): RecentPost {
  return {
    id: post.id,
    title: post.title,
    body: post.body ?? '',
    permalink: post.permalink,
    flairText: post.flair?.text?.trim() ?? '',
    createdAt: post.createdAt,
    removed: post.removed,
    spam: post.spam,
  };
}

export async function getPostState(postId: string): Promise<PostState> {
  const post = await reddit.getPostById(postId as T3);
  // Top-level comments, to discount AutoModerator's and review echo comments.
  const topLevel = await post.comments.get(TOP_LEVEL_COMMENTS_CHECKED);
  const realTopLevel = topLevel.filter(
    (c) => !isIgnoredCommentAuthor(c.authorName)
  );
  const ignored = topLevel.length - realTopLevel.length;
  const commentCount = Math.max(
    post.numberOfComments - ignored,
    realTopLevel.length
  );
  const reviewable =
    commentCount === realTopLevel.length &&
    realTopLevel.length <= MAX_REVIEWABLE_COMMENTS;
  return {
    ...toRecentPost(post),
    subredditName: post.subredditName,
    url: post.url,
    locked: post.locked,
    removedByCategory: post.removedByCategory,
    authorName: post.authorName,
    hasComments: commentCount > 0,
    commentCount,
    reviewableComments: reviewable ? realTopLevel.map((c) => c.body) : null,
  };
}

export const store = new ReplyStore(redis);

export async function submitComment(
  postId: string,
  text: string
): Promise<string> {
  return (await reddit.submitComment({ id: postId as T3, text, runAs: 'APP' }))
    .id;
}

/**
 * Runs the full check for one post, logs the outcome, schedules a retry after
 * an AI failure, and logs test-mode drafts. Used by the scheduler and the
 * "check this post now" mod menu item.
 */
export async function checkPost(postId: string, attempt = 0): Promise<Outcome> {
  const outcome = await processPost(postId, {
    getPost: getPostState,
    listNewPosts: async (subredditName) =>
      (
        await reddit
          .getNewPosts({
            subredditName,
            limit: RECENT_POSTS_LIMIT,
            pageSize: RECENT_POSTS_LIMIT,
          })
          .all()
      ).map(toRecentPost),
    generate: async (instructions, aiInput) =>
      (
        await callAi({
          instructions,
          input: aiInput,
          jsonOutput: true,
          timeoutMs: AI_TIMEOUT_MS,
        })
      ).text,
    getReplyMode,
    submitComment,
    store,
    now: () => new Date(),
    log: (message) => console.log(message),
  });

  console.log(`bhau-bot ${postId}: ${outcome.action} (${outcome.reason})`);

  if (outcome.action === 'error' && outcome.retryable) {
    const delay = retryDelayMs(attempt);
    if (delay === null) {
      console.log(
        `bhau-bot ${postId}: giving up after ${attempt + 1} attempts.`
      );
    } else {
      const runAt = new Date(Date.now() + delay);
      await jobs.runJob({
        name: 'check-question-post',
        data: { postId, attempt: attempt + 1 },
        runAt,
      });
      console.log(
        `bhau-bot ${postId}: retry ${attempt + 1} scheduled for ${runAt.toISOString()}`
      );
    }
  }

  if (outcome.action === 'drafted') {
    // Until the moderator draft viewer exists, drafts are visible in `devvit logs`.
    const draft = await store.getDraft(postId);
    console.log(
      `bhau-bot draft for ${postId}:\n${draft?.answer ?? '(missing)'}`
    );
  }
  return outcome;
}

scheduler.post('/check-question', async (c) => {
  const input = await c.req.json<TaskRequest<CheckQuestionData>>();
  const postId = input.data?.postId;

  if (!postId?.startsWith('t3_')) {
    console.error('Invalid or missing post ID.');
    return c.json<TaskResponse>({ status: 'error' }, 200);
  }

  try {
    const outcome = await checkPost(postId, input.data?.attempt ?? 0);
    return c.json<TaskResponse>(
      { status: outcome.action === 'error' ? 'error' : 'ok' },
      200
    );
  } catch (error) {
    console.error(`Failed to check post ${postId}:`, error);
    return c.json<TaskResponse>({ status: 'error' }, 200);
  }
});
