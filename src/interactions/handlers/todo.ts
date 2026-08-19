import { ComponentType, MessageFlags, type StringSelectMenuComponent, type StringSelectMenuInteraction } from 'discord.js';
import { EmbedBuilder, buildStringSelect } from '../../clients/discord.js';
import { NotionClient } from '../../clients/notion.js';
import { encodeSelectId, toDashedUuid } from '../../domain/customId.js';
import type { DecodedSelectId } from '../../domain/types.js';
import type { Env } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { Scheduler } from '../../scheduler.js';
import { dateProp, statusProp } from '../../lib/notionProps.js';
import { todayLondon } from '../../lib/time.js';

export interface HandlerContext {
  config: Env;
  logger: Logger;
  scheduler: Scheduler;
}

/** §10: writes Status=Done + CompletedAt for each selected task, strikes through its line, and rebuilds the select menu with the remaining tasks. */
export async function handleTodoSelect(interaction: StringSelectMenuInteraction, decoded: DecodedSelectId, ctx: HandlerContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const today = todayLondon();

  const selectComponent = interaction.message.components
    .filter((row): row is Extract<typeof row, { type: ComponentType.ActionRow }> => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components)
    .find((c): c is StringSelectMenuComponent => c.type === ComponentType.StringSelect && c.customId === interaction.customId);

  if (!selectComponent) {
    ctx.logger.error('todo select: could not find matching select component on message', { customId: interaction.customId });
    await interaction.followUp({ content: 'Something went wrong reading the message state — try again.', flags: MessageFlags.Ephemeral });
    return;
  }

  const selectedValues = new Set(interaction.values);

  try {
    for (const value of interaction.values) {
      await notion.updatePageProperties(toDashedUuid(value), {
        Status: statusProp('Done'),
        CompletedAt: dateProp(today),
      });
    }
  } catch (err) {
    // Leave the message untouched (never called editReply yet) so the select menu remains usable for a retry.
    ctx.logger.error('todo select: notion write failed, leaving message untouched for retry', { err });
    await interaction.followUp({ content: `Failed to mark task(s) done: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const originalEmbed = interaction.message.embeds[0];
  const descriptionLines = (originalEmbed?.description ?? '').split('\n');
  // Select options were built from the same, same-order slice of tasks as the first N description
  // lines (see jobs/todo.ts), so pairing by index is exact — no ambiguity from similar task names.
  const newDescription = descriptionLines
    .map((line, i) => {
      const option = selectComponent.options[i];
      const isDone = option !== undefined && selectedValues.has(option.value);
      return isDone ? `~~${line}~~` : line;
    })
    .join('\n');

  const embed = EmbedBuilder.from(originalEmbed ?? new EmbedBuilder()).setDescription(newDescription);

  const remaining = selectComponent.options.filter((o) => !selectedValues.has(o.value));
  const components =
    remaining.length > 0
      ? [
          buildStringSelect(
            encodeSelectId('todo', decoded.date),
            'Mark done…',
            remaining.map((o) => (o.description ? { label: o.label, value: o.value, description: o.description } : { label: o.label, value: o.value })),
          ),
        ]
      : [];

  await interaction.editReply({ embeds: [embed], components });
  ctx.logger.info('todo select: marked done', { count: interaction.values.length });
}
