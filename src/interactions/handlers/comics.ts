import type { ButtonInteraction } from 'discord.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';

/** Phase 3 fills this in: Done writes Notion + PATCHes Komga read-progress; Skip advances the queue. */
export async function handleComicButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  ctx.logger.warn('comic button handler not yet implemented (Phase 3)', { ...decoded });
  await interaction.followUp({ content: `"${decoded.action}" isn't wired up yet — coming in Phase 3.`, ephemeral: true });
}
