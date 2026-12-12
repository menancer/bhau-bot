import { BHAU_BOT_SYSTEM_PROMPT } from './aiPrompt.ts';
import { isAnswerable, parseBhauBotResult } from './aiResult.ts';
import {
  buildAiInput,
  finalizeAnswer,
  MAX_COMMENT_LENGTH,
} from './answerFormat.ts';
import {
  isExcludedFlair,
  unavailableReason,
  type PostStatusFields,
} from './eligibility.ts';
import type { ReplyStore } from './replyStore.ts';
import type { ReplyMode } from './settings.ts';
import { selectSimilarCandidates, type RecentPost } from './similarPosts.ts';

export type PostState = PostStatusFields & {
  id: string;
  subredditName: string;
  title: string;
  body: string;
  url: string;
  permalink: string;
  flairText: string;
  createdAt: Date;
  /** True if anyone other than AutoModerator has commented. */
  hasComments: boolean;
  /** Comments not counting AutoModerator's (all levels). */
  commentCount: number;
  /**
   * Bodies of those comments when they are all top-level and few enough for
   * the AI to review; null when they can't be reviewed.
   */
  reviewableComments: string[] | null;
};

/** Everything the workflow touches outside itself, so it can be unit-tested. */
export type WorkflowDeps = {
  getPost(postId: string): Promise<PostState>;
  listNewPosts(subredditName: string): Promise<RecentPost[]>;
  /** Returns the model's raw text for (system instructions, user input). */
  generate(instructions: string, input: string): Promise<string>;
  getReplyMode(): Promise<ReplyMode>;
  /** Posts a top-level comment as the app account; returns the comment ID. */
  submitComment(postId: string, text: string): Promise<string>;
  store: ReplyStore;
  now(): Date;
  log(message: string): void;
};

export type Outcome =
  | { action: 'skipped'; reason: string }
  | { action: 'drafted'; reason: string }
  | { action: 'replied'; reason: string; commentId: string }
  | { action: 'error'; reason: string; retryable: boolean };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reason to stop before (or after) calling the AI, or null if still eligible. */
function blockReason(post: PostState): string | null {
  const unavailable = unavailableReason(post);
  if (unavailable) return unavailable;
  if (isExcludedFlair(post.flairText))
    return `excluded flair "${post.flairText}"`;
  // Comments only block if the AI can't review them for the echo exception.
  if (post.hasComments && post.reviewableComments === null)
    return 'already has comments';
  return null;
}

/**
 * The 2-hour check for one post: eligibility, AI evaluation, final recheck,
 * then a draft (test mode) or a comment (automatic mode). Runs at most once
 * per post thanks to the Redis record and lock.
 */
