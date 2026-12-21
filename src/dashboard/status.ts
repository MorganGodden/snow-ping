import type { JobName } from '../domain/types.js';
import type { RunRecord } from '../lib/activity.js';
import { nextRun, prevRun } from '../lib/cron.js';

/**
 * ok: succeeded since its last slot · failed: tried since its last slot and threw ·
 * missed: no success or attempt since a slot well in the past (container down, or a
 * failure from before the dashboard kept history) · pending: its slot just passed and it's
 * waiting on the lock · running · never: no slot in the last eight days and no success.
 */
export type JobHealth = 'ok' | 'failed' | 'missed' | 'pending' | 'running' | 'never';

/** How long after its slot a job may still be queued behind another before it counts as missed. */
export const PENDING_GRACE_MS = 15 * 60_000;

export interface JobInput {
  name: JobName;
  cronExpr: string;
  schedule: string;
  lastSuccessAt: string | undefined;
  running: boolean;
}

export interface JobStatus {
  name: JobName;
  schedule: string;
  cron: string;
  health: JobHealth;
  nextAt: string | null;
  lastSlotAt: string | null;
  lastSuccessAt: string | null;
  lastAttempt: RunRecord | null;
  week: { ok: number; failed: number };
}

export function jobStatus(job: JobInput, runs: readonly RunRecord[], now: Date): JobStatus {
  const mine = runs.filter((r) => r.job === job.name);
  const lastAttempt = mine[0] ?? null;
  const lastSlot = prevRun(job.cronExpr, now);
  const lastSuccess = job.lastSuccessAt ? new Date(job.lastSuccessAt) : null;
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const week = mine.filter((r) => new Date(r.startedAt).getTime() >= weekAgo);

  let health: JobHealth;
  if (job.running) health = 'running';
  else if (!lastSlot) health = lastSuccess ? 'ok' : 'never';
  else if (lastSuccess && lastSuccess >= lastSlot) health = 'ok';
  else if (lastAttempt && !lastAttempt.ok && new Date(lastAttempt.startedAt) >= lastSlot) health = 'failed';
  else if (now.getTime() - lastSlot.getTime() < PENDING_GRACE_MS) health = 'pending';
  else health = 'missed';

  return {
    name: job.name,
    schedule: job.schedule,
    cron: job.cronExpr,
    health,
    nextAt: nextRun(job.cronExpr, now)?.toISOString() ?? null,
    lastSlotAt: lastSlot?.toISOString() ?? null,
    lastSuccessAt: lastSuccess?.toISOString() ?? null,
    lastAttempt,
    week: { ok: week.filter((r) => r.ok).length, failed: week.filter((r) => !r.ok).length },
  };
}

export const NEEDS_ATTENTION: readonly JobHealth[] = ['failed', 'missed', 'never'];

export interface WidgetSummary {
  status: 'ok' | 'attention';
  running: boolean;
  jobs: string;
  attention: string;
  services: string;
  next: string;
  next_at: string | null;
}

/** The Homepage tile: four short text fields, plus next_at for anyone who wants a relative date. */
export function widgetSummary(jobs: readonly JobStatus[], servicesUp: number, servicesTotal: number, now: Date): WidgetSummary {
  const bad = jobs.filter((j) => NEEDS_ATTENTION.includes(j.health));
  const upcoming = jobs
    .filter((j) => j.nextAt)
    .sort((a, b) => a.nextAt!.localeCompare(b.nextAt!))[0];
  return {
    status: bad.length === 0 && servicesUp === servicesTotal ? 'ok' : 'attention',
    running: jobs.some((j) => j.health === 'running'),
    jobs: `${jobs.length - bad.length}/${jobs.length} ok`,
    attention: bad.length ? bad.map((j) => j.name).join(', ') : 'none',
    services: `${servicesUp}/${servicesTotal} up`,
    next: upcoming ? `${upcoming.name}, ${shortWhen(new Date(upcoming.nextAt!), now)}` : 'none',
    next_at: upcoming?.nextAt ?? null,
  };
}

/** "07:00" today, otherwise "Sat 07:00", in London time. */
export function shortWhen(at: Date, now: Date): string {
  const tz = 'Europe/London';
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: tz });
  const time = at.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  if (day(at) === day(now)) return time;
  return `${at.toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short' })} ${time}`;
}
