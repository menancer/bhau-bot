import type { KeyValueStore } from './replyStore.ts';

/** In-memory stand-in for the Devvit Redis client (tests only). */
export class FakeKv implements KeyValueStore {
  readonly data = new Map<string, string>();
  readonly zsets = new Map<string, Map<string, number>>();

  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }
  async set(key: string, value: string): Promise<string> {
    this.data.set(key, value);
    return 'OK';
  }
  async del(...keys: string[]): Promise<void> {
    for (const k of keys) this.data.delete(k);
  }
  async incrBy(key: string, value: number): Promise<number> {
    const next = Number(this.data.get(key) ?? '0') + value;
    this.data.set(key, String(next));
    return next;
  }
  async expire(): Promise<void> {}
  async zAdd(
    key: string,
    ...members: { member: string; score: number }[]
  ): Promise<number> {
    const z = this.zsets.get(key) ?? new Map<string, number>();
    for (const m of members) z.set(m.member, m.score);
    this.zsets.set(key, z);
    return members.length;
  }
  async zRange(
    key: string,
    start: number,
    stop: number,
    options: { by: 'rank'; reverse: boolean }
  ): Promise<{ member: string; score: number }[]> {
    const all = [...(this.zsets.get(key) ?? new Map<string, number>())]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score);
    if (options.reverse) all.reverse();
    return all.slice(start, stop + 1);
  }
  async zRem(key: string, members: string[]): Promise<number> {
    const z = this.zsets.get(key);
    let n = 0;
    for (const m of members) if (z?.delete(m)) n += 1;
    return n;
  }
  async zRemRangeByScore(
    key: string,
    min: number,
    max: number
  ): Promise<number> {
    const z = this.zsets.get(key);
    let n = 0;
    for (const [m, score] of z ?? []) {
      if (score >= min && score <= max) {
        z?.delete(m);
        n += 1;
      }
    }
    return n;
  }
}
