// A small cache in memory for the metrics routes. It holds a fixed number of
// entries, because a public caller chooses the date range and so the key.

export interface BoundedCache<T> {
  /** The value stored under `key`, while it is fresh. */
  get(key: string): T | undefined;
  /** Stores `value`, after removing what has expired and, when full, the oldest entry. */
  set(key: string, value: T): void;
  /** Entries held now, expired ones included until the next `set`. */
  readonly size: number;
}

export function createBoundedCache<T>(opts: {
  maxEntries: number;
  ttlMs: number;
  /** The clock. Tests pass their own. */
  now?: () => number;
}): BoundedCache<T> {
  const now = opts.now ?? Date.now;
  // A Map lists its keys in the order they were added: the first is the oldest.
  const entries = new Map<string, { until: number; value: T }>();

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.until > now()) return entry.value;
      entries.delete(key);
      return undefined;
    },
    set(key, value) {
      // Nothing that is never fresh, or that may not be held, is stored.
      if (opts.ttlMs <= 0 || opts.maxEntries <= 0) return;
      const time = now();
      // Stored again, a key counts as new.
      entries.delete(key);
      for (const [held, entry] of entries) {
        if (entry.until <= time) entries.delete(held);
      }
      while (entries.size >= opts.maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
      entries.set(key, { until: time + opts.ttlMs, value });
    },
    get size() {
      return entries.size;
    },
  };
}
