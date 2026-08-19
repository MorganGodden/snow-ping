import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import type { JobName } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';

/** Phase 4: `/ping run job:<todo|tech|comics>` — manual trigger sharing the daemon's in-process lock. */
export async function handlePingCommand(interaction: ChatInputCommandInteraction, ctx: HandlerContext): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (interaction.options.getSubcommand() !== 'run') {
    await interaction.editReply('Unknown subcommand.');
    return;
  }

  const jobName = interaction.options.getString('job', true) as JobName;
  ctx.logger.info('ping command: manual job trigger', { job: jobName, user: interaction.user.tag });

  const ok = await ctx.scheduler.runJob(jobName);
  await interaction.editReply(ok ? `✅ ran the \`${jobName}\` job` : `⚠️ the \`${jobName}\` job failed — check the logs`);
}
