import { z } from 'zod';
import { NotionClient } from '../clients/notion.js';
import { KomgaClient } from '../clients/komga.js';
import { callClaude } from '../clients/claude.js';
import { AttachmentBuilder, ButtonStyle, EmbedBuilder, buildButtonRow } from '../clients/discord.js';
import { encodeButtonId } from '../domain/customId.js';
import { dateProp, getNumber, getRelationIds, getRichText, getSelect, getTitle, getUrl, numberProp, selectProp } from '../lib/notionProps.js';
import { finishSeriesIfComplete } from '../lib/comicsSeries.js';
import { todayLondon } from '../lib/time.js';
import type { ComicQueueItem, ComicQueueStatus } from '../domain/types.js';
import type { JobContext } from './todo.js';

const RecommendationSchema = z.object({ seriesName: z.string().min(1), pitch: z.string().min(1) });

export function toQueueItem(page: { id: string; properties: Record<string, unknown> }): ComicQueueItem {
  return {
    pageId: page.id,
    title: getTitle(page.properties, 'Name') || '(untitled)',
    seriesName: getRichText(page.properties, 'SeriesName'),
    komgaBookId: getRichText(page.properties, 'KomgaBookId'),
    komgaSeriesId: getRichText(page.properties, 'KomgaSeriesId'),
    issueNumber: getNumber(page.properties, 'IssueNumber') ?? 0,
    queuePosition: getNumber(page.properties, 'QueuePosition') ?? 0,
    status: (getSelect(page.properties, 'Status') as ComicQueueStatus) ?? 'Backlog',
    sourceLink: getUrl(page.properties, 'SourceLink') ?? '',
    dateCompleted: null,
    carriedCount: getNumber(page.properties, 'CarriedCount') ?? 0,
  };
}

/** Backlog and Active items in queue order: the job reads from the front. */
export function queueCandidates(items: ComicQueueItem[]): ComicQueueItem[] {
  return items
    .filter((i) => i.status === 'Backlog' || i.status === 'Active')
    .sort((a, b) => a.queuePosition - b.queuePosition || b.carriedCount - a.carriedCount);
}

export function buildKomgaClient(ctx: Pick<JobContext, 'config' | 'logger'>): KomgaClient {
  return new KomgaClient({
    internalUrl: ctx.config.KOMGA_INTERNAL_URL,
    publicUrl: ctx.config.KOMGA_PUBLIC_URL,
    ...(ctx.config.KOMGA_API_KEY ? { apiKey: ctx.config.KOMGA_API_KEY } : {}),
    ...(ctx.config.KOMGA_USER ? { user: ctx.config.KOMGA_USER } : {}),
    ...(ctx.config.KOMGA_PASSWORD ? { password: ctx.config.KOMGA_PASSWORD } : {}),
    logger: ctx.logger,
  });
}

async function recommendFromUnreadSeries(notion: NotionClient, ctx: JobContext): Promise<void> {
  const unread = await notion.queryDataSourceAll(ctx.config.NOTION_DS_COMICS_SERIES, {
    filter: { property: 'Status', select: { equals: 'Unread' } },
  });

  if (unread.length === 0) {
    await ctx.bot.sendPlain(
      ctx.config.CHANNEL_COMICS,
      "📭 Queue's empty and there are no unread series on file either — run `npm run seed:comics -- <komga-series-id>` to add one.",
    );
    ctx.logger.info('comics job: nothing to recommend');
    return;
  }

  const series = unread.map((p) => ({
    name: getTitle(p.properties, 'Name'),
    tags: getRichText(p.properties, 'Tags'),
    notes: getRichText(p.properties, 'Notes'),
  }));

  const prompt = [
    'The comics reading queue is empty. Pick ONE series from the list below to recommend starting next,',
    'and write a short, enthusiastic 1-2 sentence pitch for why. Use the exact series name given.',
    '',
    ...series.map((s) => `- ${s.name}${s.tags ? ` [${s.tags}]` : ''}${s.notes ? ` — ${s.notes}` : ''}`),
  ].join('\n');

  const result = await callClaude({
    prompt,
    jsonSchema: { type: 'object', properties: { seriesName: { type: 'string' }, pitch: { type: 'string' } }, required: ['seriesName', 'pitch'] },
    schema: RecommendationSchema,
    oauthToken: ctx.config.CLAUDE_CODE_OAUTH_TOKEN,
    label: 'comics-job-recommendation',
    logger: ctx.logger,
  });

  if (result.ok) {
    await ctx.bot.sendPlain(ctx.config.CHANNEL_COMICS, `📚 Queue's empty — how about **${result.data.seriesName}**? ${result.data.pitch}`);
  } else {
    ctx.logger.warn('comics job: recommendation failed, falling back to a plain list', { reason: result.reason, detail: result.detail });
    await ctx.bot.sendPlain(ctx.config.CHANNEL_COMICS, `📚 Queue's empty. Unread series on file: ${series.map((s) => s.name).join(', ')}.`);
  }
  ctx.logger.info('comics job: posted recommendation', { unreadCount: unread.length, usedClaude: result.ok });
}

