import { loadConfig } from './config.js';
import { createRootLogger } from './logger.js';
import { DiscordBot } from './clients/discord.js';
import { StateStore } from './lib/state.js';
import { Scheduler } from './scheduler.js';
import { isBeforeNoonLondon } from './lib/time.js';
import { routeInteraction } from './interactions/router.js';
import { runTodoJob } from './jobs/todo.js';
import { runTechJob } from './jobs/tech.js';
import { runComicsJob } from './jobs/comics.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createRootLogger(config.LOG_LEVEL);

  const bot = new DiscordBot({ token: config.DISCORD_TOKEN, logger });
  await bot.ready();
  logger.info('discord ready', { user: bot.client.user?.tag });

  bot.onInteraction((interaction) => routeInteraction(interaction, { config, logger }));

  const state = new StateStore(config.STATE_FILE);
  await state.load();

  const scheduler = new Scheduler(
    [
      { name: 'todo', cronExpr: '30 7 * * 1-5', run: () => runTodoJob({ config, logger, bot }) },
      { name: 'tech', cronExpr: '35 7 * * 1-5', run: () => runTechJob({ config, logger, bot }) },
      { name: 'comics', cronExpr: '40 7 * * 1-5', run: () => runComicsJob({ config, logger, bot }) },
    ],
    state,
    logger,
  );

  scheduler.registerCron();
  await scheduler.catchUpMissedRuns(isBeforeNoonLondon());

  logger.info('morning-pings booted');
}

void main();
