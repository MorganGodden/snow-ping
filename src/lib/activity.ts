import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { JobName } from '../domain/types.js';

export type RunTrigger = 'cron' | 'catch-up' | 'manual';

export interface RunRecord {
  job: JobName;
  trigger: RunTrigger;
  startedAt: string; // ISO instant
  finishedAt: string;
  ok: boolean;
  error?: string;
}

export interface ClaudeCallRecord {
  label: string;
  at: string; // ISO instant the call finished
  durationMs: number;
  ok: boolean;
  reason?: string;
  /** What the call would have cost on the API; the subscription isn't billed per call. */
  costUsd: number;
}

export interface LogEvent {
  ts: string;
  level: 'warn' | 'error';
  msg: string;
  job?: string;
  detail?: string;
}

interface Activity {
  runs: RunRecord[];
  claudeCalls: ClaudeCallRecord[];
  events: LogEvent[];
}

const LIMITS: Record<keyof Activity, number> = { runs: 300, claudeCalls: 300, events: 150 };
const SAVE_DELAY_MS = 2_000;

/**
 * What the dashboard shows: recent job runs (failures too, which state.json doesn't keep),
 * Claude calls, and warnings/errors. Newest first, capped, and saved beside state.json so it
 * survives restarts. Monitoring only: nothing reads it to decide what to run.
 */
export class ActivityLog {
  #path: string;
  #data: Activity = { runs: [], claudeCalls: [], events: [] };
  #saveTimer: NodeJS.Timeout | undefined;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.#path, 'utf8')) as Partial<Activity>;
      this.#data = { runs: raw.runs ?? [], claudeCalls: raw.claudeCalls ?? [], events: raw.events ?? [] };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        // A corrupt file only costs history; start fresh rather than refuse to boot.
        this.#data = { runs: [], claudeCalls: [], events: [] };
      }
    }
  }

  get runs(): readonly RunRecord[] {
    return this.#data.runs;
  }

  get claudeCalls(): readonly ClaudeCallRecord[] {
    return this.#data.claudeCalls;
  }

  get events(): readonly LogEvent[] {
    return this.#data.events;
  }

  addRun(run: RunRecord): void {
    this.#add('runs', run);
  }

  addClaudeCall(call: ClaudeCallRecord): void {
    this.#add('claudeCalls', call);
  }

  addEvent(event: LogEvent): void {
    this.#add('events', event);
  }

  #add<K extends keyof Activity>(key: K, item: Activity[K][number]): void {
    const list = this.#data[key] as Activity[K][number][];
    list.unshift(item);
    list.length = Math.min(list.length, LIMITS[key]);
    this.#scheduleSave();
  }

  #scheduleSave(): void {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined;
      void this.save().catch(() => undefined);
    }, SAVE_DELAY_MS);
    this.#saveTimer.unref();
  }

  async save(): Promise<void> {
    await mkdir(dirname(this.#path), { recursive: true });
    const tmp = `${this.#path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.#data), 'utf8');
    await rename(tmp, this.#path);
  }
}
