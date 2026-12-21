import type { Env } from '../config.js';
import type { Logger } from '../logger.js';
import { NotionClient } from '../clients/notion.js';
import { buildKomgaClient, queueCandidates, toQueueItem } from '../jobs/comics.js';
import { readyReading, toReadingItem } from '../jobs/tech.js';
import { deferReading, markComicDone, markReadingDone, skipComic, skipReading, type ActionContext } from '../interactions/itemActions.js';
import type { ComicQueueItem, ReadingItem } from '../domain/types.js';

/**
 * Where the buttons may post from: the page itself, so only its own addresses. `lan` comes from
 * DASHBOARD_LAN_ORIGINS, `tailnet` from DASHBOARD_TAILNET_ORIGIN (see .env.example).
 */
export interface NowOrigins {
  lan: string[];
  tailnet: string | undefined;
}

export interface NowComic {
  pageId: string;
  heading: string;
  active: boolean;
  bookId: string;
  url: string | null;
  page: number | null;
  pages: number | null;
  /** False when Komga couldn't return the book, which also stops the comics job. */
  found: boolean;
}

export interface NowData {
  comic: NowComic | null;
  comicError: boolean;
  reading: ReadingItem | null;
  readingError: boolean;
  cover: Buffer | null;
}

/** What's posted now: an Active item, otherwise whatever the next run would post. */
export function pickReading(ready: ReadingItem[]): ReadingItem | null {
  return ready.find((i) => i.status === 'Active') ?? ready[0] ?? null;
}

/** Everything here only reads: unlike the jobs, it never advances the queue. */
export async function loadNow(ctx: { config: Env; logger: Logger }): Promise<NowData> {
  const { config, logger } = ctx;
  const notion = new NotionClient({ token: config.NOTION_TOKEN, version: config.NOTION_VERSION, logger });
  const data: NowData = { comic: null, comicError: false, reading: null, readingError: false, cover: null };

  const comic = (async () => {
    const komga = buildKomgaClient(ctx);
    const pages = await notion.queryDataSourceAll(config.NOTION_DS_COMICS_QUEUE);
    for (const item of queueCandidates(pages.map(toQueueItem))) {
      const url = komga.publicBookDeepLink(item.komgaBookId);
      const book = await komga.getBook(item.komgaBookId).catch((err: unknown) => {
        logger.warn('now page: comic not available from Komga', { pageId: item.pageId, err });
        return null;
      });
      if (!book) {
        data.comic = { ...comicFields(item), url, page: null, pages: null, found: false };
        return;
      }
      if (book.readProgress?.completed) continue; // the job reconciles these; just look past them
      data.comic = { ...comicFields(item), url, page: book.readProgress?.page ?? null, pages: book.media.pagesCount, found: true };
      data.cover = await komga.getBookThumbnail(item.komgaBookId).catch(() => null);
      return;
    }
  })().catch((err: unknown) => {
    logger.warn('now page: comics failed', { err });
    data.comicError = true;
  });

  const reading = (async () => {
    const pages = await notion.queryDataSourceAll(config.NOTION_DS_READING_BACKLOG);
    data.reading = pickReading(readyReading(pages.map(toReadingItem), logger));
  })().catch((err: unknown) => {
    logger.warn('now page: reading failed', { err });
    data.readingError = true;
  });

  await Promise.all([comic, reading]);
  return data;
}

function comicFields(item: ComicQueueItem): Pick<NowComic, 'pageId' | 'heading' | 'active' | 'bookId'> {
  return { pageId: item.pageId, heading: `${item.seriesName} #${item.issueNumber}`, active: item.status === 'Active', bookId: item.komgaBookId };
}

/**
 * The tile can't send credentials, so a button press is only trusted this far: it came from
 * our own page on an address we serve. That stops other websites posting here from a browser
 * on the LAN, including by rebinding DNS to this host. A LAN client that forges the header can
 * still press a button, and only a button: see runNowAction.
 *
 * On the Tailscale listener the request has already been proven to come through `tailscale serve`
 * (see tailnet.ts), which fixes the browser's address, so only the Origin is compared there.
 */
export function actionRequestAllowed(origin: string | undefined, host: string | undefined, origins: NowOrigins, fromTailnet = false): boolean {
  if (fromTailnet) return origins.tailnet !== undefined && origin === origins.tailnet;
  return origin !== undefined && origins.lan.includes(origin) && origin === `http://${host}`;
}

type ActionRunner = (ctx: ActionContext, pageId: string) => Promise<void>;

interface NowAction {
  section: 'comic' | 'reading';
  notice: string;
  run: ActionRunner;
}

const ACTIONS: Record<string, NowAction> = {
  '/now/comic/done': { section: 'comic', notice: 'comic-done', run: markComicDone },
  '/now/comic/skip': { section: 'comic', notice: 'comic-skipped', run: skipComic },
  '/now/reading/done': { section: 'reading', notice: 'reading-done', run: markReadingDone },
  '/now/reading/defer': { section: 'reading', notice: 'reading-deferred', run: deferReading },
  '/now/reading/skip': { section: 'reading', notice: 'reading-skipped', run: skipReading },
};

const CHANGED = 'That item changed, so nothing was done';
const FAILED = 'Something went wrong. Try again.';

/** Keys start with the section they show in, so a press is answered beside its own buttons. */
const NOTICES: Record<string, string> = {
  'comic-done': '✅ Comic done',
  'comic-skipped': '⏭️ Comic skipped',
  'reading-done': '✅ Reading done',
  'reading-deferred': '⏭️ Deferred, you’ll see this again another day',
  'reading-skipped': '⏭️ Reading skipped',
  'comic-stale': CHANGED,
  'comic-failed': FAILED,
  'reading-stale': CHANGED,
  'reading-failed': FAILED,
};

