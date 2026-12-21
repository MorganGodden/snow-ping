import { describe, expect, it, vi } from 'vitest';
import { Scheduler, type ScheduledJob } from './scheduler.js';
import type { JobName } from './domain/types.js';
import type { Logger } from './logger.js';
import type { StateStore } from './lib/state.js';

vi.mock('node-cron', () => ({ default: { schedule: vi.fn() } }));

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function setup(cronExpr: string, ranToday = false) {
  const run = vi.fn().mockResolvedValue(undefined);
  const jobs: ScheduledJob[] = [{ name: 'curate' as JobName, cronExpr, schedule: '', run }];
  const state = { hasRunToday: () => ranToday, recordRun: vi.fn().mockResolvedValue(undefined) } as unknown as StateStore;
  return { run, scheduler: new Scheduler(jobs, state, logger) };
}

// Tuesday 3 November 2026, 14:00 London.
const TUESDAY = new Date('2026-11-03T14:00:00Z');
const SUNDAY_NIGHT = '0 19 * * 0';

describe('catchUpMissedRuns', () => {
  it('does not run a weekly job on an unscheduled day', async () => {
    const { run, scheduler } = setup(SUNDAY_NIGHT);
    await scheduler.catchUpMissedRuns(true, TUESDAY);
    expect(run).not.toHaveBeenCalled();
  });
  it('does not run a weekday job at the weekend', async () => {
    const { run, scheduler } = setup('0 12 * * 1-5');
    await scheduler.catchUpMissedRuns(true, new Date('2026-11-01T14:00:00Z'));
    expect(run).not.toHaveBeenCalled();
  });
  it('runs a job that was due earlier today', async () => {
    const { run, scheduler } = setup('0 12 * * 1-5');
    await scheduler.catchUpMissedRuns(true, TUESDAY);
    expect(run).toHaveBeenCalledOnce();
  });
  it('leaves a job due later today to cron', async () => {
    const { run, scheduler } = setup('45 17 * * *');
    await scheduler.catchUpMissedRuns(true, TUESDAY);
    expect(run).not.toHaveBeenCalled();
  });
  it('does not repeat a job that already ran', async () => {
    const { run, scheduler } = setup('0 12 * * 1-5', true);
    await scheduler.catchUpMissedRuns(true, TUESDAY);
    expect(run).not.toHaveBeenCalled();
  });
  it('stays inside the catch-up window', async () => {
    const { run, scheduler } = setup('0 12 * * 1-5');
    await scheduler.catchUpMissedRuns(false, TUESDAY);
    expect(run).not.toHaveBeenCalled();
  });
});
