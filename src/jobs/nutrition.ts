import type { NotionClient } from '../clients/notion.js';
import {
  ButtonStyle,
  EmbedBuilder,
  buildButtonRow,
  buildStringSelect,
  type ActionRowBuilder,
  type MessageActionRowComponentBuilder,
} from '../clients/discord.js';
import { encodeAddNutritionId, encodeSelectId, stripDashes } from '../domain/customId.js';
import { getDate, getNumber, getTitle } from '../lib/notionProps.js';
import { todayLondon } from '../lib/time.js';
import type { NutritionItem } from '../domain/types.js';
import type { JobContext } from './todo.js';

export const NUTRITION_SELECT_OPTION_CAP = 25;

function toNutritionItem(page: { id: string; properties: Record<string, unknown> }, fallbackDate: string): NutritionItem {
  return {
    pageId: page.id,
    description: getTitle(page.properties, 'Name') || '(unnamed item)',
    calories: getNumber(page.properties, 'Calories') ?? 0,
    proteinG: getNumber(page.properties, 'ProteinG') ?? 0,
    loggedDate: getDate(page.properties, 'Date') ?? fallbackDate,
  };
}

/** Notion excludes archived pages from query results, so a "removed" item just stops showing up here. */
export async function queryNutritionItemsForDate(notion: NotionClient, dataSourceId: string, date: string): Promise<NutritionItem[]> {
  const pages = await notion.queryDataSourceAll(dataSourceId, {
    filter: { property: 'Date', date: { equals: date } },
  });
  return pages.map((p) => toNutritionItem(p, date));
}

export function nutritionLine(item: NutritionItem): string {
  return `• ${item.description} — ${item.calories} kcal · ${item.proteinG}g protein`;
}

export function nutritionTotals(items: NutritionItem[]): { calories: number; proteinG: number } {
  return items.reduce((acc, i) => ({ calories: acc.calories + i.calories, proteinG: acc.proteinG + i.proteinG }), { calories: 0, proteinG: 0 });
}

export function buildAddNutritionRow(date: string): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return buildButtonRow([{ customId: encodeAddNutritionId(date), label: '+ Log food/drink', style: ButtonStyle.Secondary }]);
}

/**
 * Shared by the daily post and the add/remove handlers, which always rebuild the whole message
 * from a fresh Notion query rather than editing the embed text in place — simpler and never drifts
 * from the totals, at the cost of one extra query per interaction.
 */
export function buildNutritionMessage(items: NutritionItem[], today: string): { embed: EmbedBuilder; components: ActionRowBuilder<MessageActionRowComponentBuilder>[] } {
  const truncated = items.length > NUTRITION_SELECT_OPTION_CAP;
  const forSelect = truncated ? items.slice(0, NUTRITION_SELECT_OPTION_CAP) : items;
  const totals = nutritionTotals(items);

  const embed = new EmbedBuilder()
    .setTitle(`🥗 Nutrition — ${today}`)
    .setDescription(items.length > 0 ? items.map(nutritionLine).join('\n') : '_Nothing logged yet — tap below to add something._')
    .addFields({ name: 'Total', value: `${totals.calories} kcal · ${totals.proteinG}g protein` })
    .setColor(0x57f287)
    .setTimestamp(new Date());
  if (truncated) {
    embed.setFooter({ text: `Showing ${NUTRITION_SELECT_OPTION_CAP} of ${items.length} items in the remove menu — Discord caps select menus at 25 options.` });
  }

  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  if (forSelect.length > 0) {
    components.push(
      buildStringSelect(
        encodeSelectId('nutrition', today),
        'Remove item(s)…',
        forSelect.map((i) => ({ label: i.description.slice(0, 100), value: stripDashes(i.pageId) })),
      ),
    );
  }
  components.push(buildAddNutritionRow(today));

  return { embed, components };
}

/** Each day starts a fresh, empty log — items are added throughout the day via the "+ Log food/drink" button; past days' messages stand as the log. */
export async function runNutritionJob(ctx: JobContext): Promise<void> {
  const today = todayLondon();
  const { embed, components } = buildNutritionMessage([], today);
  await ctx.bot.sendEmbed(ctx.config.CHANNEL_NUTRITION, embed, components);
  ctx.logger.info('nutrition job: posted fresh daily log', { today });
}
