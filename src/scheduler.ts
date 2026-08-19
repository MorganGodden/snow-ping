import cron from 'node-cron';
import type { JobName } from './domain/types.js';
import type { Logger } from './logger.js';
import { AsyncLock } from './lib/lock.js';
import type { StateStore } from './lib/state.js';
import { todayLondon } from './lib/time.js';

export type JobRunner = () => Promise<void>;

export interface ScheduledJob {
  name: JobName;
  /** node-cron expression, evaluated in Europe/London — see registerCron. */
  cronExpr: string;
  run: JobRunner;
}

/**
 * Owns cron registration, the boot-time catch-up pass (§15), and a single
 * in-process lock so cron and a manual `npm run job` invocation can never
 * interleave.
 */
export class Scheduler {
  #lock = new AsyncLock();
  #logger: Logger;
  #state: StateStore;
  #jobs: ScheduledJob[];

  constructor(jobs: ScheduledJob[], state: StateStore, logger: Logger) {
    this.#jobs = jobs;
    this.#state = state;
    this.#logger = logger;
  }

  registerCron(): void {
    for (const job of this.#jobs) {
      cron.schedule(job.cronExpr, () => void this.runJob(job.name), { timezone: 'Europe/London' });
      this.#logger.info('registered cron job', { job: job.name, cronExpr: job.cronExpr });
    }
  }

  /** Resolves true if the job completed without throwing, false if it failed — never rejects. */
  async runJob(name: JobName): Promise<boolean> {
    const job = this.#jobs.find((j) => j.name === name);
    if (!job) throw new Error(`unknown job: ${name}`);

    return this.#lock.withLock(async () => {
      const today = todayLondon();
      this.#logger.info('job starting', { job: name, today });
      try {
        await job.run();
        await this.#state.recordRun(name, today);
        this.#logger.info('job finished', { job: name, today });
        return true;
      } catch (err) {
        this.#logger.error('job failed', { job: name, today, err });
        return false;
      }
    });
  }

  /** §15: on boot, run any job that hasn't run yet today, but only within today's catch-up window. */
  async catchUpMissedRuns(withinCatchUpWindow: boolean): Promise<void> {
    const today = todayLondon();
    for (const job of this.#jobs) {
      if (this.#state.hasRunToday(job.name, today)) continue;
      if (!withinCatchUpWindow) {
        this.#logger.warn('skipping missed job — past today\'s catch-up window', { job: job.name, today });
        continue;
      }
      this.#logger.info('running missed job late', { job: job.name, today });
      await this.runJob(job.name);
    }
  }
}
