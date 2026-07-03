#!/usr/bin/env npx tsx
// Restock Sentinel CLI. Run with: npx tsx src/index.ts <command>

import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, configPath } from './config.js';
import { startEngine } from './engine.js';
import { loginFlow } from './browser.js';
import { getAdapter, listAdapters } from './adapters/index.js';
import { Control } from './control.js';
import { renderStatusTable } from './statusTable.js';
import { testDetect, dryRun } from './dryrun.js';
import type { PersistedState } from './types.js';

const HELP = `Restock Sentinel — multi-product restock monitor + checkout

Usage: npx tsx src/index.ts <command>

  start [--headless]     Start monitoring (headless = alert-only monitoring)
  login <adapter>        First-run: open a window to log in (${listAdapters().join(', ')})
  status                 Table of products: state, last check, last result
  arm <id>               Re-arm a LOCKED/paused product back to MONITORING
  disarm <id>            Lock a product so it will not check out
  pause [id]             Pause one product, or all if no id
  resume [id]            Resume one product, or all if no id
  kill                   Kill switch: halt a running engine instantly
  test-detect <id>       Run both detection tiers once, print the verdict
  dry-run <id>           Walk the checkout flow highlighting each element,
                         clicking nothing
  list                   Show configured products and adapters
  help                   This text

While "start" runs, keys: [k]ill  [r]esume after challenge  [p]ause all
[x] silence alarm  [s]tatus. Config: ${configPath()}
`;

function dataDir(): string {
  try {
    return loadConfig().settings.dataDir;
  } catch {
    return path.resolve('data'); // config missing/broken — still allow kill
  }
}

function requireArg(name: string): string {
  const v = process.argv[3];
  if (!v) {
    console.error(`Missing <${name}>. Try: npx tsx src/index.ts list`);
    process.exit(1);
  }
  return v;
}

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? 'help';
  switch (cmd) {
    case 'start':
      await startEngine({ headless: process.argv.includes('--headless') });
      break;

    case 'login': {
      const adapter = getAdapter(requireArg('adapter'));
      const cfg = loadConfig();
      await loginFlow(cfg.settings, adapter.loginUrl);
      process.exit(0);
      break;
    }

    case 'status': {
      const cfg = loadConfig();
      const statusFile = path.join(cfg.settings.dataDir, 'status.json');
      let state: PersistedState | null = null;
      let live = false;
      if (fs.existsSync(statusFile)) {
        try {
          const s = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
          if (Date.now() - Date.parse(s.updatedAt) < 10_000) {
            state = s.state;
            live = true;
          }
        } catch { /* fall through to state.json */ }
      }
      if (!state) {
        const stateFile = path.join(cfg.settings.dataDir, 'state.json');
        state = fs.existsSync(stateFile)
          ? JSON.parse(fs.readFileSync(stateFile, 'utf8'))
          : { session: { ordersPlaced: 0, totalSpend: 0, halted: false }, products: {} };
      }
      console.log(live ? '(engine running)\n' : '(engine NOT running — last saved state)\n');
      console.log(renderStatusTable(cfg, state!));
      break;
    }

    case 'arm':
    case 'disarm':
      Control.enqueue(dataDir(), { cmd, productId: requireArg('product-id') });
      console.log(`Queued "${cmd}" for ${process.argv[3]} — applies within ~1s if the engine is running, otherwise at next start.`);
      break;

    case 'pause':
    case 'resume': {
      const id = process.argv[3];
      Control.enqueue(
        dataDir(),
        id ? { cmd, productId: id } : { cmd: `${cmd}-all` as 'pause-all' | 'resume-all' }
      );
      console.log(`Queued "${cmd}${id ? ` ${id}` : ' (all)'}".`);
      break;
    }

    case 'kill':
      Control.dropKillFile(dataDir());
      console.log('KILL file dropped — a running engine halts within ~0.5s.');
      break;

    case 'test-detect':
      await testDetect(requireArg('product-id'));
      process.exit(0);
      break;

    case 'dry-run':
      await dryRun(requireArg('product-id'));
      process.exit(0);
      break;

    case 'list': {
      const cfg = loadConfig();
      console.log(`Adapters: ${listAdapters().join(', ')}\n`);
      for (const p of cfg.products) {
        console.log(
          `  ${p.id.padEnd(12)} ${p.mode.padEnd(6)} ${(p.finalStep ?? 'review').padEnd(9)} ` +
            `max $${String(p.maxPrice).padEnd(7)} ${p.enabled ? '' : '(disabled) '}${p.name}`
        );
      }
      break;
    }

    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      break;

    default:
      console.error(`Unknown command "${cmd}".\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(`\nFATAL: ${(e as Error).message}`);
  process.exit(1);
});
