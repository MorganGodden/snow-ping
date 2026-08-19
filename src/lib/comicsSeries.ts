import type { NotionClient } from '../clients/notion.js';
import type { Logger } from '../logger.js';
import { dateProp, selectProp } from './notionProps.js';

export interface FinishSeriesOptions {
  notion: NotionClient;
  queueDataSourceId: string;
  seriesPageId: string;
  today: string;
  logger: Logger;
}

/**
 * Call after a Comics Queue item's Status has already been PATCHed to Done. If no other
 * Backlog/Active queue item is left for the same series, marks the Comics Series row Finished.
 * Shared by the comics job (reconciliation) and the Done button handler — same check, two callers.
 */
export async function finishSeriesIfComplete(opts: FinishSeriesOptions): Promise<void> {
  const remaining = await opts.notion.queryDataSourceAll(opts.queueDataSourceId, {
    filter: {
      and: [
        { property: 'Series', relation: { contains: opts.seriesPageId } },
        { or: [{ property: 'Status', select: { equals: 'Backlog' } }, { property: 'Status', select: { equals: 'Active' } }] },
      ],
    },
  });
  if (remaining.length > 0) return;

  await opts.notion.updatePageProperties(opts.seriesPageId, { Status: selectProp('Finished'), FinishedAt: dateProp(opts.today) });
  opts.logger.info('comics series: marked finished', { seriesPageId: opts.seriesPageId });
}
