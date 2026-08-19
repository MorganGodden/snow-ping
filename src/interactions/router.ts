import { MessageFlags, type Interaction } from 'discord.js';
import { decodeCustomId } from '../domain/customId.js';
import { isButtonInteraction, isSelectInteraction } from '../clients/discord.js';
import { handleTodoSelect } from './handlers/todo.js';
import { handleTechButton } from './handlers/tech.js';
import { handleComicButton } from './handlers/comics.js';
import { handlePingCommand } from './handlers/ping.js';
import type { HandlerContext } from './handlers/todo.js';

/**
 * All state lives in the customId (§10) — no in-memory component registry —
 * so every button on every historical message keeps working after a restart.
 */
export async function routeInteraction(interaction: Interaction, ctx: HandlerContext): Promise<void> {
  // Slash commands are a different interaction shape entirely — no customId, needs
  // deferReply() not deferUpdate() — so this is a fully separate path from components below.
  if (interaction.isChatInputCommand()) {
    await handlePingCommand(interaction, ctx);
    return;
  }

  if (!isButtonInteraction(interaction) && !isSelectInteraction(interaction)) return;

  const decoded = decodeCustomId(interaction.customId);
  if (!decoded) {
    ctx.logger.warn('unparseable customId', { customId: interaction.customId });
    await interaction.reply({ content: 'This message is stale and no longer usable — sorry! Check today\'s ping instead.', flags: MessageFlags.Ephemeral });
    return;
  }

  // ACK within Discord's 3s window before any Notion/Komga write.
  await interaction.deferUpdate();

  try {
    if (decoded.kind === 'select' && isSelectInteraction(interaction)) {
      await handleTodoSelect(interaction, decoded, ctx);
      return;
    }
    if (decoded.kind === 'button' && isButtonInteraction(interaction)) {
      if (decoded.track === 'tech') {
        await handleTechButton(interaction, decoded, ctx);
        return;
      }
      if (decoded.track === 'comic') {
        await handleComicButton(interaction, decoded, ctx);
        return;
      }
      // track === 'todo' has no standalone button in the current message shape (§10 uses a select menu).
      ctx.logger.warn('unexpected todo button interaction', { ...decoded });
    }
  } catch (err) {
    ctx.logger.error('interaction handler failed — leaving component enabled for retry', { err, customId: interaction.customId });
    await interaction.followUp({ content: `Something went wrong: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
  }
}