export function isNowAction(path: string): boolean {
  return Object.hasOwn(ACTIONS, path);
}

/** Discord only shows buttons on posted items, and so does the tile. */
function actionableComic(comic: NowComic | null): NowComic | null {
  return comic?.active && comic.found ? comic : null;
}

function actionableReading(reading: ReadingItem | null): ReadingItem | null {
  return reading?.status === 'Active' ? reading : null;
}

/**
 * Runs a button press and returns the notice to show. The page id must match what the tile is
 * showing right now, so the open route can only ever touch the current comic or reading item,
 * never an arbitrary Notion page.
 */
export async function runNowAction(path: string, pageId: string | null, data: NowData, ctx: ActionContext): Promise<string> {
  const action = ACTIONS[path];
  if (!action) throw new Error(`unknown action: ${path}`);
  const current = action.section === 'comic' ? actionableComic(data.comic) : actionableReading(data.reading);
  if (!current || current.pageId !== pageId) return `${action.section}-stale`;
  try {
    await action.run(ctx, current.pageId);
    ctx.logger.info('now page: action', { path, pageId: current.pageId });
    return action.notice;
  } catch (err) {
    ctx.logger.error('now page: action failed', { path, pageId: current.pageId, err });
    return `${action.section}-failed`;
  }
}

function buttons(section: string, pageId: string, ...secondary: { verb: string; label: string }[]): string {
  const button = (verb: string, label: string, kind: string): string =>
    `<form method="post" action="/now/${section}/${verb}"><input type="hidden" name="item" value="${esc(pageId)}"><button class="${kind}">${label}</button></form>`;
  return [button('done', 'Done', 'primary'), ...secondary.map((b) => button(b.verb, b.label, 'secondary'))].join('');
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Notion URLs are free text, so a link only renders for http(s). */
function title(text: string, url: string | null): string {
  const safe = url !== null && /^https?:\/\//i.test(url);
  return safe ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text);
}

function noticeFor(section: 'comic' | 'reading', notice: string | null | undefined): string {
  if (!notice?.startsWith(`${section}-`) || !Object.hasOwn(NOTICES, notice)) return '';
  return `<p class="notice" role="status">${esc(NOTICES[notice]!)}</p>`;
}

function comicPanel(data: NowData, notice: string): string {
  const { comic, cover } = data;
  if (data.comicError) return panel('Comic', '<p class="note">Couldn’t load the comics queue.</p>', notice);
  if (!comic) return panel('Comic', '<p class="note">The queue is empty.</p>', notice);

  const art = cover
    ? `<img class="cover" src="/now/cover?b=${encodeURIComponent(comic.bookId)}" alt="Cover of ${esc(comic.heading)}">`
    : '<div class="cover blank" aria-hidden="true"></div>';
  const progress =
    comic.page && comic.pages
      ? `<p class="meta">Page ${comic.page} of ${comic.pages}</p><progress value="${comic.page}" max="${comic.pages}"></progress>`
      : comic.pages
        ? `<p class="meta">${comic.pages} pages, not started</p>`
        : '';
  const missing = comic.found ? '' : '<p class="note warn">Not found in Komga, so the comics job is stuck on it.</p>';
  const actions = actionableComic(comic) ? buttons('comic', comic.pageId, { verb: 'skip', label: 'Skip' }) : '';
  return panel(comic.active ? 'Comic, reading now' : 'Comic, up next', `<h2>${title(comic.heading, comic.found ? comic.url : null)}</h2>${progress}${missing}`, notice, actions, art);
}

function readingPanel(data: NowData, notice: string): string {
  const { reading } = data;
  if (data.readingError) return panel('Reading', '<p class="note">Couldn’t load the reading backlog.</p>', notice);
  if (!reading) return panel('Reading', '<p class="note">Nothing ready to read.</p>', notice);

  const meta = [reading.subtopic || reading.tracks.join(', '), reading.difficulty, reading.estimatedMinutes ? `~${reading.estimatedMinutes} min` : '', reading.sourceType]
    .filter(Boolean)
    .join(' · ');
  const summary = reading.summary ? `<p class="summary">${esc(reading.summary)}</p>` : '';
  const label = reading.status === 'Active' ? 'Reading, now' : 'Reading, up next';
  const actions = actionableReading(reading) ? buttons('reading', reading.pageId, { verb: 'defer', label: 'Defer' }, { verb: 'skip', label: 'Skip' }) : '';
  return panel(label, `<h2>${title(reading.title, reading.resourceUrl)}</h2><p class="meta">${esc(meta)}</p>${summary}`, notice, actions);
}

function panel(label: string, body: string, notice = '', actions = '', art = ''): string {
  const footer = notice || actions ? `<div class="footer">${notice}${actions}</div>` : '';
  return `<section class="panel">${art}<div class="body"><p class="label">${esc(label)}</p>${body}${footer}</div></section>`;
}

/** Plain server-rendered HTML with no script: Homepage's iframe reloads it to update. */
export function renderNow(data: NowData, notice?: string | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Now reading</title>
<link rel="stylesheet" href="/now.css">
</head>
<body><main class="now">${comicPanel(data, noticeFor('comic', notice))}${readingPanel(data, noticeFor('reading', notice))}</main></body>
</html>
`;
}
