import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { EmbedBuilder, disabledButtonRow } from '../../clients/discord.js';
import { toDashedUuid } from '../../domain/customId.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';
import { deferReading, markReadingDone, skipReading } from '../itemActions.js';

/** Done sets Status=Done/DateCompleted; Skip rejects the item; Defer returns it to the Backlog with one more carry. */
export async function handleTechButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  const pageId = toDashedUuid(decoded.notionPageId);

  try {
    let note: string;
    if (decoded.action === 'done') {
      await markReadingDone(ctx, pageId);
      note = '✅ Done';
    } else if (decoded.action === 'defer') {
      await deferReading(ctx, pageId);
      note = '⏭️ Deferred — you\'ll see this again another day';
    } else if (decoded.action === 'skip') {
      await skipReading(ctx, pageId);
      note = '⏭️ Skipped';
    } else {
      ctx.logger.warn('tech button: unexpected action', { ...decoded });
      return;
    }

    const originalEmbed = interaction.message.embeds[0];
    const embed = EmbedBuilder.from(originalEmbed ?? new EmbedBuilder()).setFooter({ text: `${note} · ${originalEmbed?.footer?.text ?? ''}` });

    await interaction.editReply({ embeds: [embed], components: [disabledButtonRow(interaction)] });
    ctx.logger.info('tech button: handled', { action: decoded.action, pageId });
  } catch (err) {
    ctx.logger.error('tech button: notion write failed, leaving message untouched for retry', { err });
    await interaction.followUp({ content: `Something went wrong: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
  }
}
