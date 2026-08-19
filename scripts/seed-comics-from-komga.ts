#!/usr/bin/env tsx
/**
 * Phase 3: takes a Komga series ID, pulls its books ordered by
 * metadata.numberSort, and writes them into the Comics Queue database,
 * skipping books already marked read in Komga.
 *
 * Run with: npm run seed:comics -- <komga-series-id>
 *
 * Idempotent: re-running skips books already queued (matched by KomgaBookId)
 * and books already completed in Komga. New books are appended after the
 * current max QueuePosition, so it's safe to run against a series you've
 * partially read or partially queued already.
 */
import { NotionClient } from '../src/clients/notion.js';
import { KomgaClient } from '../src/clients/komga.js';
import { createRootLogger } from '../src/logger.js';
import { getNumber, getRichText, richTextProp, selectProp, urlProp, numberProp, titleProp } from '../src/lib/notionProps.js';

const logger = createRootLogger((process.env.LOG_LEVEL as 'debug' | 'info' | 'warn' | 'error') ?? 'info');

async function main(): Promise<void> {
  const seriesId = process.argv[2];
  if (!seriesId) {
    console.error('Usage: npm run seed:comics -- <komga-series-id>');
    process.exit(1);
  }

  const notionToken = process.env.NOTION_TOKEN;
  const queueDataSourceId = process.env.NOTION_DS_COMICS_QUEUE;
  const seriesDataSourceId = process.env.NOTION_DS_COMICS_SERIES;
  const komgaInternalUrl = process.env.KOMGA_INTERNAL_URL;
  const komgaPublicUrl = process.env.KOMGA_PUBLIC_URL;
  if (!notionToken || !queueDataSourceId || !seriesDataSourceId || !komgaInternalUrl || !komgaPublicUrl) {
    console.error('NOTION_TOKEN, NOTION_DS_COMICS_QUEUE, NOTION_DS_COMICS_SERIES, KOMGA_INTERNAL_URL, and KOMGA_PUBLIC_URL must all be set');
    process.exit(1);
  }

  const notion = new NotionClient({ token: notionToken, version: process.env.NOTION_VERSION ?? '2025-09-03', logger });
  const komga = new KomgaClient({
    internalUrl: komgaInternalUrl,
    publicUrl: komgaPublicUrl,
    ...(process.env.KOMGA_API_KEY ? { apiKey: process.env.KOMGA_API_KEY } : {}),
    ...(process.env.KOMGA_USER ? { user: process.env.KOMGA_USER } : {}),
    ...(process.env.KOMGA_PASSWORD ? { password: process.env.KOMGA_PASSWORD } : {}),
    logger,
  });

  const series = await komga.getSeries(seriesId);
  const booksPage = await komga.listBooksInSeries(seriesId, { size: 999 });
  const unreadBooks = booksPage.content.filter((b) => !b.readProgress?.completed);
  console.log(`"${series.name}": ${booksPage.content.length} books, ${unreadBooks.length} unread`);

  // Find-or-create the Comics Series row.
  const existingSeriesPages = await notion.queryDataSourceAll(seriesDataSourceId, {
    filter: { property: 'KomgaSeriesId', rich_text: { equals: seriesId } },
  });
  let seriesPageId = existingSeriesPages[0]?.id;
  if (!seriesPageId) {
    const created = await notion.createPage(
      { data_source_id: seriesDataSourceId },
      {
        Name: titleProp(series.name),
        KomgaSeriesId: richTextProp(seriesId),
        Status: selectProp('Unread'),
        IssueCount: numberProp(series.booksCount),
      },
    );
    seriesPageId = created.id;
    console.log(`Created Comics Series row for "${series.name}"`);
  } else {
    console.log(`Found existing Comics Series row for "${series.name}"`);
  }

  // Existing queue state: current max QueuePosition, and which books are already queued.
  const existingQueuePages = await notion.queryDataSourceAll(queueDataSourceId);
  let maxPosition = 0;
  const queuedBookIds = new Set<string>();
  for (const page of existingQueuePages) {
    maxPosition = Math.max(maxPosition, getNumber(page.properties, 'QueuePosition') ?? 0);
    const bookId = getRichText(page.properties, 'KomgaBookId');
    if (bookId) queuedBookIds.add(bookId);
  }

  let created = 0;
  let skippedAlreadyQueued = 0;
  for (const book of unreadBooks) {
    if (queuedBookIds.has(book.id)) {
      skippedAlreadyQueued += 1;
      continue;
    }
    maxPosition += 1;
    await notion.createPage(
      { data_source_id: queueDataSourceId },
      {
        Name: titleProp(book.metadata.title || book.name),
        SeriesName: richTextProp(series.name),
        Series: { relation: [{ id: seriesPageId }] },
        KomgaBookId: richTextProp(book.id),
        KomgaSeriesId: richTextProp(seriesId),
        IssueNumber: numberProp(book.metadata.numberSort),
        QueuePosition: numberProp(maxPosition),
        Status: selectProp('Backlog'),
        SourceLink: urlProp(komga.publicBookDeepLink(book.id)),
        CarriedCount: numberProp(0),
      },
    );
    created += 1;
  }

  console.log(`\n✅ Queued ${created} new book(s), skipped ${skippedAlreadyQueued} already queued, skipped ${booksPage.content.length - unreadBooks.length} already read.`);
}

void main();
