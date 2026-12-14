import { Hono } from 'hono';
import { scheduler } from '@devvit/web/server';
import { store } from './scheduler';
import type {
  OnAppInstallRequest,
  OnModActionRequest,
  OnPostDeleteRequest,
  OnPostSubmitRequest,
  TriggerResponse,
} from '@devvit/web/shared';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  const input = await c.req.json<OnAppInstallRequest>();

  console.log('App installed to subreddit: r/' + input.subreddit?.name);

  return c.json<TriggerResponse>({ status: 'success' }, 200);
});

triggers.post('/on-post-submit', async (c) => {
  const input = await c.req.json<OnPostSubmitRequest>();
  const postId = input.post?.id;

  if (!postId) {
    console.error('Post submission received without a post ID.');
    return c.json<TriggerResponse>({ status: 'ignored' }, 200);
  }

  await scheduleCheck(postId);
  return c.json<TriggerResponse>({ status: 'success' }, 200);
});

const CHECK_DELAY_MS = 2 * 60 * 60 * 1000;

async function scheduleCheck(postId: string): Promise<void> {
  const runAt = new Date(Date.now() + CHECK_DELAY_MS);

  const jobId = await scheduler.runJob({
    name: 'check-question-post',
    data: { postId },
    runAt,
  });

  console.log(`Bhau-bot scheduled job ID: ${jobId}`);

  console.log(
    `Bhau-bot scheduled a check for post ${postId} at ${runAt.toISOString()}`
  );
}

// Posts filtered by AutoModerator and later approved by a mod get a fresh
// check, 2 hours after approval so people can answer first.
triggers.post('/on-mod-action', async (c) => {
  const input = await c.req.json<OnModActionRequest>();
  const postId = input.targetPost?.id;
  if (input.action !== 'approvelink' || !postId) {
    return c.json<TriggerResponse>({}, 200);
  }
  if (await store.reopenAfterApproval(postId)) {
    console.log(`bhau-bot ${postId}: approved by a mod, re-checking.`);
    await scheduleCheck(postId);
  } else {
    console.log(`bhau-bot ${postId}: approved, already handled.`);
  }
  return c.json<TriggerResponse>({}, 200);
});

// Devvit rules: when a post is deleted, delete what bhau-bot stored about it.
triggers.post('/on-post-delete', async (c) => {
  const input = await c.req.json<OnPostDeleteRequest>();
  if (input.postId) {
    await store.forgetPost(input.postId);
    console.log(`bhau-bot forgot deleted post ${input.postId}`);
  }
  return c.json<TriggerResponse>({}, 200);
});
