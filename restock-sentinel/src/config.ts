// Config loading + validation. Fails loudly with the exact field that's wrong.

import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, ProductConfig, Settings } from './types.js';
import { getAdapter } from './adapters/index.js';

const DEFAULTS: Settings = {
  defaultIntervalSeconds: 10,
  maxConcurrentCheckouts: 1,
  maxOrdersPerSession: 3,
  cooldownSeconds: 120,
  headless: false,
  userDataDir: './data/profile',
  dataDir: './data',
};

export function configPath(): string {
  return process.env.SENTINEL_CONFIG ?? path.resolve('config.json');
}

export function loadConfig(): AppConfig {
  const file = configPath();
  if (!fs.existsSync(file)) {
    throw new Error(
      `Config not found at ${file}. Copy config.example.json to config.json and edit it.`
    );
  }
  let raw: any;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`Config ${file} is not valid JSON: ${(e as Error).message}`);
  }

  const settings: Settings = { ...DEFAULTS, ...(raw.settings ?? {}) };
  settings.userDataDir = path.resolve(settings.userDataDir);
  settings.dataDir = path.resolve(settings.dataDir);
  // One checkout at a time is a safety feature, not a suggestion — but allow
  // an explicit override, floored at 1.
  settings.maxConcurrentCheckouts = Math.max(1, settings.maxConcurrentCheckouts);

  if (!Array.isArray(raw.products) || raw.products.length === 0) {
    throw new Error('Config needs a non-empty "products" array.');
  }

  const seen = new Set<string>();
  const products: ProductConfig[] = raw.products.map((p: any, i: number) => {
    const where = `products[${i}]${p?.id ? ` (${p.id})` : ''}`;
    for (const field of ['id', 'name', 'url', 'adapter'] as const) {
      if (typeof p?.[field] !== 'string' || !p[field]) {
        throw new Error(`${where}: missing or non-string "${field}"`);
      }
    }
    if (seen.has(p.id)) throw new Error(`${where}: duplicate id "${p.id}"`);
    seen.add(p.id);
    getAdapter(p.adapter); // throws with a helpful message if unknown
    if (typeof p.maxPrice !== 'number' || p.maxPrice <= 0) {
      throw new Error(`${where}: "maxPrice" must be a positive number`);
    }
    if (p.mode !== 'alert' && p.mode !== 'auto') {
      throw new Error(`${where}: "mode" must be "alert" or "auto"`);
    }
    if (p.finalStep && p.finalStep !== 'review' && p.finalStep !== 'full-send') {
      throw new Error(`${where}: "finalStep" must be "review" or "full-send"`);
    }
    return {
      id: p.id,
      name: p.name,
      url: p.url,
      adapter: p.adapter,
      intervalSeconds: p.intervalSeconds,
      maxPrice: p.maxPrice,
      mode: p.mode,
      finalStep: p.finalStep ?? 'review',
      enabled: p.enabled !== false,
    };
  });

  return { settings, products };
}

/** Effective interval for a product with ±20% jitter, in milliseconds. */
export function jitteredIntervalMs(cfg: AppConfig, p: ProductConfig): number {
  const base = (p.intervalSeconds ?? cfg.settings.defaultIntervalSeconds) * 1000;
  return Math.round(base * (0.8 + Math.random() * 0.4));
}
