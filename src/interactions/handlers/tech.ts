import type { ButtonInteraction } from 'discord.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';

/** Phase 2 fills this in: Done sets Status=Done/DateCompleted; Defer increments CarriedCount, stays Active. */
export async function handleTechButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  ctx.logger.warn('tech button handler not yet implemented (Phase 2)', { ...decoded });
  await interaction.followUp({ content: `"${decoded.action}" isn't wired up yet — coming in Phase 2.`, ephemeral: true });
}
