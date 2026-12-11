import { describe, expect, it } from 'vitest';
import { createBoundedCache } from './cache.ts';

/** A cache of at most 3 entries that live 100 ms, on a clock the test moves. */
function setup() {
  const clock = { time: 1000 };
  const cache = createBoundedCache<string>({
    maxEntries: 3,
    ttlMs: 100,
    now: () => clock.time,
  });
  return { cache, clock };
}

describe('the bounded cache', () => {
  it('returns a value while it is fresh, and not after', () => {
    const { cache, clock } = setup();
    cache.set('a', 'one');

    clock.time += 99;
    expect(cache.get('a')).toBe('one');
    clock.time += 1;
    expect(cache.get('a')).toBeUndefined();
    // Read after it expired, the entry is gone.
    expect(cache.size).toBe(0);
  });

  it('never holds more than its maximum, and drops the oldest entry first', () => {
    const { cache } = setup();
    for (const key of ['a', 'b', 'c', 'd', 'e']) cache.set(key, key);

    expect(cache.size).toBe(3);
    expect(['a', 'b', 'c', 'd', 'e'].map((key) => cache.get(key))).toEqual([
      undefined,
      undefined,
      'c',
      'd',
      'e',
    ]);
  });

  it('counts a key that is stored again as new', () => {
    const { cache } = setup();
    for (const key of ['a', 'b', 'c']) cache.set(key, key);
    cache.set('a', 'again');
    cache.set('d', 'd');

    // "b" was the oldest when "d" came.
    expect(cache.size).toBe(3);
    expect(cache.get('a')).toBe('again');
    expect(cache.get('b')).toBeUndefined();
  });

  it('removes every expired entry when a value is stored', () => {
    const { cache, clock } = setup();
    cache.set('a', 'a');
    cache.set('b', 'b');
    clock.time += 100;
    cache.set('c', 'c');

    expect(cache.size).toBe(1);
    expect(cache.get('c')).toBe('c');
  });

  it('stores nothing when a value would never be fresh', () => {
    const cache = createBoundedCache<string>({ maxEntries: 3, ttlMs: 0 });
    cache.set('a', 'a');

    expect(cache.size).toBe(0);
    expect(cache.get('a')).toBeUndefined();
  });
});
