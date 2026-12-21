import { describe, expect, it } from 'vitest';
import { nextRun, prevRun } from './cron.js';

const at = (iso: string) => new Date(iso);

describe('nextRun / prevRun in Europe/London', () => {
  it('finds a daily slot in summer time (BST, UTC+1)', () => {
    expect(nextRun('0 7 * * *', at('2026-10-23T05:00:00Z'))?.toISOString()).toBe('2026-10-23T06:00:00.000Z');
    expect(prevRun('0 7 * * *', at('2026-10-23T21:00:00Z'))?.toISOString()).toBe('2026-10-23T06:00:00.000Z');
  });

  it('crosses the end of BST: 07:00 London is 06:00Z before and 07:00Z after 25 Oct 2026', () => {
    expect(nextRun('0 7 * * *', at('2026-10-24T12:00:00Z'))?.toISOString()).toBe('2026-10-25T07:00:00.000Z');
  });

  it('is strictly after for next and inclusive for prev', () => {
    const slot = at('2026-10-23T16:45:00Z'); // 17:45 BST
    expect(nextRun('45 17 * * *', slot)?.toISOString()).toBe('2026-10-24T16:45:00.000Z');
    expect(prevRun('45 17 * * *', slot)?.toISOString()).toBe(slot.toISOString());
  });

  it('skips weekends for a 1-5 day-of-week', () => {
    // Friday 23 Oct after noon -> Monday 26 Oct 12:00 GMT.
    expect(nextRun('0 12 * * 1-5', at('2026-10-23T12:00:00Z'))?.toISOString()).toBe('2026-10-26T12:00:00.000Z');
    // Saturday -> the Friday slot.
    expect(prevRun('0 12 * * 1-5', at('2026-10-24T09:00:00Z'))?.toISOString()).toBe('2026-10-23T11:00:00.000Z');
  });

  it('handles a weekly Sunday job, with 7 meaning Sunday too', () => {
    expect(prevRun('0 19 * * 0', at('2026-10-23T21:00:00Z'))?.toISOString()).toBe('2026-10-18T18:00:00.000Z');
    expect(prevRun('0 19 * * 7', at('2026-10-23T21:00:00Z'))?.toISOString()).toBe('2026-10-18T18:00:00.000Z');
  });

  it('supports lists and steps', () => {
    expect(nextRun('*/15 9,10 * * *', at('2026-12-01T09:16:00Z'))?.toISOString()).toBe('2026-12-01T09:30:00.000Z');
  });

  it('rejects malformed expressions', () => {
    expect(() => nextRun('0 7 * *', new Date())).toThrow();
    expect(() => nextRun('61 7 * * *', new Date())).toThrow();
  });
});
