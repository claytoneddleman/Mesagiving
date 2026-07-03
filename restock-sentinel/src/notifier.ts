// Alerts: looping Mac sound, desktop notification, Discord webhook.
// Every alert path is best-effort and logged — a dead webhook must never
// stop a checkout.

import { spawn, type ChildProcess } from 'node:child_process';
import { log } from './logger.js';
import type { AlertEvent } from './types.js';

const IS_MAC = process.platform === 'darwin';
const SOUND = '/System/Library/Sounds/Sosumi.aiff';

let alarmProc: ChildProcess | null = null;
let alarmLooping = false;
let discordWebhookUrl: string | undefined;

export function initNotifier(webhookUrl?: string): void {
  discordWebhookUrl = webhookUrl;
}

/** Start a looping alarm. maxVolume is used for human-needed situations. */
export function startAlarm(maxVolume = false): void {
  if (!IS_MAC) {
    log('warn', 'alarm', 'Not on macOS — no audible alarm available.');
    return;
  }
  if (alarmLooping) return;
  alarmLooping = true;
  const playOnce = () => {
    if (!alarmLooping) return;
    alarmProc = spawn('afplay', maxVolume ? ['-v', '2', SOUND] : [SOUND]);
    alarmProc.on('exit', () => {
      alarmProc = null;
      if (alarmLooping) setTimeout(playOnce, 250);
    });
    alarmProc.on('error', (e) => {
      alarmLooping = false;
      log('warn', 'alarm', `afplay failed: ${e.message}`);
    });
  };
  playOnce();
  log('info', 'alarm', `Alarm started${maxVolume ? ' (max volume)' : ''} — press "x" to silence.`);
}

export function stopAlarm(): void {
  alarmLooping = false;
  if (alarmProc) {
    alarmProc.kill();
    alarmProc = null;
  }
}

function desktopNotify(title: string, body: string): void {
  if (!IS_MAC) return;
  // osascript is built into macOS; no notifier dependency needed.
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const child = spawn('osascript', [
    '-e',
    `display notification "${esc(body)}" with title "${esc(title)}" sound name "Sosumi"`,
  ]);
  child.on('error', (e) => log('warn', 'notify', `osascript failed: ${e.message}`));
}

async function discordNotify(content: string): Promise<void> {
  if (!discordWebhookUrl) return;
  try {
    const res = await fetch(discordWebhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) log('warn', 'discord', `Webhook returned HTTP ${res.status}`);
  } catch (e) {
    log('warn', 'discord', `Webhook POST failed: ${(e as Error).message}`);
  }
}

const EVENT_LABEL: Record<AlertEvent, string> = {
  'stock-detected': '🟢 STOCK DETECTED',
  'checkout-started': '🛒 Checkout started',
  'order-placed': '✅ ORDER PLACED',
  'checkout-failed': '❌ Checkout failed',
  'human-needed': '🚨 HUMAN NEEDED',
  'session-halted': '🛑 SESSION HALTED',
};

export interface AlertInfo {
  product?: string;
  price?: number;
  url?: string;
  detail?: string;
}

/**
 * Fire an alert on every channel. Loud looping sound for the events that
 * need you at the machine; single-shot channels for the informational ones.
 */
export function alert(event: AlertEvent, info: AlertInfo): void {
  const label = EVENT_LABEL[event];
  const parts = [
    label,
    info.product,
    info.price !== undefined ? `$${info.price.toFixed(2)}` : undefined,
    info.detail,
    info.url,
    new Date().toLocaleString(),
  ].filter(Boolean);
  const message = parts.join(' | ');

  log('info', 'alert', message);
  desktopNotify(label, [info.product, info.detail].filter(Boolean).join(' — ') || message);
  void discordNotify(message);

  if (event === 'stock-detected' || event === 'order-placed') startAlarm(false);
  if (event === 'human-needed' || event === 'checkout-failed') startAlarm(true);
}
