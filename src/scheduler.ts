import cron from 'node-cron';
import type { JobName } from './domain/types.js';
import type { Logger } from './logger.js';
import { AsyncLock } from './lib/lock.js';
import type { ActivityLog, RunTrigger } from './lib/activity.js';
import type { StateStore } from './lib/state.js';
import { prevRun } from './lib/cron.js';
import { todayLondon } from './lib/time.js';

export type JobRunner = () => Promise<void>;

export interface ScheduledJob {
  name: JobName;
  /** node-cron expression, evaluated in Europe/London — see registerCron. */
  cronExpr: string;
  /** How the dashboard says cronExpr, e.g. "Daily 07:00". */
  schedule: string;
  run: JobRunner;
}

export interface RunningJob {
  name: JobName;
  trigger: RunTrigger;
  startedAt: Date;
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
  #activity: ActivityLog | undefined;
  #running: RunningJob | null = null;

  constructor(jobs: ScheduledJob[], state: StateStore, logger: Logger, activity?: ActivityLog) {
    this.#jobs = jobs;
    this.#state = state;
    this.#logger = logger;
    this.#activity = activity;
  }

  get jobs(): readonly ScheduledJob[] {
    return this.#jobs;
  }

  /** The job holding the lock right now, if any. */
  get running(): RunningJob | null {
    return this.#running;
  }

  registerCron(): void {
    for (const job of this.#jobs) {
      cron.schedule(job.cronExpr, () => void this.runJob(job.name, 'cron'), { timezone: 'Europe/London' });
      this.#logger.info('registered cron job', { job: job.name, cronExpr: job.cronExpr });
    }
  }

  /** Resolves true if the job completed without throwing, false if it failed — never rejects. */
  async runJob(name: JobName, trigger: RunTrigger = 'manual'): Promise<boolean> {
    const job = this.#jobs.find((j) => j.name === name);
    if (!job) throw new Error(`unknown job: ${name}`);

    return this.#lock.withLock(async () => {
      const today = todayLondon();
      const startedAt = new Date();
      this.#running = { name, trigger, startedAt };
      this.#logger.info('job starting', { job: name, today, trigger });
      try {
        await job.run();
        await this.#state.recordRun(name, today);
        this.#logger.info('job finished', { job: name, today });
        this.#recordAttempt(name, trigger, startedAt);
        return true;
      } catch (err) {
        this.#logger.error('job failed', { job: name, today, err });
        this.#recordAttempt(name, trigger, startedAt, err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        this.#running = null;
      }
    });
  }

  #recordAttempt(job: JobName, trigger: RunTrigger, startedAt: Date, error?: string): void {
    this.#activity?.addRun({
      job,
      trigger,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      ok: error === undefined,
      ...(error === undefined ? {} : { error }),
    });
  }

  /**
   * §15: on boot, run any job that was due earlier today and hasn't run, but only within today's
   * catch-up window. A job not due yet today is left to cron, and a job not scheduled today, such
   * as a weekly one, isn't owed a run at all.
   */
  async catchUpMissedRuns(withinCatchUpWindow: boolean, now: Date = new Date()): Promise<void> {
    const today = todayLondon(now);
    for (const job of this.#jobs) {
      if (this.#state.hasRunToday(job.name, today)) continue;
      const lastDue = prevRun(job.cronExpr, now);
      if (!lastDue || todayLondon(lastDue) !== today) continue;
      if (!withinCatchUpWindow) {
        this.#logger.warn('skipping missed job — past today\'s catch-up window', { job: job.name, today });
        continue;
      }
      this.#logger.info('running missed job late', { job: job.name, today });
      await this.runJob(job.name, 'catch-up');
    }
  }
}
