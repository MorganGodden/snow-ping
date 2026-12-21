import { MessageFlags, type Interaction } from 'discord.js';
import { ADD_TASK_BUTTON_ID, ADD_TASK_MODAL_ID, decodeCustomId } from '../domain/customId.js';
import { isButtonInteraction, isSelectInteraction } from '../clients/discord.js';
import { handleAddTaskButton, handleAddTaskModalSubmit, handleTodoSelect } from './handlers/todo.js';
import { handleTechButton } from './handlers/tech.js';
import { handleComicButton } from './handlers/comics.js';
import { handleAddNutritionButton, handleAddNutritionModalSubmit, handleNutritionSelect } from './handlers/nutrition.js';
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

  // The add-task button/modal don't target an existing Notion page (there isn't one yet), so
  // they're matched by fixed customId before decodeCustomId's v1 scheme even sees them.
  // showModal() must be interaction.isButton()'s first response — no deferUpdate() first.
  if (isButtonInteraction(interaction) && interaction.customId === ADD_TASK_BUTTON_ID) {
    await handleAddTaskButton(interaction);
    return;
  }
  if (interaction.isModalSubmit() && interaction.customId === ADD_TASK_MODAL_ID) {
    await handleAddTaskModalSubmit(interaction, ctx);
    return;
  }
  // Nutrition's add button/modal share one v1 customId that encodes the message's own date (see
  // encodeAddNutritionId/DecodedAddNutritionId) — decoded here, before the button/select-only
  // filter below, so showModal() can still be this button interaction's first response.
  if (isButtonInteraction(interaction) || interaction.isModalSubmit()) {
    const addDecoded = decodeCustomId(interaction.customId);
    if (addDecoded?.kind === 'addNutrition') {
      if (isButtonInteraction(interaction)) {
        await handleAddNutritionButton(interaction, addDecoded.date);
      } else if (interaction.isModalSubmit()) {
        await handleAddNutritionModalSubmit(interaction, addDecoded.date, ctx);
      }
      return;
    }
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
      if (decoded.track === 'nutrition') {
        await handleNutritionSelect(interaction, decoded, ctx);
        return;
      }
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
