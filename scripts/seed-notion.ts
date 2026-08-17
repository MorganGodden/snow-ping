#!/usr/bin/env tsx
/**
 * Creates/validates the Notion databases in §8 and prints each resolved
 * data_source_id for .env. Deliberately does not go through src/config.ts's
 * strict parse (that requires the data source ids this script produces).
 *
 * Phase 1 scope: only "Tasks" is defined below. Reading Backlog / Comics
 * Queue / Comics Series are added to DATABASE_SPECS in Phase 2/3 — the
 * create/validate/patch machinery below is already generic enough to take
 * them without changes.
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
];

async function seedOne(client: NotionClient, spec: DatabaseSpec): Promise<string> {
  const existingId = process.env[spec.envVar];

  let dataSourceId: string;
  let existingProperties: Record<string, { type: string }>;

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

  console.log(`✅ Validated "${spec.title}" -> data_source_id=${dataSourceId}`);
  return dataSourceId;
}

async function main(): Promise<void> {
  const token = process.env.NOTION_TOKEN;
  if (!token) {
    console.error('NOTION_TOKEN must be set');
    process.exit(1);
  }
  const client = new NotionClient({ token, version: process.env.NOTION_VERSION ?? '2025-09-03', logger });

  console.log('Seeding/validating Notion databases...\n');
  for (const spec of DATABASE_SPECS) {
    const id = await seedOne(client, spec);
    console.log(`  ${spec.envVar}=${id}`);
  }
  console.log('\nCopy the lines above into .env.');
}

void main();
