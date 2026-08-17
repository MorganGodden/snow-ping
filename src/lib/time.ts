const LONDON = 'Europe/London';

/** Today's date as yyyy-mm-dd in Europe/London, DST-correct via Intl, not a fixed UTC offset. */
export function todayLondon(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: LONDON, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now);
}

export function isBeforeNoonLondon(now: Date = new Date()): boolean {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: LONDON, hour: 'numeric', hourCycle: 'h23' }).format(now);
  return Number(hour) < 12;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
