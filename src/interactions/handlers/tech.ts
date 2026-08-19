import { ComponentType, type ButtonComponent, type ButtonInteraction } from 'discord.js';
import { EmbedBuilder, buildButtonRow } from '../../clients/discord.js';
import { NotionClient } from '../../clients/notion.js';
import { toDashedUuid } from '../../domain/customId.js';
import type { DecodedButtonId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';
import { dateProp, getNumber, numberProp, selectProp } from '../../lib/notionProps.js';
import { todayLondon } from '../../lib/time.js';

function disabledButtonRow(interaction: ButtonInteraction) {
  const buttons = interaction.message.components
    .filter((row): row is Extract<typeof row, { type: ComponentType.ActionRow }> => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components)
    .filter((c): c is ButtonComponent => c.type === ComponentType.Button);

  return buildButtonRow(
    buttons.map((b) => ({ customId: b.customId ?? '', label: b.label ?? '', style: b.style, disabled: true })),
  );
}

/** §Phase 2: Done sets Status=Done/DateCompleted; Defer increments CarriedCount, stays Active. */
export async function handleTechButton(interaction: ButtonInteraction, decoded: DecodedButtonId, ctx: HandlerContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const pageId = toDashedUuid(decoded.notionPageId);
  const today = todayLondon();

  try {
    let note: string;
    if (decoded.action === 'done') {
      await notion.updatePageProperties(pageId, { Status: selectProp('Done'), DateCompleted: dateProp(today) });
      note = '✅ Done';
    } else if (decoded.action === 'defer') {
      const page = await notion.getPage(pageId);
      const carriedCount = getNumber(page.properties, 'CarriedCount') ?? 0;
      await notion.updatePageProperties(pageId, { CarriedCount: numberProp(carriedCount + 1) });
      note = '⏭️ Deferred — you\'ll see this again another day';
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
    await interaction.followUp({ content: `Something went wrong: ${String(err)}. Try again.`, ephemeral: true });
  }
}
