#!/usr/bin/env tsx
/**
 * Creates/validates the Notion databases in §8 and prints each resolved
 * data_source_id for .env. Deliberately does not go through src/config.ts's
 * strict parse (that requires the data source ids this script produces).
 *
 * All five databases (Tasks, Reading Backlog, Comics Series, Comics Queue, Nutrition Log) are defined below.
 *
 * Requires NOTION_TOKEN and NOTION_PARENT_PAGE_ID (a page shared with the
 * integration) in the environment. NOTION_PARENT_PAGE_ID is seed-only —
 * the running bot never needs it.
 */
import { NotionClient } from '../src/clients/notion.js';
import { createRootLogger } from '../src/logger.js';

const logger = createRootLogger((process.env.LOG_LEVEL as 'debug' | 'info' | 'warn' | 'error') ?? 'info');

interface DatabaseSpec {
  envVar: string;
  title: string;
  properties: Record<string, unknown>;
}

const DATABASE_SPECS: DatabaseSpec[] = [
  {
    envVar: 'NOTION_DS_TASKS',
    title: 'Tasks',
    properties: {
      Name: { title: {} },
      // No options given: Notion defaults a fresh status property to exactly
      // Not started / In progress / Done — precisely §8.1's required values.
      Status: { status: {} },
      Due: { date: {} },
      Priority: {
        select: {
          options: [
            { name: 'Low', color: 'gray' },
            { name: 'Medium', color: 'yellow' },
            { name: 'High', color: 'red' },
          ],
        },
      },
      CarriedCount: { number: { format: 'number' } },
      FirstPinged: { date: {} },
      CompletedAt: { date: {} },
    },
  },
  {
    envVar: 'NOTION_DS_READING_BACKLOG',
    title: 'Reading Backlog',
    properties: {
      Name: { title: {} },
      Tracks: {
        multi_select: {
          options: [
            { name: 'AI', color: 'purple' },
            { name: 'Agentic Coding', color: 'blue' },
            { name: 'Plugins & Skills', color: 'green' },
            { name: 'Product', color: 'yellow' },
            { name: 'UI/UX', color: 'pink' },
            { name: 'Vue', color: 'green' },
            { name: 'Nuxt', color: 'default' },
            { name: 'TypeScript', color: 'blue' },
            { name: 'Architecture', color: 'purple' },
            { name: 'Testing', color: 'orange' },
            { name: 'Methodology', color: 'pink' },
            { name: 'Tooling', color: 'gray' },
          ],
        },
      },
      Subtopic: { rich_text: {} },
      Difficulty: {
        select: {
          options: [
            { name: 'Intro', color: 'green' },
            { name: 'Core', color: 'yellow' },
            { name: 'Advanced', color: 'red' },
          ],
        },
      },
      // select, not status: Backlog/Active/Done/Skipped don't fit Notion's fixed 3-group status scheme.
      Status: {
        select: {
          options: [
            { name: 'Backlog', color: 'gray' },
            { name: 'Active', color: 'blue' },
            { name: 'Done', color: 'green' },
            { name: 'Skipped', color: 'red' },
            { name: 'Retired', color: 'brown' },
          ],
        },
      },
      Priority: { number: { format: 'number' } },
      EstimatedMinutes: { number: { format: 'number' } },
      ResourceURL: { url: {} },
      // Newline-joined list of extra URLs — read/written as plain rich_text, split/joined by the caller.
      ExtraResources: { rich_text: {} },
      SourceType: {
        select: {
          options: [
            { name: 'docs', color: 'blue' },
            { name: 'blog', color: 'green' },
            { name: 'paper', color: 'purple' },
            { name: 'video', color: 'red' },
            { name: 'spec', color: 'orange' },
            { name: 'release-notes', color: 'gray' },
            { name: 'repo', color: 'yellow' },
          ],
        },
      },
      AddedBy: {
        select: {
          options: [
            { name: 'seed', color: 'gray' },
            { name: 'claude-curation', color: 'purple' },
            { name: 'manual', color: 'blue' },
          ],
        },
      },
      // Also doubles as the Claude-summary cache — non-empty means "already summarised".
      Summary: { rich_text: {} },
      PublishedDate: { date: {} },
      DateAdded: { date: {} },
      DateCompleted: { date: {} },
      CarriedCount: { number: { format: 'number' } },
    },
  },
  // Comics Series before Comics Queue: Queue's "Series" relation needs Series' resolved data source id.
  {
    envVar: 'NOTION_DS_COMICS_SERIES',
    title: 'Comics Series',
    properties: {
      Name: { title: {} },
      KomgaSeriesId: { rich_text: {} },
      Status: {
        select: {
          options: [
            { name: 'Unread', color: 'gray' },
            { name: 'Reading', color: 'blue' },
            { name: 'Finished', color: 'green' },
            { name: 'Abandoned', color: 'red' },
          ],
        },
      },
      IssueCount: { number: { format: 'number' } },
      // Freeform, comma-joined — same reasoning as Reading Backlog's ExtraResources: avoids
      // pre-declaring a fixed option list for open-ended personal tags.
      Tags: { rich_text: {} },
      Rating: {
        select: {
          options: [
            { name: 'Loved', color: 'pink' },
            { name: 'Liked', color: 'green' },
            { name: 'Meh', color: 'gray' },
          ],
        },
      },
      StartedAt: { date: {} },
      FinishedAt: { date: {} },
      Notes: { rich_text: {} },
    },
  },
  {
    envVar: 'NOTION_DS_COMICS_QUEUE',
    title: 'Comics Queue',
    properties: {
      Name: { title: {} },
      SeriesName: { rich_text: {} },
      KomgaBookId: { rich_text: {} },
      KomgaSeriesId: { rich_text: {} },
      IssueNumber: { number: { format: 'number' } },
      // Single counter across the whole queue, not per-series — the point is a cross-series
      // personal reading order, not per-series issue order (Komga already tracks that).
      QueuePosition: { number: { format: 'number' } },
      Status: {
        select: {
          options: [
            { name: 'Backlog', color: 'gray' },
            { name: 'Active', color: 'blue' },
            { name: 'Done', color: 'green' },
            { name: 'Skipped', color: 'red' },
          ],
        },
      },
      SourceLink: { url: {} },
      DateCompleted: { date: {} },
      CarriedCount: { number: { format: 'number' } },
    },
  },
  {
    envVar: 'NOTION_DS_NUTRITION_LOG',
    title: 'Nutrition Log',
    properties: {
      // The free-text entry as typed (or Claude's cleaned-up per-item label if it split one entry into several).
      Name: { title: {} },
      Calories: { number: { format: 'number' } },
      ProteinG: { number: { format: 'number' } },
      // The London-calendar day this item was logged on — each day's message only ever queries this date.
      Date: { date: {} },
    },
  },
];