export async function processPost(
  postId: string,
  deps: WorkflowDeps
): Promise<Outcome> {
  const { store, log } = deps;

  const existing = await store.getRecord(postId);
  if (existing) {
    return {
      action: 'skipped',
      reason: `already processed (${existing.status})`,
    };
  }
  if (!(await store.acquireLock(postId))) {
    return { action: 'skipped', reason: 'another run is processing this post' };
  }

  const skip = async (
    reason: string,
    confidence?: number
  ): Promise<Outcome> => {
    await store.setRecord(postId, {
      status: 'skipped',
      reason,
      at: deps.now().toISOString(),
      ...(confidence === undefined ? {} : { confidence }),
    });
    return { action: 'skipped', reason };
  };

  try {
    const post = await deps.getPost(postId);
    const blocked = blockReason(post);
    if (blocked) return await skip(blocked);

    let similar: RecentPost[] = [];
    try {
      similar = selectSimilarCandidates(
        await deps.listNewPosts(post.subredditName),
        post
      );
    } catch (error) {
      log(
        `Similar-post lookup failed for ${postId}; continuing without: ${errorText(error)}`
      );
    }

    let raw: string;
    try {
      raw = await deps.generate(
        BHAU_BOT_SYSTEM_PROMPT,
        buildAiInput(
          post,
          similar,
          post.hasComments ? (post.reviewableComments ?? []) : []
        )
      );
    } catch (error) {
      // Not recorded: lock expires, so a manual re-run is possible later.
      return {
        action: 'error',
        reason: `AI call failed: ${errorText(error)}`,
        retryable: true,
      };
    }

    const result = parseBhauBotResult(raw);
    if (!result) return await skip('AI returned malformed output');
    if (!isAnswerable(result)) {
      return await skip(
        `not answerable (eligible=${result.eligible}, confidence=${result.confidence}): ${result.reason}`,
        result.confidence
      );
    }

    if (post.hasComments && !result.commentsOnlyRepeatQuestion) {
      return await skip(
        'existing comments do more than repeat the question',
        result.confidence
      );
    }

    const answer = finalizeAnswer(result.answer, {
      locationQuery: result.locationQuery,
      isRideDestination: result.isRideDestination,
    });
    if (answer.length > MAX_COMMENT_LENGTH) {
      return await skip(
        `answer too long (${answer.length} chars)`,
        result.confidence
      );
    }

    // Final recheck right before acting: state may have changed during the AI call.
    const fresh = await deps.getPost(postId);
    const blockedNow = blockReason(fresh);
    if (blockedNow)
      return await skip(`on recheck: ${blockedNow}`, result.confidence);
    if (fresh.commentCount !== post.commentCount) {
      return await skip('on recheck: new comments arrived', result.confidence);
    }

    const mode = await deps.getReplyMode();
    const at = deps.now().toISOString();

    if (mode !== 'automatic') {
      await store.saveDraft({
        postId,
        title: fresh.title,
        permalink: fresh.permalink,
        answer,
        confidence: result.confidence,
        reason: result.reason,
        createdAt: at,
      });
      await store.setRecord(postId, {
        status: 'drafted',
        reason: 'test mode',
        at,
        confidence: result.confidence,
      });
      return { action: 'drafted', reason: 'test mode: draft saved' };
    }

    let commentId: string;
    try {
      commentId = await deps.submitComment(postId, answer);
    } catch (error) {
      // The comment may or may not exist; record it so we never post twice.
      await store.setRecord(postId, {
        status: 'post_failed',
        reason: errorText(error),
        at,
        confidence: result.confidence,
      });
      return {
        action: 'error',
        reason: `posting failed: ${errorText(error)}`,
        retryable: false,
      };
    }
    await store.setRecord(postId, {
      status: 'replied',
      reason: 'automatic mode',
      at,
      commentId,
      confidence: result.confidence,
    });
    return { action: 'replied', reason: 'automatic mode', commentId };
  } finally {
    await store.releaseLock(postId);
  }
}

/** AI failures are retried by rescheduling the job: 5, 15, then 45 minutes later. */
export const MAX_AI_RETRIES = 3;

export function retryDelayMs(attempt: number): number | null {
  if (attempt >= MAX_AI_RETRIES) return null;
  return 5 * 60 * 1000 * 3 ** attempt;
}

export type ManualPostDeps = Pick<
  WorkflowDeps,
  'getPost' | 'submitComment' | 'store' | 'now'
>;

/**
 * A moderator chose to publish a (possibly edited) test-mode draft. Still
 * enforces reply-once and skips removed/deleted/locked posts; the AI
 * disclaimer is re-added if the edit removed it. Existing comments do not
 * block this, because a moderator made the call.
 */
export async function postDraftManually(
  postId: string,
  text: string,
  deps: ManualPostDeps
): Promise<Outcome> {
  const { store } = deps;
  const answer = finalizeAnswer(text);
  if (!text.trim()) return { action: 'skipped', reason: 'draft is empty' };
  if (answer.length > MAX_COMMENT_LENGTH) {
    return {
      action: 'skipped',
      reason: `draft too long (${answer.length} chars)`,
    };
  }

  const record = await store.getRecord(postId);
  if (record && record.status !== 'drafted') {
    return { action: 'skipped', reason: `already ${record.status}` };
  }
  if (!(await store.acquireLock(postId))) {
    return { action: 'skipped', reason: 'another run is processing this post' };
  }
  try {
    const post = await deps.getPost(postId);
    const unavailable = unavailableReason(post);
    if (unavailable)
      return { action: 'skipped', reason: `post is ${unavailable}` };

    const at = deps.now().toISOString();
    let commentId: string;
    try {
      commentId = await deps.submitComment(postId, answer);
    } catch (error) {
      await store.setRecord(postId, {
        status: 'post_failed',
        reason: errorText(error),
        at,
      });
      return {
        action: 'error',
        reason: `posting failed: ${errorText(error)}`,
        retryable: false,
      };
    }
    await store.setRecord(postId, {
      status: 'replied',
      reason: 'posted by moderator from draft',
      at,
      commentId,
    });
    return { action: 'replied', reason: 'posted by moderator', commentId };
  } finally {
    await store.releaseLock(postId);
  }
}
