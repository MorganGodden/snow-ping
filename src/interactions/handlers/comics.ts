import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { EmbedBuilder, disabledButtonRow } from '../../clients/discord.js';
import { toDashedUuid } from '../../domain/customId.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';
import { markComicDone, skipComic } from '../itemActions.js';

/** Phase 3: Done writes Notion + PATCHes Komga read-progress; Skip advances the queue. */
export async function handleComicButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  const pageId = toDashedUuid(decoded.notionPageId);

  try {
    let note: string;
    if (decoded.action === 'done') {
      await markComicDone(ctx, pageId);
      note = '✅ Done';
    } else if (decoded.action === 'skip') {
      await skipComic(ctx, pageId);
      note = '⏭️ Skipped';
    } else {
      ctx.logger.warn('comic button: unexpected action', { ...decoded });
      return;
    }

    const originalEmbed = interaction.message.embeds[0];
    const embed = EmbedBuilder.from(originalEmbed ?? new EmbedBuilder()).setFooter({ text: `${note} · ${originalEmbed?.footer?.text ?? ''}` });

    await interaction.editReply({ embeds: [embed], components: [disabledButtonRow(interaction)] });
    ctx.logger.info('comic button: handled', { action: decoded.action, pageId });
  } catch (err) {
    ctx.logger.error('comic button: write failed, leaving message untouched for retry', { err });
    await interaction.followUp({ content: `Something went wrong: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
  }
}