interface SelectOption {
  id?: string;
  name: string;
  color?: string;
}

type ExistingProperty = { type: string } & Partial<Record<'select' | 'multi_select', { options: SelectOption[] }>>;

/**
 * Notion replaces a property's option list on update, and removing an option strips it from every
 * page using it, so new options always go in alongside the existing ones.
 */
function missingOptions(spec: DatabaseSpec, existingProperties: Record<string, ExistingProperty>): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const [name, config] of Object.entries(spec.properties)) {
    const [kind, wanted] = Object.entries(config as Record<string, { options?: SelectOption[] }>)[0] ?? [];
    if (kind !== 'select' && kind !== 'multi_select') continue;
    const current = existingProperties[name]?.[kind]?.options;
    if (!current || !wanted?.options) continue;
    const added = wanted.options.filter((option) => !current.some((c) => c.name === option.name));
    if (added.length === 0) continue;
    const kept = current.map(({ id, name: optionName, color }) => ({ id, name: optionName, color }));
    updates[name] = { [kind]: { options: [...kept, ...added] } };
  }
  return updates;
}

async function seedOne(client: NotionClient, spec: DatabaseSpec): Promise<string> {
  const existingId = process.env[spec.envVar];

  let dataSourceId: string;
  let existingProperties: Record<string, ExistingProperty>;

  if (existingId) {
    logger.info(`${spec.title}: ${spec.envVar} already set, validating`, { dataSourceId: existingId });
    const ds = await client.getDataSource(existingId);
    dataSourceId = ds.id;
    existingProperties = ds.properties;
  } else {
    const found = await client.findDatabaseByTitle(spec.title);
    if (found) {
      const firstSource = found.data_sources[0];
      if (!firstSource) throw new Error(`${spec.title}: found database ${found.id} but it has no data sources`);
      logger.info(`${spec.title}: found existing database by title, validating`, { databaseId: found.id, dataSourceId: firstSource.id });
      const ds = await client.getDataSource(firstSource.id);
      dataSourceId = ds.id;
      existingProperties = ds.properties;
    } else {
      const parentPageId = process.env.NOTION_PARENT_PAGE_ID;
      if (!parentPageId) throw new Error('NOTION_PARENT_PAGE_ID must be set to create new databases');
      logger.info(`${spec.title}: no existing database found, creating`);
      const created = await client.createDatabase(parentPageId, spec.title, spec.properties);
      const firstSource = created.data_sources[0];
      if (!firstSource) throw new Error(`${spec.title}: created database ${created.id} but it has no data sources`);
      console.log(`✅ Created "${spec.title}" -> data_source_id=${firstSource.id}`);
      return firstSource.id;
    }
  }

  // Validate: add any missing property, warn (don't destructively migrate) on a type mismatch.
  const missing: Record<string, unknown> = {};
  for (const [name, config] of Object.entries(spec.properties)) {
    const existing = existingProperties[name];
    const wantType = Object.keys(config as Record<string, unknown>)[0];
    if (!existing) {
      missing[name] = config;
    } else if (existing.type !== wantType) {
      console.warn(`⚠️  ${spec.title}.${name}: expected type "${wantType}", found "${existing.type}" — not auto-migrating, fix manually`);
    }
  }

  if (Object.keys(missing).length > 0) {
    logger.info(`${spec.title}: adding missing properties`, { properties: Object.keys(missing) });
    await client.updateDataSourceSchema(dataSourceId, missing);
  }

  const options = missingOptions(spec, existingProperties);
  if (Object.keys(options).length > 0) {
    logger.info(`${spec.title}: adding missing options`, { properties: Object.keys(options) });
    await client.updateDataSourceSchema(dataSourceId, options);
  }

  console.log(`✅ Validated "${spec.title}" -> data_source_id=${dataSourceId}`);
  return dataSourceId;
}

