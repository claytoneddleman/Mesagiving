// Control plane: kill switch, freeze/resume, keypresses, and the file-based
// command inbox that lets the CLI talk to a running engine.
//
// Kill switch, two ways, both instant from any state:
//   1. Press "k" in the terminal running `start`.
//   2. `npx tsx src/index.ts kill` from any other terminal — drops a KILL
//      file that the engine watches.

import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger.js';
import { startAlarm, stopAlarm } from './notifier.js';

export type InboxCommand =
  | { cmd: 'arm' | 'disarm' | 'pause' | 'resume'; productId: string }
  | { cmd: 'pause-all' | 'resume-all' };

export class Control {
  /** Set once, never unset. Every loop and every checkout action checks it. */
  killed = false;
  /** Set when a CAPTCHA/waiting room freezes everything; cleared by "r". */
  frozen = false;
  private frozenWaiters: Array<() => void> = [];
  private killFile: string;
  private inboxDir: string;
  private watchers: NodeJS.Timeout[] = [];
  onKill: () => void = () => {};

  constructor(dataDir: string) {
    this.killFile = path.join(dataDir, 'KILL');
    this.inboxDir = path.join(dataDir, 'inbox');
    fs.mkdirSync(this.inboxDir, { recursive: true });
    // A leftover KILL file from a previous session must not instantly kill
    // this one — clear it at boot and say so.
    if (fs.existsSync(this.killFile)) {
      fs.unlinkSync(this.killFile);
      log('info', 'control', 'Cleared stale KILL file from a previous session.');
    }
  }

  // ---- kill switch ----

  kill(reason: string): void {
    if (this.killed) return;
    this.killed = true;
    log('warn', 'control', `KILL SWITCH: ${reason} — halting everything.`);
    stopAlarm();
    this.thaw(); // wake anything blocked on a freeze so it can observe `killed`
    this.onKill();
  }

  /** Throw if killed — sprinkled between every checkout action. */
  assertAlive(): void {
    if (this.killed) throw new Error('kill switch engaged');
  }

  watchKillFile(): void {
    const t = setInterval(() => {
      if (fs.existsSync(this.killFile)) {
        fs.unlinkSync(this.killFile);
        this.kill('KILL file found (CLI kill command)');
      }
    }, 500);
    t.unref();
    this.watchers.push(t);
  }

  /** Used by the CLI `kill` command (separate process). */
  static dropKillFile(dataDir: string): void {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'KILL'), new Date().toISOString());
  }

  // ---- freeze (CAPTCHA / waiting room) ----

  freeze(reason: string): void {
    if (this.frozen || this.killed) return;
    this.frozen = true;
    log('warn', 'control', `FROZEN: ${reason}. Clear it in the browser, then press "r" to resume.`);
    startAlarm(true);
  }

  thaw(): void {
    if (!this.frozen && this.frozenWaiters.length === 0) return;
    this.frozen = false;
    stopAlarm();
    for (const w of this.frozenWaiters.splice(0)) w();
    log('info', 'control', 'Resumed.');
  }

  /** Await this anywhere a loop should hold its breath during a freeze. */
  whileFrozen(): Promise<void> {
    if (!this.frozen) return Promise.resolve();
    return new Promise((resolve) => this.frozenWaiters.push(resolve));
  }

  // ---- keypresses ----

  attachKeys(printStatus: () => void): void {
    if (!process.stdin.isTTY) {
      log('warn', 'control', 'No TTY — keypress controls unavailable (CLI kill still works).');
      return;
    }
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    log(
      'info',
      'control',
      'Keys: [k]ill  [r]esume after challenge  [p]ause all  [x] silence alarm  [s]tatus'
    );
    process.stdin.on('data', (key: string) => {
      switch (key) {
        case 'k':
        case '\u0003': // Ctrl+C
          this.kill(key === 'k' ? 'keypress "k"' : 'Ctrl+C');
          break;
        case 'r':
          this.thaw();
          break;
        case 'p':
          this.enqueueLocal({ cmd: 'pause-all' });
          break;
        case 'x':
          stopAlarm();
          break;
        case 's':
          printStatus();
          break;
      }
    });
  }

  // ---- CLI → engine command inbox ----

  private localQueue: InboxCommand[] = [];

  private enqueueLocal(cmd: InboxCommand): void {
    this.localQueue.push(cmd);
  }

  /** CLI side: drop a command file for the engine (or for the next boot). */
  static enqueue(dataDir: string, cmd: InboxCommand): void {
    const dir = path.join(dataDir, 'inbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
    fs.writeFileSync(file, JSON.stringify(cmd));
  }

  /** Engine side: poll the inbox and hand commands to the engine. */
  watchInbox(handle: (cmd: InboxCommand) => void): void {
    const t = setInterval(() => {
      for (const cmd of this.localQueue.splice(0)) handle(cmd);
      let files: string[];
      try {
        files = fs.readdirSync(this.inboxDir).sort();
      } catch {
        return;
      }
      for (const f of files) {
        const full = path.join(this.inboxDir, f);
        try {
          const cmd = JSON.parse(fs.readFileSync(full, 'utf8')) as InboxCommand;
          fs.unlinkSync(full);
          handle(cmd);
        } catch (e) {
          log('warn', 'control', `Bad inbox command ${f}: ${(e as Error).message}`);
          try {
            fs.unlinkSync(full);
          } catch {}
        }
      }
    }, 1000);
    t.unref();
    this.watchers.push(t);
  }

  stopWatchers(): void {
    for (const t of this.watchers.splice(0)) clearInterval(t);
  }
}
