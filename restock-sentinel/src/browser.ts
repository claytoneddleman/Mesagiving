// Persistent browser context management + first-run login flow.
// One Chromium profile holds your logins, cookies, and saved payment across
// runs. Credentials and card numbers never touch this app or its config —
// they live only in the retailer account inside the browser profile.

import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { log } from './logger.js';
import type { Settings } from './types.js';

let context: BrowserContext | null = null;

export async function getContext(settings: Settings): Promise<BrowserContext> {
  if (context) return context;
  const firstRun = !fs.existsSync(settings.userDataDir);
  if (firstRun) {
    log(
      'warn',
      'browser',
      `Profile dir ${settings.userDataDir} is new — run "login <adapter>" first ` +
        `so checkout has a signed-in session with saved address/payment.`
    );
  }
  context = await chromium.launchPersistentContext(settings.userDataDir, {
    headless: settings.headless,
    viewport: null, // use the real window size — looks and behaves like a normal browser
    args: ['--disable-blink-features=AutomationControlled'],
  });
  context.setDefaultTimeout(15_000);
  context.on('close', () => {
    context = null;
  });
  log(
    'info',
    'browser',
    `Chromium ${settings.headless ? 'headless' : 'headed'} with profile ${settings.userDataDir}`
  );
  return context;
}

export async function closeContext(): Promise<void> {
  if (context) {
    await context.close().catch(() => {});
    context = null;
  }
}

/**
 * Bring the browser window to the user's attention. bringToFront() raises
 * the tab; the osascript nudge raises the app itself over other apps (Mac).
 */
export async function summonHuman(page: Page): Promise<void> {
  await page.bringToFront().catch(() => {});
  if (process.platform === 'darwin') {
    spawn('osascript', ['-e', 'tell application "Chromium" to activate']).on('error', () => {});
  }
}

/**
 * First-run login: open the retailer's account page headed, let the user log
 * in manually, and persist the session in the profile. Resolves when the
 * user presses Enter in the terminal.
 */
export async function loginFlow(settings: Settings, loginUrl: string): Promise<void> {
  const ctx = await getContext({ ...settings, headless: false });
  const page = await ctx.newPage();
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
  // eslint-disable-next-line no-console
  console.log(
    '\nA browser window is open. Log in to the retailer, make sure your shipping\n' +
      'address and payment method are saved on the account, then come back here.\n' +
      'Press Enter when done...'
  );
  await new Promise<void>((resolve) => process.stdin.once('data', () => resolve()));
  await closeContext();
  log('info', 'browser', 'Login session saved to profile.');
}

/**
 * Wait for a page to settle: DOM loaded, then network idle with a hard
 * timeout fallback (some pages never go idle — analytics beacons etc.),
 * then a short settle pause so late JS can flip button states.
 */
export async function waitForSettle(page: Page, timeoutMs = 8000): Promise<void> {
  await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {
    log('info', 'browser', `networkidle not reached in ${timeoutMs}ms — continuing anyway.`);
  });
  await page.waitForTimeout(400);
}

/** Small randomized pause between actions, roughly human-fast (150–500ms). */
export function humanDelay(): Promise<void> {
  return new Promise((r) => setTimeout(r, 150 + Math.random() * 350));
}