/**
 * Relation properties (Reading Backlog's self-referencing Prerequisites, Comics Queue's
 * cross-referencing Series) can't be part of the static DATABASE_SPECS properties — Notion
 * needs the target data source's id to build a relation pointing at it, which doesn't exist
 * until after that data source is created. Idempotent: safe to run on every seed pass.
 */
async function ensureRelation(client: NotionClient, ownerDataSourceId: string, targetDataSourceId: string, propertyName: string): Promise<void> {
  const ds = await client.getDataSource(ownerDataSourceId);
  if (ds.properties[propertyName]?.type === 'relation') return;
  logger.info(`adding relation property "${propertyName}"`, { ownerDataSourceId, targetDataSourceId });
  await client.updateDataSourceSchema(ownerDataSourceId, {
    [propertyName]: { relation: { data_source_id: targetDataSourceId, type: 'single_property', single_property: {} } },
  });
}

async function main(): Promise<void> {
  const token = process.env.NOTION_TOKEN;
  if (!token) {
    console.error('NOTION_TOKEN must be set');
    process.exit(1);
  }
  const client = new NotionClient({ token, version: process.env.NOTION_VERSION ?? '2025-09-03', logger });

  console.log('Seeding/validating Notion databases...\n');
  const resolvedIds: Record<string, string> = {};
  for (const spec of DATABASE_SPECS) {
    const id = await seedOne(client, spec);
    resolvedIds[spec.envVar] = id;

    if (spec.envVar === 'NOTION_DS_READING_BACKLOG') {
      await ensureRelation(client, id, id, 'Prerequisites');
    }
    if (spec.envVar === 'NOTION_DS_COMICS_QUEUE') {
      const seriesId = resolvedIds.NOTION_DS_COMICS_SERIES;
      if (!seriesId) throw new Error('Comics Series must be seeded before Comics Queue');
      await ensureRelation(client, id, seriesId, 'Series');
    }

    console.log(`  ${spec.envVar}=${id}`);
  }
  console.log('\nCopy the lines above into .env.');
}

void main();
