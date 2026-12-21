import type { Env } from '../config.js';
import type { Logger } from '../logger.js';
import { NotionClient } from '../clients/notion.js';
import { buildKomgaClient } from '../jobs/comics.js';
import { dateProp, getNumber, getRelationIds, getRichText, numberProp, selectProp } from '../lib/notionProps.js';
import { finishSeriesIfComplete } from '../lib/comicsSeries.js';
import { todayLondon } from '../lib/time.js';

/**
 * What the Done/Skip/Defer buttons do, shared by Discord and the Homepage tile so the two
 * can't drift. Each is safe to repeat, because one item can be clicked in both places.
 */
export interface ActionContext {
  config: Env;
  logger: Logger;
}

function notionFor({ config, logger }: ActionContext): NotionClient {
  return new NotionClient({ token: config.NOTION_TOKEN, version: config.NOTION_VERSION, logger });
}

/** Notion Done, Komga read to the last page, and the series finished if this was its last item. */
export async function markComicDone(ctx: ActionContext, pageId: string): Promise<void> {
  const notion = notionFor(ctx);
  const today = todayLondon();
  const page = await notion.getPage(pageId);
  const komgaBookId = getRichText(page.properties, 'KomgaBookId');
  const seriesIds = getRelationIds(page.properties, 'Series');

  await notion.updatePageProperties(pageId, { Status: selectProp('Done'), DateCompleted: dateProp(today) });

  const komga = buildKomgaClient(ctx);
  const book = await komga.getBook(komgaBookId);
  await komga.putReadProgress(komgaBookId, { page: book.media.pagesCount, completed: true });

  if (seriesIds[0]) {
    await finishSeriesIfComplete({ notion, queueDataSourceId: ctx.config.NOTION_DS_COMICS_QUEUE, seriesPageId: seriesIds[0], today, logger: ctx.logger });
  }
}

export async function skipComic(ctx: ActionContext, pageId: string): Promise<void> {
  await notionFor(ctx).updatePageProperties(pageId, { Status: selectProp('Skipped') });
}

export async function markReadingDone(ctx: ActionContext, pageId: string): Promise<void> {
  await notionFor(ctx).updatePageProperties(pageId, { Status: selectProp('Done'), DateCompleted: dateProp(todayLondon()) });
}

/** A rejection, which curate reads as a signal to avoid similar topics. */
export async function skipReading(ctx: ActionContext, pageId: string): Promise<void> {
  await notionFor(ctx).updatePageProperties(pageId, { Status: selectProp('Skipped') });
}

/** Back to the queue with one more carry, so it doesn't hold up the next item. */
export async function deferReading(ctx: ActionContext, pageId: string): Promise<void> {
  const notion = notionFor(ctx);
  const page = await notion.getPage(pageId);
  await notion.updatePageProperties(pageId, {
    Status: selectProp('Backlog'),
    CarriedCount: numberProp((getNumber(page.properties, 'CarriedCount') ?? 0) + 1),
  });
}
