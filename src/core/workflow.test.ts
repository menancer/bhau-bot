import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReplyStore, keys } from './replyStore.ts';
import { FakeKv } from './testFakes.ts';
import {
  processPost,
  retryDelayMs,
  type PostState,
  type WorkflowDeps,
} from './workflow.ts';
import type { RecentPost } from './similarPosts.ts';
import { AI_DISCLAIMER } from './answerFormat.ts';

const NOW = new Date('2026-12-11T12:00:00Z');
const CREATED = new Date('2026-12-11T10:00:00Z');

const basePost = (over: Partial<PostState> = {}): PostState => ({
  id: 't3_abc',
  subredditName: 'Punebikers',
  title: 'Best route to Lavasa on a weekday?',
  body: 'Planning a ride, which route is safer?',
  url: 'https://www.reddit.com/r/Punebikers/comments/abc/x/',
  permalink: '/r/Punebikers/comments/abc/x/',
  flairText: 'Question',
  createdAt: CREATED,
  hasComments: false,
  commentCount: 0,
  reviewableComments: null,
  removed: false,
  spam: false,
  locked: false,
  removedByCategory: undefined,
  authorName: 'rider1',
  ...over,
});

const goodAi = JSON.stringify({
  eligible: true,
  confidence: 0.92,
  reason: 'genuine question',
  answer: '- **Take the Chandni Chowk route**',
  locationQuery: null,
});

type Harness = {
  deps: WorkflowDeps;
  kv: FakeKv;
  comments: { id: string; text: string }[];
  aiInputs: string[];
};

function harness(
  opts: {
    post?: PostState;
    /** Post state returned on the second (recheck) fetch. */
    recheckPost?: PostState;
    ai?: string | Error;
    mode?: 'test' | 'automatic';
    recent?: RecentPost[];
    submitError?: Error;
  } = {}
): Harness {
  const kv = new FakeKv();
  const comments: { id: string; text: string }[] = [];
  const aiInputs: string[] = [];
  let fetches = 0;
  const deps: WorkflowDeps = {
    getPost: async () => {
      fetches += 1;
      return fetches > 1 && opts.recheckPost
        ? opts.recheckPost
        : (opts.post ?? basePost());
    },
    listNewPosts: async () => opts.recent ?? [],
    generate: async (_i, input) => {
      aiInputs.push(input);
      if (opts.ai instanceof Error) throw opts.ai;
      return opts.ai ?? goodAi;
    },
    getReplyMode: async () => opts.mode ?? 'test',
    submitComment: async (id, text) => {
      if (opts.submitError) throw opts.submitError;
      comments.push({ id, text });
      return 't1_new';
    },
    store: new ReplyStore(kv),
    now: () => NOW,
    log: () => {},
  };
  return { deps, kv, comments, aiInputs };
}

void test('test mode saves a draft and never comments', async () => {
  const h = harness();
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'drafted');
  assert.equal(h.comments.length, 0);
  const draft = await h.deps.store.getDraft('t3_abc');
  assert.ok(draft?.answer.includes(AI_DISCLAIMER));
  assert.ok(h.kv.zsets.get(keys.draftIndex)?.has('t3_abc'));
  assert.equal(h.kv.data.has(keys.lock('t3_abc')), false);
});

void test('automatic mode posts exactly once', async () => {
  const h = harness({ mode: 'automatic' });
  const first = await processPost('t3_abc', h.deps);
  assert.equal(first.action, 'replied');
  const second = await processPost('t3_abc', h.deps);
  assert.equal(second.action, 'skipped');
  assert.equal(h.comments.length, 1);
  assert.ok(h.comments[0]?.text.includes('Chandni Chowk'));
});

void test('concurrent duplicate run is blocked by the lock', async () => {
  const h = harness({ mode: 'automatic' });
  await h.deps.store.acquireLock('t3_abc');
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'skipped');
  assert.equal(h.aiInputs.length, 0);
});

for (const [name, post] of [
  ['removed', basePost({ removed: true })],
  ['deleted', basePost({ removedByCategory: 'deleted' })],
  ['author-deleted', basePost({ authorName: '[deleted]' })],
  ['locked', basePost({ locked: true })],
  ['has comments', basePost({ hasComments: true })],
  [
    'Looking for riders (not group)',
    basePost({ flairText: 'Looking for riders (not group)' }),
  ],
  ['Buy/Sell/Rent', basePost({ flairText: ' buy/sell/rent ' })],
] as const) {
  void test(`skips without calling AI: ${name}`, async () => {
    const h = harness({ post, mode: 'automatic' });
    const out = await processPost('t3_abc', h.deps);
    assert.equal(out.action, 'skipped');
    assert.equal(h.aiInputs.length, 0);
    assert.equal(h.comments.length, 0);
  });
}

void test('skips low-confidence and ineligible AI results', async () => {
  for (const ai of [
    JSON.stringify({
      eligible: true,
      confidence: 0.79,
      reason: 'unsure',
      answer: 'x',
      locationQuery: null,
    }),
    JSON.stringify({
      eligible: false,
      confidence: 0.95,
      reason: 'recap',
      answer: '',
      locationQuery: null,
    }),
    'not json',
  ]) {
    const h = harness({ ai, mode: 'automatic' });
    const out = await processPost('t3_abc', h.deps);
    assert.equal(out.action, 'skipped');
    assert.equal(h.comments.length, 0);
    assert.equal(await h.deps.store.getDraft('t3_abc'), null);
  }
});

