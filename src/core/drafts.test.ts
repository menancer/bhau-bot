import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReplyStore } from './replyStore.ts';
import { FakeKv } from './testFakes.ts';
import {
  postDraftManually,
  type ManualPostDeps,
  type PostState,
} from './workflow.ts';
import { AI_DISCLAIMER } from './answerFormat.ts';

const post = (over: Partial<PostState> = {}): PostState => ({
  id: 't3_p',
  subredditName: 'x',
  title: 'T',
  body: '',
  url: '',
  permalink: '/r/x/comments/p/',
  flairText: '',
  createdAt: new Date(0),
  hasComments: true,
  commentCount: 1,
  reviewableComments: null,
  removed: false,
  spam: false,
  locked: false,
  removedByCategory: undefined,
  authorName: 'a',
  ...over,
});

function setup(p: PostState = post()) {
  const store = new ReplyStore(new FakeKv());
  const posted: string[] = [];
  const deps: ManualPostDeps = {
    getPost: async () => p,
    submitComment: async (_id, text) => {
      posted.push(text);
      return 't1_c';
    },
    store,
    now: () => new Date('2026-12-12T00:00:00Z'),
  };
  return { store, posted, deps };
}

const draft = (postId: string, createdAt: string) => ({
  postId,
  title: postId,
  permalink: `/r/x/comments/${postId}/`,
  answer: `answer ${postId}`,
  confidence: 0.9,
  reason: 'q',
  createdAt,
});

void test('lists newest drafts first', async () => {
  const { store } = setup();
  await store.saveDraft(draft('t3_a', '2026-12-12T01:00:00Z'));
  await store.saveDraft(draft('t3_b', '2026-12-12T03:00:00Z'));
  await store.saveDraft(draft('t3_c', '2026-12-12T02:00:00Z'));
  assert.deepEqual(
    (await store.listRecentDrafts(2)).map((d) => d.postId),
    ['t3_b', 't3_c']
  );
});

void test('moderator can post an edited draft once, disclaimer kept', async () => {
  const { store, posted, deps } = setup();
  await store.setRecord('t3_p', {
    status: 'drafted',
    reason: 'test mode',
    at: '',
  });
  const out = await postDraftManually('t3_p', '- edited answer', deps);
  assert.equal(out.action, 'replied');
  assert.ok(posted[0]?.endsWith(AI_DISCLAIMER));
  assert.equal(
    (await postDraftManually('t3_p', 'again', deps)).action,
    'skipped'
  );
  assert.equal(posted.length, 1);
});

void test('manual post refuses removed or locked posts and empty drafts', async () => {
  for (const p of [post({ removed: true }), post({ locked: true })]) {
    const { posted, deps } = setup(p);
    assert.equal(
      (await postDraftManually('t3_p', 'x', deps)).action,
      'skipped'
    );
    assert.equal(posted.length, 0);
  }
  const { deps } = setup();
  assert.equal(
    (await postDraftManually('t3_p', '   ', deps)).action,
    'skipped'
  );
});

void test('forgetPost removes draft, record and index entry', async () => {
  const { store } = setup();
  await store.saveDraft(draft('t3_d', new Date().toISOString()));
  await store.setRecord('t3_d', { status: 'drafted', reason: '', at: '' });
  await store.forgetPost('t3_d');
  assert.equal(await store.getDraft('t3_d'), null);
  assert.equal(await store.getRecord('t3_d'), null);
  assert.deepEqual(await store.listRecentDrafts(5), []);
});

void test('reopenAfterApproval only reopens unhandled or removed-skipped posts', async () => {
  const { store } = setup();
  assert.equal(await store.reopenAfterApproval('t3_new'), true);

  await store.setRecord('t3_f', {
    status: 'skipped',
    reason: 'removed',
    at: '',
  });
  assert.equal(await store.reopenAfterApproval('t3_f'), true);
  assert.equal(await store.getRecord('t3_f'), null);

  await store.setRecord('t3_r', {
    status: 'skipped',
    reason: 'on recheck: removed (automod_filtered)',
    at: '',
  });
  assert.equal(await store.reopenAfterApproval('t3_r'), true);

  for (const [id, status, reason] of [
    ['t3_a', 'replied', ''],
    ['t3_b', 'drafted', ''],
    ['t3_c', 'post_failed', ''],
    ['t3_e', 'skipped', 'already has comments'],
  ] as const) {
    await store.setRecord(id, { status, reason, at: '' });
    assert.equal(await store.reopenAfterApproval(id), false);
    assert.notEqual(await store.getRecord(id), null);
  }
});
