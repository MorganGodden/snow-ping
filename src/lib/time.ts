const LONDON = 'Europe/London';

/** Today's date as yyyy-mm-dd in Europe/London, DST-correct via Intl, not a fixed UTC offset. */
export function todayLondon(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: LONDON, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now);
}

/**
 * Catch-up window: jobs are spread across the day (nutrition 07:00, comics 08:00, tech 12:00,
 * todo 17:45 London), so a single "before noon" cutoff no longer covers the last job's slot.
 * 20:00 gives a same-day restart a couple of hours of grace after todo's 17:45 without catching
 * up into the evening.
 */
export function isBeforeCatchUpCutoffLondon(now: Date = new Date()): boolean {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: LONDON, hour: 'numeric', hourCycle: 'h23' }).format(now);
  return Number(hour) < 20;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
