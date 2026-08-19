import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { EmbedBuilder, disabledButtonRow } from '../../clients/discord.js';
import { NotionClient } from '../../clients/notion.js';
import { KomgaClient } from '../../clients/komga.js';
import { toDashedUuid } from '../../domain/customId.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';
import { dateProp, getRelationIds, getRichText, selectProp } from '../../lib/notionProps.js';
import { finishSeriesIfComplete } from '../../lib/comicsSeries.js';
import { todayLondon } from '../../lib/time.js';

function buildKomgaClient(ctx: HandlerContext): KomgaClient {
  return new KomgaClient({
    internalUrl: ctx.config.KOMGA_INTERNAL_URL,
    publicUrl: ctx.config.KOMGA_PUBLIC_URL,
    ...(ctx.config.KOMGA_API_KEY ? { apiKey: ctx.config.KOMGA_API_KEY } : {}),
    ...(ctx.config.KOMGA_USER ? { user: ctx.config.KOMGA_USER } : {}),
    ...(ctx.config.KOMGA_PASSWORD ? { password: ctx.config.KOMGA_PASSWORD } : {}),
    logger: ctx.logger,
  });
}

/** Phase 3: Done writes Notion + PATCHes Komga read-progress; Skip advances the queue. */
export async function handleComicButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const pageId = toDashedUuid(decoded.notionPageId);
  const today = todayLondon();

  try {
    let note: string;
    if (decoded.action === 'done') {
      const page = await notion.getPage(pageId);
      const komgaBookId = getRichText(page.properties, 'KomgaBookId');
      const seriesIds = getRelationIds(page.properties, 'Series');

      await notion.updatePageProperties(pageId, { Status: selectProp('Done'), DateCompleted: dateProp(today) });

      const komga = buildKomgaClient(ctx);
      const book = await komga.getBook(komgaBookId);
      await komga.putReadProgress(komgaBookId, { page: book.media.pagesCount, completed: true });

      if (seriesIds[0]) {
        await finishSeriesIfComplete({ notion, queueDataSourceId: ctx.config.NOTION_DS_COMICS_QUEUE, seriesPageId: seriesIds[0], today, logger: ctx.logger });
      }
      note = '✅ Done';
    } else if (decoded.action === 'skip') {
      await notion.updatePageProperties(pageId, { Status: selectProp('Skipped') });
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
