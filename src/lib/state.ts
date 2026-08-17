import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { JobName } from '../domain/types.js';

export interface JobRunRecord {
  lastRunDate: string; // yyyy-mm-dd in Europe/London
  lastRunAt: string; // ISO instant
}

export type State = Partial<Record<JobName, JobRunRecord>>;

/**
 * Run-bookkeeping cache, not a data store — Notion remains the source of truth.
 * Tracks "did today's job already run" so cron and manual re-triggers stay idempotent.
 */
export class StateStore {
  #path: string;
  #state: State = {};
  #loaded = false;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.#path, 'utf8');
      this.#state = JSON.parse(raw) as State;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.#state = {};
    }
    this.#loaded = true;
  }

  #assertLoaded(): void {
    if (!this.#loaded) throw new Error('StateStore: call load() before use');
  }

  getLastRun(job: JobName): JobRunRecord | undefined {
    this.#assertLoaded();
    return this.#state[job];
  }

  hasRunToday(job: JobName, todayDate: string): boolean {
    return this.getLastRun(job)?.lastRunDate === todayDate;
  }

  async recordRun(job: JobName, todayDate: string, at: Date = new Date()): Promise<void> {
    this.#assertLoaded();
    this.#state[job] = { lastRunDate: todayDate, lastRunAt: at.toISOString() };
    await mkdir(dirname(this.#path), { recursive: true });
    await writeFile(this.#path, JSON.stringify(this.#state, null, 2), 'utf8');
  }
}
