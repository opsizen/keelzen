// In-memory LRU with dependency tags and a byte budget. Workers use the Cache API instead; same tag model.
interface Item<V> { value: V; tags: string[]; size: number }

export class LruCache<V> {
  private readonly map = new Map<string, Item<V>>();
  private readonly byTag = new Map<string, Set<string>>();
  private bytes = 0;
  constructor(private readonly maxItems: number, private readonly maxBytes: number) {}

  get(key: string): V | undefined {
    const it = this.map.get(key);
    if (!it) return undefined;
    this.map.delete(key);
    this.map.set(key, it);
    return it.value;
  }

  set(key: string, value: V, tags: string[], size: number): void {
    this.delete(key);
    if (size > this.maxBytes / 4) return;
    this.map.set(key, { value, tags, size });
    this.bytes += size;
    for (const t of tags) {
      let s = this.byTag.get(t);
      if (!s) this.byTag.set(t, (s = new Set()));
      s.add(key);
    }
    while (this.map.size > this.maxItems || this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  delete(key: string): void {
    const it = this.map.get(key);
    if (!it) return;
    this.map.delete(key);
    this.bytes -= it.size;
    for (const t of it.tags) {
      const s = this.byTag.get(t);
      s?.delete(key);
      if (s && !s.size) this.byTag.delete(t);
    }
  }

  purgeTag(tag: string): number {
    const keys = [...(this.byTag.get(tag) ?? [])];
    for (const k of keys) this.delete(k);
    return keys.length;
  }

  get size(): number {
    return this.map.size;
  }
}
