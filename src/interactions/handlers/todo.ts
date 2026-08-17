import type { StringSelectMenuInteraction } from 'discord.js';
import type { DecodedSelectId } from '../../domain/types.js';
import type { Env } from '../../config.js';
import type { Logger } from '../../logger.js';

export interface HandlerContext {
  config: Env;
  logger: Logger;
}

/** Phase 1 fills this in: write Status=Done + CompletedAt for each selected Notion page, edit the message. */
export async function handleTodoSelect(interaction: StringSelectMenuInteraction, decoded: DecodedSelectId, ctx: HandlerContext): Promise<void> {
  ctx.logger.warn('todo select handler not yet implemented (Phase 1)', { date: decoded.date, values: interaction.values });
  await interaction.followUp({ content: 'Marking tasks done isn\'t wired up yet — coming in Phase 1.', ephemeral: true });
}
