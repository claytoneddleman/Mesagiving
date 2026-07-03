// Renders the product status table for `status` and the "s" hotkey.

import type { AppConfig, PersistedState } from './types.js';

function pad(s: string, w: number): string {
  return s.length > w ? s.slice(0, w - 1) + '…' : s.padEnd(w);
}

function ago(iso?: string): string {
  if (!iso) return '-';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export function renderStatusTable(cfg: AppConfig, state: PersistedState): string {
  const cols = [10, 24, 12, 6, 10, 44];
  const header = ['ID', 'NAME', 'STATE', 'MODE', 'LAST CHK', 'LAST RESULT / NOTE']
    .map((h, i) => pad(h, cols[i]))
    .join('  ');
  const lines = [header, '-'.repeat(header.length)];
  for (const p of cfg.products) {
    const r = state.products[p.id];
    const note = r?.note ?? r?.lastResult ?? '-';
    lines.push(
      [
        pad(p.id, cols[0]),
        pad(p.name, cols[1]),
        pad(r?.state ?? 'IDLE', cols[2]),
        pad(p.mode, cols[3]),
        pad(ago(r?.lastCheckAt), cols[4]),
        pad(note, cols[5]),
      ].join('  ')
    );
  }
  const s = state.session;
  lines.push(
    '',
    `Session: ${s.ordersPlaced} order(s), $${s.totalSpend.toFixed(2)} spent` +
      (s.halted ? `  •  HALTED: ${s.haltReason}` : '')
  );
  return lines.join('\n');
}
