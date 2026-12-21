import { dirname, join } from 'node:path';
import { SlashCommandBuilder } from 'discord.js';
import { loadConfig } from './config.js';
import { createRootLogger } from './logger.js';
import { DiscordBot } from './clients/discord.js';
import { onClaudeCall } from './clients/claude.js';
import { StateStore } from './lib/state.js';
import { ActivityLog } from './lib/activity.js';
import { startDashboard } from './dashboard/server.js';
import { Scheduler } from './scheduler.js';
import { isBeforeCatchUpCutoffLondon } from './lib/time.js';
import { routeInteraction } from './interactions/router.js';
import { runTodoJob } from './jobs/todo.js';
import { runTechJob } from './jobs/tech.js';
import { runComicsJob } from './jobs/comics.js';
import { runCurateJob } from './jobs/curate.js';
import { runNutritionJob } from './jobs/nutrition.js';
import { runVulnsJob } from './jobs/vulns.js';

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
            { name: 'Vulnerabilities', value: 'vulns' },
          ),
      ),
  );

async function main(): Promise<void> {
  const bootedAt = new Date();
  const config = loadConfig();

  // The dashboard's history; loaded before the logger so boot warnings land in it too.
  const activity = new ActivityLog(join(dirname(config.STATE_FILE), 'activity.json'));
  await activity.load();
  const logger = createRootLogger(config.LOG_LEVEL, (line) => {
    if (line.level !== 'warn' && line.level !== 'error') return;
    const detail = logDetail(line);
    activity.addEvent({
      ts: line.ts,
      level: line.level,
      msg: line.msg,
      ...(typeof line.job === 'string' ? { job: line.job } : {}),
      ...(detail ? { detail } : {}),
    });
  });
  onClaudeCall((call) => activity.addClaudeCall({ ...call, at: new Date().toISOString() }));

  const bot = new DiscordBot({ token: config.DISCORD_TOKEN, logger });
  await bot.ready();
  logger.info('discord ready', { user: bot.client.user?.tag });

  await bot.client.application?.commands.set([PING_COMMAND], config.DISCORD_GUILD_ID);
  logger.info('registered /ping slash command', { guildId: config.DISCORD_GUILD_ID });

  const state = new StateStore(config.STATE_FILE);
  await state.load();

  const scheduler = new Scheduler(
    [
      { name: 'nutrition', cronExpr: '0 7 * * *', schedule: 'Daily 07:00', run: () => runNutritionJob({ config, logger, bot }) },
      // Twice daily, and silent unless NVD has something new for the watched stack.
      { name: 'vulns', cronExpr: '30 8,16 * * *', schedule: 'Daily 08:30 & 16:30', run: () => runVulnsJob({ config, logger, bot }) },
      { name: 'comics', cronExpr: '0 8 * * *', schedule: 'Daily 08:00', run: () => runComicsJob({ config, logger, bot }) },
      { name: 'tech', cronExpr: '0 12 * * 1-5', schedule: 'Weekdays 12:00', run: () => runTechJob({ config, logger, bot }) },
      { name: 'todo', cronExpr: '45 17 * * *', schedule: 'Daily 17:45', run: () => runTodoJob({ config, logger, bot }) },
      // Weekly, not daily: sourcing uses web search + a larger Claude budget, and there's no
      // need to hunt for new topics faster than the daily tech job can work through the backlog.
      { name: 'curate', cronExpr: '0 19 * * 0', schedule: 'Sundays 19:00', run: () => runCurateJob({ config, logger, bot }) },
    ],
    state,
    logger,
    activity,
  );

  bot.onInteraction((interaction) => routeInteraction(interaction, { config, logger, scheduler }));

  await startDashboard({ config, logger, bot, scheduler, state, activity, bootedAt });

  scheduler.registerCron();
  await scheduler.catchUpMissedRuns(isBeforeCatchUpCutoffLondon());

  logger.info('morning-pings booted');
}

/** One line of context for a warn/error on the dashboard: the error's message, else the reason. */
function logDetail(line: Record<string, unknown>): string | undefined {
  const err = line.err as { message?: unknown } | undefined;
  if (err && typeof err.message === 'string') return err.message.slice(0, 500);
  for (const key of ['reason', 'detail', 'issues']) {
    if (line[key] !== undefined) return (typeof line[key] === 'string' ? line[key] : JSON.stringify(line[key])).slice(0, 500);
  }
  return undefined;
}

void main();
