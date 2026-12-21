/**
 * Next/previous fire times for the 5-field cron expressions in index.ts. node-cron v3 can run
 * them but can't say when they fire, which the dashboard needs to tell "ran" from "missed".
 *
 * Walks whole hours, which is exact for Europe/London (its UTC offset is always whole hours).
 * Supports `*`, numbers, ranges, lists and steps; day-of-week 0 and 7 are both Sunday, and as
 * in standard cron a restricted day-of-month and day-of-week match if either does.
 */

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** Far enough to find any weekly job's slot in either direction. */
const SEARCH_HOURS = 24 * 8;

interface Fields {
  minutes: number[];
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

function parseField(raw: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    let lo: number;
    let hi: number;
    if (range === '*') {
      lo = min;
      hi = max;
    } else if (range?.includes('-')) {
      [lo, hi] = range.split('-').map(Number) as [number, number];
    } else {
      lo = Number(range);
      hi = stepRaw === undefined ? lo : max;
    }
    if (![lo, hi, step].every(Number.isInteger) || step < 1 || lo < min || hi > max || lo > hi) {
      throw new Error(`cron: bad field "${raw}"`);
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

function parse(expr: string): Fields {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron: expected 5 fields, got "${expr}"`);
  const [m, h, dom, mon, dow] = parts as [string, string, string, string, string];
  const daysOfWeek = parseField(dow, 0, 7);
  if (daysOfWeek.delete(7)) daysOfWeek.add(0);
  return {
    minutes: [...parseField(m, 0, 59)].sort((a, b) => a - b),
    hours: parseField(h, 0, 23),
    daysOfMonth: parseField(dom, 1, 31),
    months: parseField(mon, 1, 12),
    daysOfWeek,
    domRestricted: dom !== '*',
    dowRestricted: dow !== '*',
  };
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(at: Date, timeZone: string): { month: number; day: number; weekday: number; hour: number } {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone, month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', hourCycle: 'h23',
    });
    formatters.set(timeZone, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
  return { month: Number(parts.month), day: Number(parts.day), weekday: WEEKDAY[parts.weekday!]!, hour: Number(parts.hour) };
}

function hourMatches(f: Fields, at: Date, timeZone: string): boolean {
  const p = localParts(at, timeZone);
  if (!f.hours.has(p.hour) || !f.months.has(p.month)) return false;
  const domOk = f.daysOfMonth.has(p.day);
  const dowOk = f.daysOfWeek.has(p.weekday);
  if (f.domRestricted && f.dowRestricted) return domOk || dowOk;
  return domOk && dowOk;
}

/** The first fire time strictly after `after`, or null if none within eight days. */
export function nextRun(expr: string, after: Date, timeZone = 'Europe/London'): Date | null {
  const f = parse(expr);
  const startHour = Math.floor(after.getTime() / HOUR_MS) * HOUR_MS;
  for (let i = 0; i <= SEARCH_HOURS; i++) {
    const hour = new Date(startHour + i * HOUR_MS);
    if (!hourMatches(f, hour, timeZone)) continue;
    for (const m of f.minutes) {
      const at = new Date(hour.getTime() + m * MINUTE_MS);
      if (at > after) return at;
    }
  }
  return null;
}

/** The last fire time at or before `atOrBefore`, or null if none within eight days. */
export function prevRun(expr: string, atOrBefore: Date, timeZone = 'Europe/London'): Date | null {
  const f = parse(expr);
  const startHour = Math.floor(atOrBefore.getTime() / HOUR_MS) * HOUR_MS;
  for (let i = 0; i <= SEARCH_HOURS; i++) {
    const hour = new Date(startHour - i * HOUR_MS);
    if (!hourMatches(f, hour, timeZone)) continue;
    for (const m of [...f.minutes].reverse()) {
      const at = new Date(hour.getTime() + m * MINUTE_MS);
      if (at <= atOrBefore) return at;
    }
  }
  return null;
}
