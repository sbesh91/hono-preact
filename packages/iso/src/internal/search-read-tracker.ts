import type { SearchReads } from './search-reads.js';

/**
 * Records which search params a loader, its schema and its middleware read.
 * Server-only: the browser receives the names with the value.
 */
export class SearchReadTracker {
  #names = new Set<string>();
  #all = false;

  get reads(): SearchReads {
    return this.#all ? '*' : this.#names;
  }

  /**
   * `searchParams`, recording every name read from it. A name that is absent
   * counts: adding it to the URL changes what the reader saw. Listing the names
   * (a spread, `Object.keys`, `JSON.stringify`) depends on every param.
   */
  track(searchParams: Record<string, string>): Record<string, string> {
    const read = (name: string | symbol) => {
      if (typeof name === 'string') this.#names.add(name);
    };
    return new Proxy(searchParams, {
      get: (target, name, receiver) => {
        read(name);
        return Reflect.get(target, name, receiver);
      },
      has: (target, name) => {
        read(name);
        return Reflect.has(target, name);
      },
      getOwnPropertyDescriptor: (target, name) => {
        read(name);
        return Reflect.getOwnPropertyDescriptor(target, name);
      },
      ownKeys: (target) => {
        this.#all = true;
        return Reflect.ownKeys(target);
      },
    });
  }
}
