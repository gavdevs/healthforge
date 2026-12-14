// Vitest global setup — one job: keep `localStorage` working in the DOM tests.
//
// Node 26 ships a `localStorage` global of its own (backed by the
// `--localstorage-file` flag). Vitest's jsdom environment keeps that accessor
// when it installs the DOM's globals, so the browser Storage the component
// tests expect is shadowed: reading the global yields `undefined` (Node's own
// "localStorage is not available because --localstorage-file was not provided",
// silently) and every `setItem` on it throws. That is the 11-failure red gate
// on the three `-workouts.*` route tests, and it is a harness fault, not an app
// one — under Node 22 the DOM's storage wins and every test passes untouched.
//
// So: probe the global, and only when it is missing or has no `setItem` do we
// install a minimal in-memory Storage over it. The app stores nothing but a
// remembered band ROM string, so a real file-backed store would only leak state
// between runs without pinning anything more.

class MemoryStorage implements Storage {
  readonly #items = new Map<string, string>();

  get length(): number {
    return this.#items.size;
  }

  clear(): void {
    this.#items.clear();
  }

  getItem(key: string): string | null {
    const value = this.#items.get(key);
    return value === undefined ? null : value;
  }

  key(index: number): string | null {
    const keys = [...this.#items.keys()];
    return keys[index] ?? null;
  }

  removeItem(key: string): void {
    this.#items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.#items.set(key, String(value));
  }
}

function usableStorage(name: 'localStorage' | 'sessionStorage'): boolean {
  try {
    const store = (globalThis as unknown as Record<string, Storage | undefined>)[name];
    return store != null && typeof store.setItem === 'function';
  } catch {
    // Node's accessor throws without its flag — same conclusion: not usable.
    return false;
  }
}

for (const name of ['localStorage', 'sessionStorage'] as const) {
  if (usableStorage(name)) continue;
  Object.defineProperty(globalThis, name, {
    value: new MemoryStorage(),
    configurable: true,
    writable: true,
  });
}
