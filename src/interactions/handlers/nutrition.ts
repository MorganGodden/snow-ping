import { MessageFlags, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction } from 'discord.js';
import { z } from 'zod';
import { TextInputStyle, buildModal } from '../../clients/discord.js';
import { NotionClient } from '../../clients/notion.js';
import { callClaude } from '../../clients/claude.js';
import { ADD_NUTRITION_MODAL_ID, toDashedUuid } from '../../domain/customId.js';
import type { DecodedSelectId } from '../../domain/types.js';
import type { HandlerContext } from './todo.js';
import { dateProp, numberProp, titleProp } from '../../lib/notionProps.js';
import { todayLondon } from '../../lib/time.js';
import { buildNutritionMessage, queryNutritionItemsForDate } from '../../jobs/nutrition.js';

const NUTRITION_TEXT_FIELD = 'text';

const EstimateSchema = z.object({
  items: z
    .array(
      z.object({
        description: z.string().min(1),
        calories: z.number().nonnegative(),
        proteinG: z.number().nonnegative(),
      }),
    )
    .min(1),
});

const ESTIMATE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          calories: { type: 'number' },
          proteinG: { type: 'number' },
        },
        required: ['description', 'calories', 'proteinG'],
      },
    },
  },
  required: ['items'],
};

function buildEstimatePrompt(text: string): string {
  return [
    'Estimate calories and protein for this free-text food/drink log entry. If it describes more than one distinct',
    'food or drink (e.g. "eggs on toast and a coffee"), split it into one item per food/drink; otherwise return a',
    'single item. Assume typical/average portion sizes when the entry doesn\'t specify one, and always give your best',
    'realistic estimate rather than refusing — this is a personal log, not a medical record.',
    '',
    '"description" should be a short, clean label for the item (e.g. "2 fried eggs", "black coffee"), not the raw input.',
    '"calories" is kcal. "proteinG" is grams of protein.',
    '',
    `Entry: "${text}"`,
  ].join('\n');
}

/**
 * showModal() must be this interaction's first and only direct response — no deferUpdate()/reply()
 * before it — so router.ts matches this by fixed customId before decodeCustomId ever sees it.
 */
export async function handleAddNutritionButton(interaction: ButtonInteraction): Promise<void> {
  const modal = buildModal(ADD_NUTRITION_MODAL_ID, 'Log food or drink', [
    { customId: NUTRITION_TEXT_FIELD, label: 'What did you have?', style: TextInputStyle.Paragraph, required: true, maxLength: 300 },
  ]);
  await interaction.showModal(modal);
}

/** Estimates the free-text entry via Claude, writes one Notion page per resulting item, then rebuilds today's message from Notion. */
export async function handleAddNutritionModalSubmit(interaction: ModalSubmitInteraction, ctx: HandlerContext): Promise<void> {
  const text = interaction.fields.getTextInputValue(NUTRITION_TEXT_FIELD).trim();
  if (!text) {
    await interaction.reply({ content: '⚠️ That was empty — nothing added.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!interaction.message) {
    // Defensive fallback — shouldn't happen, since this modal is only ever shown from a button on a message.
    await interaction.reply({ content: "Couldn't find the original ping message to update — try running the job again.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();

  const result = await callClaude({
    prompt: buildEstimatePrompt(text),
    jsonSchema: ESTIMATE_JSON_SCHEMA,
    schema: EstimateSchema,
    oauthToken: ctx.config.CLAUDE_CODE_OAUTH_TOKEN,
    maxTurns: 4,
    maxBudgetUsd: 0.2,
    label: 'nutrition-estimate',
    logger: ctx.logger,
  });

  if (!result.ok) {
    ctx.logger.warn('nutrition modal: claude estimate failed', { reason: result.reason, detail: result.detail });
    await interaction.followUp({ content: `Couldn't estimate that entry (${result.reason}). Nothing was added — try again or rephrase.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const today = todayLondon();

  try {
    for (const item of result.data.items) {
      await notion.createPage(
        { data_source_id: ctx.config.NOTION_DS_NUTRITION_LOG },
        {
          Name: titleProp(item.description),
          Calories: numberProp(Math.round(item.calories)),
          ProteinG: numberProp(Math.round(item.proteinG)),
          Date: dateProp(today),
        },
      );
    }
  } catch (err) {
    ctx.logger.error('nutrition modal: notion write failed', { err });
    await interaction.followUp({ content: `Something went wrong saving that: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const items = await queryNutritionItemsForDate(notion, ctx.config.NOTION_DS_NUTRITION_LOG, today);
  const { embed, components } = buildNutritionMessage(items, today);
  await interaction.editReply({ embeds: [embed], components });

  ctx.logger.info('nutrition modal: added item(s)', { count: result.data.items.length, raw: text });
}

/** Select values are the Notion page ids to remove — archives each, then rebuilds the message from Notion's current state. */
export async function handleNutritionSelect(interaction: StringSelectMenuInteraction, decoded: DecodedSelectId, ctx: HandlerContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });

  try {
    for (const value of interaction.values) {
      await notion.archivePage(toDashedUuid(value));
    }
  } catch (err) {
    // Leave the message untouched (never called editReply yet) so the select menu remains usable for a retry.
    ctx.logger.error('nutrition select: notion write failed, leaving message untouched for retry', { err });
    await interaction.followUp({ content: `Failed to remove item(s): ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const items = await queryNutritionItemsForDate(notion, ctx.config.NOTION_DS_NUTRITION_LOG, decoded.date);
  const { embed, components } = buildNutritionMessage(items, decoded.date);
  await interaction.editReply({ embeds: [embed], components });

  ctx.logger.info('nutrition select: removed item(s)', { count: interaction.values.length });
}
