// Persistent state: per-product state machine + session totals.
// Written atomically (tmp + rename) so a crash can't corrupt it.

import fs from 'node:fs';
import path from 'node:path';
import type { PersistedState, ProductConfig, ProductRuntime, ProductState } from './types.js';
import { log } from './logger.js';

const EMPTY: PersistedState = {
  session: { ordersPlaced: 0, totalSpend: 0, halted: false },
  products: {},
};

export class StateStore {
  private file: string;
  private state: PersistedState;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    if (!fs.existsSync(this.file)) return structuredClone(EMPTY);
    try {
      return { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (e) {
      log('warn', 'state', `state.json unreadable (${(e as Error).message}) — starting fresh.`);
      return structuredClone(EMPTY);
    }
  }

  save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /**
   * Reconcile disk state with config at boot. Products mid-flight when the
   * process died (DETECTED/CARTING/CHECKOUT) return to MONITORING — the cart
   * may be stale and re-detection is cheap. LOCKED and PAUSED survive
   * restarts: a lock is a safety promise, not a runtime convenience.
   */
  reconcile(products: ProductConfig[]): void {
    for (const p of products) {
      const r = this.state.products[p.id] ?? this.freshRuntime(p);
      if (['DETECTED', 'CARTING', 'CHECKOUT'].includes(r.state)) {
        log('info', 'state', `${p.id}: was ${r.state} at shutdown — resuming as MONITORING.`);
        r.state = p.enabled ? 'MONITORING' : 'IDLE';
      }
      if (r.state === 'IDLE' && p.enabled) r.state = 'MONITORING';
      if (!p.enabled && !['LOCKED', 'PAUSED'].includes(r.state)) r.state = 'IDLE';
      this.state.products[p.id] = r;
    }
    this.save();
  }

  private freshRuntime(p: ProductConfig): ProductRuntime {
    return {
      state: p.enabled ? 'MONITORING' : 'IDLE',
      ordersPlaced: 0,
      checkoutAttempts: 0,
    };
  }

  product(id: string): ProductRuntime {
    if (!this.state.products[id]) {
      this.state.products[id] = { state: 'IDLE', ordersPlaced: 0, checkoutAttempts: 0 };
    }
    return this.state.products[id];
  }

  setState(id: string, state: ProductState, note?: string): void {
    const r = this.product(id);
    const prev = r.state;
    r.state = state;
    r.note = note;
    if (prev !== state) log('info', 'state', `${id}: ${prev} → ${state}${note ? ` (${note})` : ''}`);
    this.save();
  }

  recordCheck(id: string, result: string): void {
    const r = this.product(id);
    r.lastCheckAt = new Date().toISOString();
    r.lastResult = result;
    this.save();
  }

  /** True if the product is still cooling down after a checkout attempt. */
  inCooldown(id: string): boolean {
    const until = this.product(id).cooldownUntil;
    return !!until && new Date(until).getTime() > Date.now();
  }

  startCooldown(id: string, seconds: number): void {
    this.product(id).cooldownUntil = new Date(Date.now() + seconds * 1000).toISOString();
    this.save();
  }

  // ---- session totals / global caps ----

  get session() {
    return this.state.session;
  }

  recordOrder(id: string, total: number): void {
    const r = this.product(id);
    r.ordersPlaced += 1;
    this.state.session.ordersPlaced += 1;
    this.state.session.totalSpend += total;
    this.save();
  }

  recordAttempt(id: string): void {
    this.product(id).checkoutAttempts += 1;
    this.save();
  }

  haltSession(reason: string): void {
    this.state.session.halted = true;
    this.state.session.haltReason = reason;
    this.save();
  }

  /** Returns a halt reason if a global cap is hit, else null. */
  capBreached(maxOrders: number, maxSpend?: number): string | null {
    const s = this.state.session;
    if (s.ordersPlaced >= maxOrders) return `max orders per session reached (${maxOrders})`;
    if (maxSpend !== undefined && s.totalSpend >= maxSpend) {
      return `max spend per session reached ($${maxSpend})`;
    }
    return null;
  }

  snapshot(): PersistedState {
    return structuredClone(this.state);
  }
}
