/** The subset of the Devvit Redis client used here (lets tests use a fake). */
export type KeyValueStore = {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<string>;
  del(...keys: string[]): Promise<void>;
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  zAdd(
    key: string,
    ...members: { member: string; score: number }[]
  ): Promise<number>;
  zRem(key: string, members: string[]): Promise<number>;
  zRemRangeByScore(key: string, min: number, max: number): Promise<number>;
  zRange(
    key: string,
    start: number,
    stop: number,
    options: { by: 'rank'; reverse: boolean }
  ): Promise<{ member: string; score: number }[]>;
};

export type RecordStatus = 'replied' | 'drafted' | 'skipped' | 'post_failed';

export type PostRecord = {
  status: RecordStatus;
  reason: string;
  at: string;
  commentId?: string;
  confidence?: number;
};

export type Draft = {
  postId: string;
  title: string;
  permalink: string;
  answer: string;
  confidence: number;
  reason: string;
  createdAt: string;
};

/** Devvit rules: stored user data must be deleted within 30 days. */
const RECORD_TTL_SECONDS = 30 * 24 * 60 * 60;
const LOCK_TTL_SECONDS = 10 * 60;

export const keys = {
  record: (postId: string) => `bhau:post:${postId}`,
  lock: (postId: string) => `bhau:lock:${postId}`,
  draft: (postId: string) => `bhau:draft:${postId}`,
  draftIndex: 'bhau:drafts',
};

export class ReplyStore {
  private readonly kv: KeyValueStore;

  constructor(kv: KeyValueStore) {
    this.kv = kv;
  }

  async getRecord(postId: string): Promise<PostRecord | null> {
    const raw = await this.kv.get(keys.record(postId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PostRecord;
    } catch {
      // Unreadable record: treat as processed so we never double-reply.
      return { status: 'skipped', reason: 'unreadable record', at: '' };
    }
  }

  async setRecord(postId: string, record: PostRecord): Promise<void> {
    const key = keys.record(postId);
    await this.kv.set(key, JSON.stringify(record));
    await this.kv.expire(key, RECORD_TTL_SECONDS);
  }

  /** Atomic per-post lock (INCRBY returns 1 only for the first caller). */
  async acquireLock(postId: string): Promise<boolean> {
    const key = keys.lock(postId);
    const count = await this.kv.incrBy(key, 1);
    if (count === 1) {
      await this.kv.expire(key, LOCK_TTL_SECONDS);
      return true;
    }
    return false;
  }

  async releaseLock(postId: string): Promise<void> {
    await this.kv.del(keys.lock(postId));
  }

  async saveDraft(draft: Draft): Promise<void> {
    const key = keys.draft(draft.postId);
    await this.kv.set(key, JSON.stringify(draft));
    await this.kv.expire(key, RECORD_TTL_SECONDS);
    await this.kv.zRemRangeByScore(
      keys.draftIndex,
      0,
      Date.now() - RECORD_TTL_SECONDS * 1000
    );
    await this.kv.zAdd(keys.draftIndex, {
      member: draft.postId,
      score: Date.parse(draft.createdAt) || 0,
    });
  }

  /**
   * Called when a mod approves a post. Returns true if the post should be
   * (re)checked: it was never handled, or it was only skipped because it was
   * removed/filtered at the time. That skip record is cleared so the check can
   * run. Posts already replied to, drafted or skipped for other reasons stay
   * as they are, so the bot never answers twice.
   */
  async reopenAfterApproval(postId: string): Promise<boolean> {
    const record = await this.getRecord(postId);
    if (!record) return true;
    if (
      record.status === 'skipped' &&
      /^(on recheck: )?removed/.test(record.reason)
    ) {
      await this.kv.del(keys.record(postId));
      return true;
    }
    return false;
  }

  /** Devvit rules: remove everything stored about a deleted post. */
  async forgetPost(postId: string): Promise<void> {
    await this.kv.del(
      keys.draft(postId),
      keys.record(postId),
      keys.lock(postId)
    );
    await this.kv.zRem(keys.draftIndex, [postId]);
  }

  /** Newest drafts first. */
  async listRecentDrafts(count: number): Promise<Draft[]> {
    const members = await this.kv.zRange(keys.draftIndex, 0, count - 1, {
      by: 'rank',
      reverse: true,
    });
    const drafts = await Promise.all(
      members.map((m) => this.getDraft(m.member))
    );
    return drafts.filter((d): d is Draft => d !== null);
  }

  async getDraft(postId: string): Promise<Draft | null> {
    const raw = await this.kv.get(keys.draft(postId));
    return raw ? (JSON.parse(raw) as Draft) : null;
  }
}
