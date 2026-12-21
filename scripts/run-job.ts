#!/usr/bin/env tsx
/**
 * Manual job trigger: `npm run job -- todo|tech|comics|curate|nutrition|vulns`.
 * A short-lived process — logs in, runs one job, exits. Not safe to run
 * concurrently with the long-running daemon's cron firing the same job;
 * for routine manual re-triggers once deployed, prefer the `/ping run`
 * slash command (Phase 4), which shares the daemon's in-process lock.
 */
import { loadConfig } from '../src/config.js';
import { createRootLogger } from '../src/logger.js';
import { DiscordBot } from '../src/clients/discord.js';
import { StateStore } from '../src/lib/state.js';
import { todayLondon } from '../src/lib/time.js';
import { runTodoJob } from '../src/jobs/todo.js';
import { runTechJob } from '../src/jobs/tech.js';
import { runComicsJob } from '../src/jobs/comics.js';
import { runCurateJob } from '../src/jobs/curate.js';
import { runNutritionJob } from '../src/jobs/nutrition.js';
import { runVulnsJob } from '../src/jobs/vulns.js';
import type { JobName } from '../src/domain/types.js';

const JOBS: Record<JobName, typeof runTodoJob> = {
  todo: runTodoJob,
  tech: runTechJob,
  comics: runComicsJob,
  curate: runCurateJob,
  nutrition: runNutritionJob,
  vulns: runVulnsJob,
};

async function main(): Promise<void> {
  const [, , jobArg] = process.argv;
  if (!jobArg || !(jobArg in JOBS)) {
    console.error(`Usage: npm run job -- <${Object.keys(JOBS).join('|')}>`);
    process.exit(1);
  }
  const jobName = jobArg as JobName;

  const config = loadConfig();
  const logger = createRootLogger(config.LOG_LEVEL);

  const bot = new DiscordBot({ token: config.DISCORD_TOKEN, logger });
  await bot.ready();

  const state = new StateStore(config.STATE_FILE);
  await state.load();

  logger.info('manual job run starting', { job: jobName });
  await JOBS[jobName]({ config, logger, bot });
  try {
    // Bookkeeping only (Notion remains the source of truth, per lib/state.ts) — STATE_FILE
    // defaults to the container's /data mount, which a local, non-Docker invocation of this
    // script generally can't write to. Don't let that make an otherwise-successful job run
    // look like a failure; the daemon's Scheduler already tolerates this the same way.
    await state.recordRun(jobName, todayLondon());
  } catch (err) {
    logger.warn('manual job run: failed to record run bookkeeping (STATE_FILE not writable here?)', { err });
  }
  logger.info('manual job run finished', { job: jobName });

  bot.client.destroy();
}

void main();
