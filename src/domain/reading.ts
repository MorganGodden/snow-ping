/**
 * What the reading ping is about. Tracks say what an item covers and SourceType says what form it
 * takes, so research is a `paper` in any track rather than a track of its own.
 */
export const READING_TRACKS = ['AI', 'Agentic Coding', 'Plugins & Skills', 'UI/UX', 'Architecture', 'Product'] as const;

/** Still on older pages, so they stay valid Notion options, but new items can't use them. */
export const LEGACY_READING_TRACKS = ['Vue', 'Nuxt', 'TypeScript', 'Testing', 'Methodology', 'Tooling'] as const;

export type CurrentReadingTrack = (typeof READING_TRACKS)[number];
export type ReadingTrack = CurrentReadingTrack | (typeof LEGACY_READING_TRACKS)[number];

export const READING_SOURCE_TYPES = ['docs', 'blog', 'paper', 'video', 'spec', 'release-notes', 'repo'] as const;
export type ReadingSourceType = (typeof READING_SOURCE_TYPES)[number];

/** `docs` stays valid on older pages, but reference docs are the micro detail this feed avoids. */
export const CURATED_SOURCE_TYPES = ['blog', 'paper', 'video', 'spec', 'release-notes', 'repo'] as const;

export const FRESHNESS_DAYS = 90;
export const MAX_FOUNDATIONAL_PER_RUN = 1;

/** The tracks where the best material can be older than the freshness window. */
export const FOUNDATIONAL_TRACKS: readonly CurrentReadingTrack[] = ['UI/UX', 'Architecture', 'Product'];

/** An unread item gets this many posts, deferred or not, before it stops holding its place. */
export const MAX_POSTS = 3;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function utcDay(isoDate: string): number | null {
  if (!ISO_DATE.test(isoDate)) return null;
  const day = Date.parse(`${isoDate}T00:00:00Z`);
  // Date.parse rejects month 13 but rolls Feb 30 over, so compare the date it actually read.
  if (Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== isoDate) return null;
  return day;
}

/** Whole days from `isoDate` to `today`, negative if it's in the future, null if it isn't a real date. */
export function ageInDays(isoDate: string, today: string): number | null {
  const from = utcDay(isoDate);
  const to = utcDay(today);
  if (from === null || to === null) return null;
  return Math.round((to - from) / DAY_MS);
}

export function isCurrentTrack(track: string): track is CurrentReadingTrack {
  return (READING_TRACKS as readonly string[]).includes(track);
}

/**
 * Whether an unread item has used all its posts. The job counts a repost as a carry and Defer adds
 * one too, but an Active item has also been posted once more than its count: the first post moves
 * it out of Backlog without a carry.
 */
export function isReadingExpired(item: { status: string; carriedCount: number }): boolean {
  if (item.status === 'Active') return item.carriedCount + 1 >= MAX_POSTS;
  if (item.status === 'Backlog') return item.carriedCount >= MAX_POSTS;
  return false;
}
