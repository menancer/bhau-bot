import { Hono } from 'hono';
import { scheduler } from '@devvit/web/server';
import { store } from './scheduler';
import type {
  OnAppInstallRequest,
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

  const runAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

  const jobId = await scheduler.runJob({
    name: 'check-question-post',
    data: { postId },
    runAt,
  });

  console.log(`Bhau-bot scheduled job ID: ${jobId}`);

  console.log(
    `Bhau-bot scheduled a check for post ${postId} at ${runAt.toISOString()}`
  );

  return c.json<TriggerResponse>({ status: 'success' }, 200);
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
