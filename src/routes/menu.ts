import { Hono } from 'hono';
import type { MenuItemRequest, UiResponse } from '@devvit/web/shared';
import type { FormField } from '@devvit/shared-types/shared/form.js';
import { AiError, callAi } from '../core/ai';
import { getReplyMode } from '../core/settings';
import { checkPost, store } from './scheduler';

export const menu = new Hono();

const buildNukeFields = (targetId: string): FormField[] => [
  {
    name: 'targetId',
    label: 'Target ID',
    type: 'string',
    helpText: 'Auto-filled from the selected item.',
    required: true,
    disabled: true,
    defaultValue: targetId,
  },
  {
    name: 'remove',
    label: 'Remove comments',
    type: 'boolean',
    defaultValue: true,
  },
  {
    name: 'lock',
    label: 'Lock comments',
    type: 'boolean',
    defaultValue: false,
  },
  {
    name: 'skipDistinguished',
    label: 'Skip distinguished comments',
    type: 'boolean',
    defaultValue: false,
  },
];

const buildNukeForm = (title: string, targetId: string) => ({
  fields: buildNukeFields(targetId),
  title,
  acceptLabel: 'Mop',
  cancelLabel: 'Cancel',
});

menu.post('/mop-comment', async (c) => {
  const request = await c.req.json<MenuItemRequest>();
  console.log('request', request.targetId);
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'mopComment',
        form: buildNukeForm('Mop Comments', request.targetId),
      },
    },
    200
  );
});

menu.post('/mop-post', async (c) => {
  const request = await c.req.json<MenuItemRequest>();
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'mopPost',
        form: buildNukeForm('Mop Post Comments', request.targetId),
      },
    },
    200
  );
});

// Moderator-only check that settings are readable and the server can reach the AI provider.
menu.post('/test-ai', async (c) => {
  try {
    const replyMode = await getReplyMode();
    const { provider, model, text } = await callAi({
      instructions:
        'You are a connectivity check. Reply with the JSON object {"ok": true} only.',
      input: 'Return the JSON now.',
      jsonOutput: true,
      timeoutMs: 20_000,
    });
    let ok = false;
    try {
      ok = (JSON.parse(text) as { ok?: unknown }).ok === true;
    } catch {
      ok = false;
    }
    console.log(
      `AI test (${provider}/${model}): ${ok ? 'ok' : 'unexpected reply'}`
    );
    return c.json<UiResponse>(
      {
        showToast: ok
          ? `AI OK (${provider}, ${model}). Reply mode: ${replyMode}.`
          : `AI replied, but not as expected (${provider}, ${model}).`,
      },
      200
    );
  } catch (error) {
    const message =
      error instanceof AiError
        ? error.message
        : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
    console.error(`AI test failed: ${message}`);
    return c.json<UiResponse>({ showToast: `AI test failed: ${message}` }, 200);
  }
});

// Moderator-only: run the 2-hour check on this post right now (honours reply mode).
menu.post('/check-now', async (c) => {
  const request = await c.req.json<MenuItemRequest>();
  const postId = request.targetId;
  if (!postId?.startsWith('t3_')) {
    return c.json<UiResponse>({ showToast: 'Not a post.' }, 200);
  }
  try {
    const mode = await getReplyMode();
    const outcome = await checkPost(postId);
    return c.json<UiResponse>(
      {
        showToast:
          `bhau-bot (${mode} mode): ${outcome.action}. ${outcome.reason}`.slice(
            0,
            250
          ),
      },
      200
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Check-now failed for ${postId}: ${message}`);
    return c.json<UiResponse>(
      { showToast: `Check failed: ${message}`.slice(0, 250) },
      200
    );
  }
});

const RECENT_DRAFTS = 5;

// Moderator-only: show the newest test-mode drafts.
menu.post('/view-drafts', async (c) => {
  const drafts = await store.listRecentDrafts(RECENT_DRAFTS);
  if (drafts.length === 0) {
    return c.json<UiResponse>({ showToast: 'No bhau-bot drafts yet.' }, 200);
  }
  const fields: FormField[] = drafts.map((d, i) => ({
    name: `draft${i}`,
    type: 'paragraph',
    label: `${i + 1}. ${d.title}`.slice(0, 120),
    helpText: `https://www.reddit.com${d.permalink} · confidence ${d.confidence} · ${d.createdAt.slice(0, 16).replace('T', ' ')} UTC`,
    defaultValue: d.answer,
    lineHeight: 8,
    disabled: true,
  }));
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'draftsList',
        form: {
          title: `bhau-bot: ${drafts.length} newest drafts`,
          fields,
          acceptLabel: 'Close',
          cancelLabel: 'Close',
        },
      },
    },
    200
  );
});

// Moderator-only: show this post's draft, with an option to publish it.
menu.post('/view-post-draft', async (c) => {
  const request = await c.req.json<MenuItemRequest>();
  const postId = request.targetId;
  const [draft, record] = await Promise.all([
    store.getDraft(postId),
    store.getRecord(postId),
  ]);
  if (!draft) {
    const status = record
      ? `${record.status}: ${record.reason}`
      : 'not checked yet';
    return c.json<UiResponse>(
      { showToast: `No draft for this post (${status}).`.slice(0, 250) },
      200
    );
  }
  const alreadyReplied = record?.status === 'replied';
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'postDraft',
        form: {
          title: 'bhau-bot draft',
          fields: [
            {
              name: 'postId',
              label: 'Post ID',
              type: 'string',
              defaultValue: postId,
              disabled: true,
            },
            {
              name: 'answer',
              label: alreadyReplied
                ? 'Draft (already posted)'
                : 'Draft (you can edit it before posting)',
              helpText: `Confidence ${draft.confidence}. ${draft.reason}`.slice(
                0,
                200
              ),
              type: 'paragraph',
              defaultValue: draft.answer,
              lineHeight: 12,
              disabled: alreadyReplied,
            },
            {
              name: 'postNow',
              label: 'Post this as a comment from bhau-bot now',
              helpText: 'Leave off to just view. The AI disclaimer is kept.',
              type: 'boolean',
              defaultValue: false,
              disabled: alreadyReplied,
            },
          ],
          acceptLabel: 'Done',
          cancelLabel: 'Cancel',
        },
      },
    },
    200
  );
});
