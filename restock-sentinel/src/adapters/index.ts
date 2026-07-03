// Adapter registry. Add new adapters here after copying _template.ts.

import type { Adapter } from './types.js';
import { target } from './target.js';
import { walmart } from './walmart.js';

const registry = new Map<string, Adapter>([
  [target.name, target],
  [walmart.name, walmart],
]);

export function getAdapter(name: string): Adapter {
  const a = registry.get(name);
  if (!a) {
    throw new Error(
      `Unknown adapter "${name}". Registered: ${[...registry.keys()].join(', ')}. ` +
        `Did you add it to src/adapters/index.ts?`
    );
  }
  return a;
}

export function listAdapters(): string[] {
  return [...registry.keys()];
}
