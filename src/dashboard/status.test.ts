import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../lib/activity.js';
import { jobStatus, shortWhen, widgetSummary, type JobInput } from './status.js';

// Friday 23 Oct 2026, 22:00 BST. The comics slot (08:00 BST) was 07:00Z.
const NOW = new Date('2026-10-23T21:00:00Z');
const comics = (over: Partial<JobInput> = {}): JobInput => ({
  name: 'comics', cronExpr: '0 8 * * *', schedule: 'Daily 08:00', lastSuccessAt: undefined, running: false, ...over,
});
const run = (over: Partial<RunRecord>): RunRecord => ({
  job: 'comics', trigger: 'cron', startedAt: '2026-10-23T07:00:00.000Z', finishedAt: '2026-10-23T07:00:02.000Z', ok: true, ...over,
});

describe('jobStatus', () => {
  it('is ok when it succeeded at or after its last slot', () => {
    const s = jobStatus(comics({ lastSuccessAt: '2026-10-23T07:00:02.000Z' }), [], NOW);
    expect(s.health).toBe('ok');
    expect(s.nextAt).toBe('2026-10-24T07:00:00.000Z');
  });

  it('is failed when the attempt since its last slot threw', () => {
    const runs = [run({ ok: false, error: 'Komga API GET /api/v1/books/x -> 404' })];
    const s = jobStatus(comics({ lastSuccessAt: '2026-08-31T07:00:10.374Z' }), runs, NOW);
    expect(s.health).toBe('failed');
    expect(s.lastAttempt?.error).toContain('404');
    expect(s.week).toEqual({ ok: 0, failed: 1 });
  });

  it('is missed when a stale success has no attempt since the slot (e.g. before history was kept)', () => {
    expect(jobStatus(comics({ lastSuccessAt: '2026-08-31T07:00:10.374Z' }), [], NOW).health).toBe('missed');
  });

  it('is pending for a little while after its slot, then missed', () => {
    expect(jobStatus(comics(), [], new Date('2026-10-23T07:05:00Z')).health).toBe('pending');
    expect(jobStatus(comics(), [], new Date('2026-10-23T07:20:00Z')).health).toBe('missed');
  });

  it('counts a later manual success after a failure as ok', () => {
    const runs = [run({ trigger: 'manual', startedAt: '2026-10-23T09:00:00.000Z' }), run({ ok: false })];
    expect(jobStatus(comics({ lastSuccessAt: '2026-10-23T09:00:05.000Z' }), runs, NOW).health).toBe('ok');
  });

  it('reports running over everything else', () => {
    expect(jobStatus(comics({ running: true }), [], NOW).health).toBe('running');
  });
});

describe('widgetSummary', () => {
  it('names the jobs that need attention and the next slot', () => {
    const jobs = [
      jobStatus(comics(), [run({ ok: false })], NOW),
      jobStatus({ name: 'nutrition', cronExpr: '0 7 * * *', schedule: 'Daily 07:00', lastSuccessAt: '2026-10-23T06:00:01.000Z', running: false }, [], NOW),
    ];
    const w = widgetSummary(jobs, 3, 3, NOW);
    expect(w).toMatchObject({ status: 'attention', jobs: '1/2 ok', attention: 'comics', services: '3/3 up', next: 'nutrition, Sat 07:00' });
  });

  it('is ok with every job and service healthy', () => {
    const jobs = [jobStatus(comics({ lastSuccessAt: '2026-10-23T07:00:02.000Z' }), [], NOW)];
    expect(widgetSummary(jobs, 3, 3, NOW)).toMatchObject({ status: 'ok', attention: 'none' });
    expect(widgetSummary(jobs, 2, 3, NOW).status).toBe('attention');
  });
});

describe('shortWhen', () => {
  it('drops the day for today', () => {
    expect(shortWhen(new Date('2026-10-23T21:30:00Z'), NOW)).toBe('22:30');
  });
});
