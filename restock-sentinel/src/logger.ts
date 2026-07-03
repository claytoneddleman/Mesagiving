// Timestamped session log file + console mirror, and screenshot helper.

import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';

let logFile: string | null = null;
let screenshotDir: string | null = null;

export function initLogger(dataDir: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logDir = path.join(dataDir, 'logs');
  screenshotDir = path.join(dataDir, 'screenshots', stamp);
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(screenshotDir, { recursive: true });
  logFile = path.join(logDir, `session-${stamp}.log`);
  log('info', 'logger', `Session log: ${logFile}`);
  return logFile;
}

export function log(
  level: 'info' | 'warn' | 'error',
  scope: string,
  message: string
): void {
  const line = `${new Date().toISOString()} [${level.toUpperCase().padEnd(5)}] [${scope}] ${message}`;
  // eslint-disable-next-line no-console
  (level === 'error' ? console.error : console.log)(line);
  if (logFile) {
    try {
      fs.appendFileSync(logFile, line + '\n');
    } catch {
      /* never let logging crash a loop */
    }
  }
}

/** Screenshot into the session folder. Never throws — failures are logged. */
export async function snap(page: Page, label: string): Promise<string | null> {
  if (!screenshotDir) return null;
  const file = path.join(
    screenshotDir,
    `${new Date().toISOString().replace(/[:.]/g, '-')}-${label.replace(/[^\w-]+/g, '_')}.png`
  );
  try {
    await page.screenshot({ path: file, fullPage: false });
    log('info', 'snap', `Saved screenshot ${file}`);
    return file;
  } catch (e) {
    log('warn', 'snap', `Screenshot "${label}" failed: ${(e as Error).message}`);
    return null;
  }
}