void test('AI failure is an error, not recorded, so it can be retried', async () => {
  const h = harness({ ai: new Error('HTTP 429') });
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'error');
  assert.equal(out.action === 'error' && out.retryable, true);
  assert.equal(await h.deps.store.getRecord('t3_abc'), null);
  assert.equal(h.kv.data.has(keys.lock('t3_abc')), false);
});

void test('recheck: comment arriving during the AI call blocks the reply', async () => {
  const h = harness({
    mode: 'automatic',
    recheckPost: basePost({ hasComments: true }),
  });
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'skipped');
  assert.match(out.reason, /recheck/);
  assert.equal(h.comments.length, 0);
});

void test('recheck: post locked during the AI call blocks the reply', async () => {
  const h = harness({
    mode: 'automatic',
    recheckPost: basePost({ locked: true }),
  });
  assert.equal((await processPost('t3_abc', h.deps)).action, 'skipped');
  assert.equal(h.comments.length, 0);
});

void test('failed comment submission is recorded so it is never retried', async () => {
  const h = harness({
    mode: 'automatic',
    submitError: new Error('rate limited'),
  });
  assert.equal((await processPost('t3_abc', h.deps)).action, 'error');
  assert.equal((await h.deps.store.getRecord('t3_abc'))?.status, 'post_failed');
  assert.equal((await processPost('t3_abc', h.deps)).action, 'skipped');
});

void test('recent posts from the prior 12 hours are sent to the AI', async () => {
  const recent: RecentPost[] = [
    {
      id: 't3_old',
      title: 'Lavasa road condition?',
      body: '',
      permalink: '/r/Punebikers/comments/old/',
      flairText: '',
      createdAt: new Date('2026-12-11T03:00:00Z'),
      removed: false,
      spam: false,
    },
    {
      id: 't3_tooold',
      title: 'Ancient post',
      body: '',
      permalink: '/r/Punebikers/comments/tooold/',
      flairText: '',
      createdAt: new Date('2026-12-10T21:00:00Z'),
      removed: false,
      spam: false,
    },
  ];
  const h = harness({ recent });
  await processPost('t3_abc', h.deps);
  const input = h.aiInputs[0] ?? '';
  assert.match(
    input,
    /https:\/\/www\.reddit\.com\/r\/Punebikers\/comments\/old\//
  );
  assert.doesNotMatch(input, /Ancient post/);
});

void test('posting failure is not retryable', async () => {
  const h = harness({ mode: 'automatic', submitError: new Error('boom') });
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action === 'error' && out.retryable, false);
});

void test('retry backoff: 5, 15, 45 minutes, then give up', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((a) => retryDelayMs(a)),
    [5 * 60_000, 15 * 60_000, 45 * 60_000, null]
  );
});

void test('AI failure then success on a later attempt drafts normally', async () => {
  const h = harness({ ai: new Error('DEADLINE_EXCEEDED') });
  assert.equal((await processPost('t3_abc', h.deps)).action, 'error');
  h.deps.generate = async () => goodAi;
  assert.equal((await processPost('t3_abc', h.deps)).action, 'drafted');
});

const echoPost = (count = 2) =>
  basePost({
    hasComments: true,
    commentCount: count,
    reviewableComments: ['Same question, anyone?', 'following'].slice(0, count),
  });
const echoAi = (repeat: boolean) =>
  JSON.stringify({
    eligible: true,
    confidence: 0.9,
    reason: 'q',
    answer: '- **Chandni Chowk**',
    locationQuery: null,
    commentsOnlyRepeatQuestion: repeat,
  });

void test('echo exception: replies when every comment repeats the question', async () => {
  const h = harness({ post: echoPost(), ai: echoAi(true), mode: 'automatic' });
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'replied');
  assert.match(h.aiInputs[0] ?? '', /EXISTING COMMENTS[\s\S]*following/);
});

void test('echo exception: skips when a comment does more than repeat', async () => {
  const h = harness({ post: echoPost(), ai: echoAi(false), mode: 'automatic' });
  assert.equal((await processPost('t3_abc', h.deps)).action, 'skipped');
  assert.equal(h.comments.length, 0);
});

void test('echo exception: skips if comments changed during the AI call', async () => {
  const h = harness({
    post: echoPost(1),
    recheckPost: echoPost(2),
    ai: echoAi(true),
    mode: 'automatic',
  });
  const out = await processPost('t3_abc', h.deps);
  assert.equal(out.action, 'skipped');
  assert.match(out.reason, /new comments/);
});

void test('comments that cannot be reviewed still block without an AI call', async () => {
  const h = harness({
    post: basePost({
      hasComments: true,
      commentCount: 30,
      reviewableComments: null,
    }),
  });
  assert.equal((await processPost('t3_abc', h.deps)).action, 'skipped');
  assert.equal(h.aiInputs.length, 0);
});