/**
 * Komga is the source of truth for "is this actually read" — if the most-recently-Done queue
 * item has since been marked unread in Komga (undone by hand in the app), revert it to Active in
 * Notion so it re-enters the queue, and un-finish its series if that completion had just
 * triggered finishSeriesIfComplete. Only the single most recent item, not the whole history —
 * cheap, and covers the realistic case of undoing a recent misclick.
 */
async function reconcileMostRecentlyDone(notion: NotionClient, komga: KomgaClient, ctx: JobContext, today: string): Promise<void> {
  const done = await notion.queryDataSourceAll(ctx.config.NOTION_DS_COMICS_QUEUE, {
    filter: { property: 'Status', select: { equals: 'Done' } },
    sorts: [{ property: 'DateCompleted', direction: 'descending' }],
  });
  const mostRecent = done[0];
  if (!mostRecent) return;

  const komgaBookId = getRichText(mostRecent.properties, 'KomgaBookId');
  const book = await komga.getBook(komgaBookId);
  if (book.readProgress?.completed) return;

  ctx.logger.info('comics job: most-recently-done item is unread in Komga again, reverting to Active', { pageId: mostRecent.id });
  await notion.updatePageProperties(mostRecent.id, { Status: selectProp('Active'), DateCompleted: dateProp(null) });

  const seriesIds = getRelationIds(mostRecent.properties, 'Series');
  if (seriesIds[0]) {
    const seriesPage = await notion.getPage(seriesIds[0]);
    if (getSelect(seriesPage.properties, 'Status') === 'Finished') {
      await notion.updatePageProperties(seriesIds[0], { Status: selectProp('Reading'), FinishedAt: dateProp(null) });
      ctx.logger.info('comics job: series un-finished after unread revert', { seriesPageId: seriesIds[0] });
    }
  }
}

/** Phase 3: Komga reconciliation, queue advance, recommendation on empty queue. */
export async function runComicsJob(ctx: JobContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const komga = buildKomgaClient(ctx);
  const today = todayLondon();

  await reconcileMostRecentlyDone(notion, komga, ctx, today);

  const pages = await notion.queryDataSourceAll(ctx.config.NOTION_DS_COMICS_QUEUE);
  const candidates = queueCandidates(pages.map(toQueueItem));

  const pageById = new Map(pages.map((p) => [p.id, p]));

  // Reconciliation: only the front of the queue — skip past anything already read directly in Komga.
  let selected: ComicQueueItem | undefined;
  while (candidates.length > 0) {
    const front = candidates[0]!;
    const book = await komga.getBook(front.komgaBookId);
    if (!book.readProgress?.completed) {
      selected = front;
      break;
    }

    ctx.logger.info('comics job: front of queue already read in Komga, reconciling', { pageId: front.pageId });
    await notion.updatePageProperties(front.pageId, { Status: selectProp('Done'), DateCompleted: dateProp(today) });
    const seriesIds = getRelationIds(pageById.get(front.pageId)?.properties ?? {}, 'Series');
    if (seriesIds[0]) {
      await finishSeriesIfComplete({ notion, queueDataSourceId: ctx.config.NOTION_DS_COMICS_QUEUE, seriesPageId: seriesIds[0], today, logger: ctx.logger });
    }
    candidates.shift();
  }

  if (!selected) {
    await recommendFromUnreadSeries(notion, ctx);
    return;
  }

  if (selected.status === 'Backlog') {
    await notion.updatePageProperties(selected.pageId, { Status: selectProp('Active') });
  } else {
    await notion.updatePageProperties(selected.pageId, { CarriedCount: numberProp(selected.carriedCount + 1) });
  }

  const coverBytes = await komga.getBookThumbnail(selected.komgaBookId);
  const attachment = new AttachmentBuilder(coverBytes, { name: 'cover.jpg' });

  const embed = new EmbedBuilder()
    .setTitle(selected.title)
    .setURL(komga.publicBookDeepLink(selected.komgaBookId))
    .setThumbnail('attachment://cover.jpg')
    .setFooter({ text: `${selected.seriesName} · issue ${selected.issueNumber}` })
    .setColor(0xeb459e)
    .setTimestamp(new Date());

  const buttonRow = buildButtonRow([
    { customId: encodeButtonId('done', 'comic', selected.pageId), label: 'Done', style: ButtonStyle.Success },
    { customId: encodeButtonId('skip', 'comic', selected.pageId), label: 'Skip', style: ButtonStyle.Secondary },
  ]);

  await ctx.bot.sendEmbed(ctx.config.CHANNEL_COMICS, embed, [buttonRow], [attachment]);
  ctx.logger.info('comics job: posted', { item: selected.pageId, today });
}
