// The engine: wires config, browser, state, control, monitors and the
// checkout executor together for the `start` command.

import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { initLogger, log } from './logger.js';
import { initNotifier, alert, stopAlarm } from './notifier.js';
import { StateStore } from './stateStore.js';
import { Control, type InboxCommand } from './control.js';
import { getContext, closeContext } from './browser.js';
import { getAdapter } from './adapters/index.js';
import { ProductMonitor } from './monitor.js';
import { CheckoutExecutor } from './checkout.js';
import { renderStatusTable } from './statusTable.js';
import type { ProductConfig, StockResult } from './types.js';

/** Re-alert at most every 5 minutes while an alert-only product stays in stock. */
const REALERT_MS = 5 * 60_000;

export async function startEngine(opts: { headless?: boolean }): Promise<void> {
  const cfg = loadConfig();
  if (opts.headless) cfg.settings.headless = true;
  fs.mkdirSync(cfg.settings.dataDir, { recursive: true });
  initLogger(cfg.settings.dataDir);
  initNotifier(cfg.settings.discordWebhookUrl);
  if (cfg.settings.headless) {
    log('warn', 'engine', 'HEADLESS mode: intended for alert-only monitoring. ' +
      'Checkout and challenge-recovery want a headed window you can grab.');
  }

  const store = new StateStore(cfg.settings.dataDir);
  const control = new Control(cfg.settings.dataDir);
  store.reconcile(cfg.products);

  if (store.session.halted) {
    log('warn', 'engine',
      `Previous session was HALTED (${store.session.haltReason}). ` +
      `Session counters carry over; delete ${path.join(cfg.settings.dataDir, 'state.json')} ` +
      `to start a fresh session on purpose.`);
    store.session.halted = false;
    store.session.haltReason = undefined;
    store.save();
  }

  const context = await getContext(cfg.settings);
  const executor = new CheckoutExecutor(cfg, context, store, control, getAdapter);

  // ---- detection handling ----
  const onDetected = (p: ProductConfig, res: StockResult): void => {
    const rt = store.product(p.id);
    if (p.mode === 'alert') {
      const last = rt.lastAlertAt ? Date.parse(rt.lastAlertAt) : 0;
      if (Date.now() - last >= REALERT_MS) {
        rt.lastAlertAt = new Date().toISOString();
        store.save();
        alert('stock-detected', { product: p.name, price: res.price, url: p.url, detail: res.reason });
      } else {
        log('info', p.id, `Still in stock (${res.reason}) — alert throttled.`);
      }
      return;
    }
    // auto mode
    if (rt.state !== 'MONITORING') return; // already in flight or locked
    store.setState(p.id, 'DETECTED', res.reason);
    alert('stock-detected', { product: p.name, price: res.price, url: p.url, detail: res.reason });
    executor.enqueue(p, res);
  };

  // ---- monitors, staggered so checks never fire simultaneously ----
  const enabled = cfg.products.filter((p) => p.enabled);
  const monitors = enabled.map(
    (p) => new ProductMonitor(cfg, p, getAdapter(p.adapter), context, store, control, onDetected)
  );
  const loops = monitors.map((m, i) => {
    const interval = (m.product.intervalSeconds ?? cfg.settings.defaultIntervalSeconds) * 1000;
    const stagger = (i / Math.max(1, monitors.length)) * interval + Math.random() * 500;
    return m.run(stagger);
  });
  log('info', 'engine', `Monitoring ${monitors.length} product(s). ` +
    `Caps: ${cfg.settings.maxOrdersPerSession} orders` +
    (cfg.settings.maxSpendPerSession ? `, $${cfg.settings.maxSpendPerSession} spend` : '') +
    ' per session.');

  // ---- CLI command handling ----
  const handleCommand = (cmd: InboxCommand): void => {
    const apply = (id: string, action: 'arm' | 'disarm' | 'pause' | 'resume') => {
      if (!cfg.products.some((p) => p.id === id)) {
        log('warn', 'engine', `Command ${action}: unknown product "${id}"`);
        return;
      }
      const rt = store.product(id);
      switch (action) {
        case 'arm':
          rt.cooldownUntil = undefined;
          store.setState(id, 'MONITORING', 'manually armed');
          break;
        case 'disarm':
          store.setState(id, 'LOCKED', 'manually disarmed');
          break;
        case 'pause':
          if (rt.state !== 'LOCKED') store.setState(id, 'PAUSED', 'manually paused');
          break;
        case 'resume':
          if (rt.state === 'PAUSED') store.setState(id, 'MONITORING', 'resumed');
          break;
      }
    };
    if ('productId' in cmd) {
      apply(cmd.productId, cmd.cmd);
    } else if (cmd.cmd === 'pause-all') {
      for (const p of cfg.products) apply(p.id, 'pause');
      log('info', 'engine', 'All products paused.');
    } else {
      for (const p of cfg.products) apply(p.id, 'resume');
      log('info', 'engine', 'All paused products resumed.');
    }
  };

  control.watchInbox(handleCommand);
  control.watchKillFile();
  control.attachKeys(() => console.log('\n' + renderStatusTable(cfg, store.snapshot()) + '\n'));

  // ---- status file for the `status` CLI command ----
  const statusFile = path.join(cfg.settings.dataDir, 'status.json');
  const statusTimer = setInterval(() => {
    try {
      fs.writeFileSync(
        statusFile,
        JSON.stringify({ updatedAt: new Date().toISOString(), pid: process.pid, state: store.snapshot() })
      );
    } catch { /* non-fatal */ }
  }, 2000);
  statusTimer.unref();

  // ---- shutdown ----
  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(statusTimer);
    control.stopWatchers();
    stopAlarm();
    store.save();
    await closeContext();
    log('info', 'engine', 'Shutdown complete.');
    process.exit(0);
  };
  control.onKill = () => void shutdown();
  process.on('SIGINT', () => control.kill('SIGINT'));
  process.on('SIGTERM', () => control.kill('SIGTERM'));

  await Promise.allSettled(loops);
  if (!control.killed) await shutdown();
}
