import { ComponentType, MessageFlags, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuComponent, type StringSelectMenuInteraction } from 'discord.js';
import { EmbedBuilder, TextInputStyle, buildModal, buildStringSelect } from '../../clients/discord.js';
import { NotionClient } from '../../clients/notion.js';
import { ADD_TASK_MODAL_ID, encodeSelectId, stripDashes, toDashedUuid } from '../../domain/customId.js';
import type { DecodedSelectId } from '../../domain/types.js';
import type { Env } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { Scheduler } from '../../scheduler.js';
import { dateProp, statusProp, titleProp } from '../../lib/notionProps.js';
import { todayLondon } from '../../lib/time.js';
import { SELECT_OPTION_CAP, buildAddTaskRow, taskLine } from '../../jobs/todo.js';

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
  const components = [
    ...(remaining.length > 0
      ? [
          buildStringSelect(
            encodeSelectId('todo', decoded.date),
            'Mark done…',
            remaining.map((o) => (o.description ? { label: o.label, value: o.value, description: o.description } : { label: o.label, value: o.value })),
          ),
        ]
      : []),
    // Always keep the add-task button — every todo message has one (jobs/todo.ts), and losing it
    // on the first edit was the bug: this rebuild used to replace components wholesale, not merge.
    buildAddTaskRow(),
  ];

  await interaction.editReply({ embeds: [embed], components });
  ctx.logger.info('todo select: marked done', { count: interaction.values.length });
}

/**
 * showModal() must be the interaction's first and only direct response — no deferUpdate()/reply()
 * before it — so this is only reachable via router.ts's early customId match, never through the
 * deferUpdate()-then-dispatch path the rest of this file's button/select handling uses.
 */
export async function handleAddTaskButton(interaction: ButtonInteraction): Promise<void> {
  const modal = buildModal(ADD_TASK_MODAL_ID, 'Add a task', [
    { customId: 'name', label: 'Task', style: TextInputStyle.Short, required: true, maxLength: 200 },
    { customId: 'url', label: 'URL (optional, links the task title)', style: TextInputStyle.Short, required: false },
  ]);
  await interaction.showModal(modal);
}

/**
 * Edits today's ping in place (appends the new task to the existing embed/select) rather than
 * posting a separate confirmation — modal submissions on a message-component-triggered modal can
 * respond with deferUpdate()/editReply() the same way a button click can, targeting the message
 * the "+ Add a task" button lives on (interaction.message, populated because the modal was shown
 * from a component on that message).
 */
export async function handleAddTaskModalSubmit(interaction: ModalSubmitInteraction, ctx: HandlerContext): Promise<void> {
  const name = interaction.fields.getTextInputValue('name').trim();
  const urlRaw = interaction.fields.getTextInputValue('url').trim();

  let url: string | undefined;
  if (urlRaw) {
    const withScheme = /^https?:\/\//i.test(urlRaw) ? urlRaw : `https://${urlRaw}`;
    try {
      url = new URL(withScheme).toString();
    } catch {
      await interaction.reply({ content: `⚠️ "${urlRaw}" isn't a valid URL. Nothing was added; try again.`, flags: MessageFlags.Ephemeral });
      return;
    }
  }

  if (!interaction.message) {
    // Defensive fallback — shouldn't happen, since this modal is only ever shown from a button on a message.
    await interaction.reply({ content: "Couldn't find the original ping message to update — try running the job again.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();

  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  let created: { id: string };
  try {
    created = await notion.createPage({ data_source_id: ctx.config.NOTION_DS_TASKS }, { Name: titleProp(name, url), Status: statusProp('Not started') });
  } catch (err) {
    ctx.logger.error('add-task modal: notion write failed', { err });
    await interaction.followUp({ content: `Something went wrong: ${String(err)}. Try again.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const newLine = taskLine({ pageId: created.id, name, url: url ?? null, status: 'Not started', due: null, priority: null, carriedCount: 0, firstPinged: null });
  const newOption = { label: name.slice(0, 100), value: stripDashes(created.id) };

  const originalEmbed = interaction.message.embeds[0];
  const selectComponent = interaction.message.components
    .filter((row): row is Extract<typeof row, { type: ComponentType.ActionRow }> => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components)
    .find((c): c is StringSelectMenuComponent => c.type === ComponentType.StringSelect);

  if (!originalEmbed || !selectComponent) {
    // The "nothing outstanding" plain-text state has no embed/select yet — this is the first task of the day.
    const embed = new EmbedBuilder().setTitle("Today's TODOs").setDescription(newLine).setColor(0x5865f2).setTimestamp(new Date());
    const selectRow = buildStringSelect(encodeSelectId('todo', todayLondon()), 'Mark done…', [newOption]);
    await interaction.editReply({ content: '', embeds: [embed], components: [selectRow, buildAddTaskRow()] });
  } else {
    const embed = EmbedBuilder.from(originalEmbed).setDescription(`${originalEmbed.description ?? ''}\n${newLine}`);
    const options = [
      ...selectComponent.options.map((o) => (o.description ? { label: o.label, value: o.value, description: o.description } : { label: o.label, value: o.value })),
      newOption,
    ].slice(0, SELECT_OPTION_CAP);
    const selectRow = buildStringSelect(encodeSelectId('todo', todayLondon()), 'Mark done…', options);
    await interaction.editReply({ embeds: [embed], components: [selectRow, buildAddTaskRow()] });
  }

  ctx.logger.info('add-task modal: created task and updated ping message', { name, hasUrl: Boolean(url) });
}
