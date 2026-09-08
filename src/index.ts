import { SlashCommandBuilder } from 'discord.js';
import { loadConfig } from './config.js';
import { createRootLogger } from './logger.js';
import { DiscordBot } from './clients/discord.js';
import { StateStore } from './lib/state.js';
import { Scheduler } from './scheduler.js';
import { isBeforeCatchUpCutoffLondon } from './lib/time.js';
import { routeInteraction } from './interactions/router.js';
import { runTodoJob } from './jobs/todo.js';
import { runTechJob } from './jobs/tech.js';
import { runComicsJob } from './jobs/comics.js';
import { runCurateJob } from './jobs/curate.js';
import { runNutritionJob } from './jobs/nutrition.js';

const PING_COMMAND = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Manually trigger a morning-pings job')
  .addSubcommand((sub) =>
    sub
      .setName('run')
      .setDescription('Run a job right now, sharing the daemon\'s lock with cron')
      .addStringOption((opt) =>
        opt
          .setName('job')
          .setDescription('Which job to run')
          .setRequired(true)
          .addChoices(
            { name: 'Todo', value: 'todo' },
            { name: 'Tech', value: 'tech' },
            { name: 'Comics', value: 'comics' },
            { name: 'Curate', value: 'curate' },
            { name: 'Nutrition', value: 'nutrition' },
          ),
      ),
  );

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createRootLogger(config.LOG_LEVEL);

  const bot = new DiscordBot({ token: config.DISCORD_TOKEN, logger });
  await bot.ready();
  logger.info('discord ready', { user: bot.client.user?.tag });

  await bot.client.application?.commands.set([PING_COMMAND], config.DISCORD_GUILD_ID);
  logger.info('registered /ping slash command', { guildId: config.DISCORD_GUILD_ID });

  const state = new StateStore(config.STATE_FILE);
  await state.load();

  const scheduler = new Scheduler(
    [
      { name: 'nutrition', cronExpr: '0 7 * * *', run: () => runNutritionJob({ config, logger, bot }) },
      { name: 'comics', cronExpr: '0 8 * * *', run: () => runComicsJob({ config, logger, bot }) },
      { name: 'tech', cronExpr: '0 12 * * 1-5', run: () => runTechJob({ config, logger, bot }) },
      { name: 'todo', cronExpr: '45 17 * * *', run: () => runTodoJob({ config, logger, bot }) },
      // Weekly, not daily: sourcing uses web search + a larger Claude budget, and there's no
      // need to hunt for new topics faster than the daily tech job can work through the backlog.
      { name: 'curate', cronExpr: '0 19 * * 0', run: () => runCurateJob({ config, logger, bot }) },
    ],
    state,
    logger,
  );

  bot.onInteraction((interaction) => routeInteraction(interaction, { config, logger, scheduler }));

  scheduler.registerCron();
  await scheduler.catchUpMissedRuns(isBeforeCatchUpCutoffLondon());

  logger.info('morning-pings booted');
}

void main();
