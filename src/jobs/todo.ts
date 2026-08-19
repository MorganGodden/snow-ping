import { NotionClient } from '../clients/notion.js';
import {
  ButtonStyle,
  EmbedBuilder,
  buildButtonRow,
  buildStringSelect,
  type ActionRowBuilder,
  type DiscordBot,
  type MessageActionRowComponentBuilder,
} from '../clients/discord.js';
import { ADD_TASK_BUTTON_ID, encodeSelectId, stripDashes } from '../domain/customId.js';
import { dateProp, getDate, getNumber, getSelect, getStatus, getTitle, getTitleUrl, numberProp } from '../lib/notionProps.js';
import { todayLondon } from '../lib/time.js';
import type { TaskItem } from '../domain/types.js';
import type { Env } from '../config.js';
import type { Logger } from '../logger.js';

export interface JobContext {
  config: Env;
  logger: Logger;
  bot: DiscordBot;
}

export const SELECT_OPTION_CAP = 25;

export function taskLine(task: TaskItem): string {
  const marker = task.carriedCount > 0 ? ` ↻${task.carriedCount}` : '';
  const due = task.due ? ` (due ${task.due})` : '';
  const name = task.url ? `[${task.name}](${task.url})` : task.name;
  return `• ${name}${due}${marker}`;
}

export function buildAddTaskRow(): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return buildButtonRow([{ customId: ADD_TASK_BUTTON_ID, label: '+ Add a task', style: ButtonStyle.Secondary }]);
}

/** Shared by the daily post and the add-task modal (which appends one task to today's message). */
export function buildTodoMessage(tasks: TaskItem[], today: string): { embed: EmbedBuilder; components: ActionRowBuilder<MessageActionRowComponentBuilder>[] } {
  const truncated = tasks.length > SELECT_OPTION_CAP;
  const forSelect = truncated ? tasks.slice(0, SELECT_OPTION_CAP) : tasks;

  const embed = new EmbedBuilder()
    .setTitle("Today's TODOs")
    .setDescription(tasks.map(taskLine).join('\n'))
    .setColor(0x5865f2)
    .setTimestamp(new Date());
  if (truncated) {
    embed.setFooter({ text: `Showing ${SELECT_OPTION_CAP} of ${tasks.length} tasks in the select menu — Discord caps select menus at 25 options.` });
  }

  const selectRow = buildStringSelect(
    encodeSelectId('todo', today),
    'Mark done…',
    forSelect.map((t) => ({ label: t.name.slice(0, 100), value: stripDashes(t.pageId) })),
  );

  return { embed, components: [selectRow, buildAddTaskRow()] };
}

/** §11.1: carry-over query, FirstPinged/CarriedCount bookkeeping, embed + select menu post. */
export async function runTodoJob(ctx: JobContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const today = todayLondon();

  const pages = await notion.queryDataSourceAll(ctx.config.NOTION_DS_TASKS, {
    filter: {
      and: [
        { property: 'Status', status: { does_not_equal: 'Done' } },
        {
          or: [
            { property: 'Due', date: { is_empty: true } },
            { property: 'Due', date: { on_or_before: today } },
          ],
        },
      ],
    },
  });

  const tasks: TaskItem[] = [];
  for (const page of pages) {
    const firstPinged = getDate(page.properties, 'FirstPinged');
    const carriedCountBefore = getNumber(page.properties, 'CarriedCount') ?? 0;

    let newFirstPinged = firstPinged;
    let newCarriedCount = carriedCountBefore;
    if (!firstPinged) {
      newFirstPinged = today;
      await notion.updatePageProperties(page.id, { FirstPinged: dateProp(today) });
    } else {
      newCarriedCount = carriedCountBefore + 1;
      await notion.updatePageProperties(page.id, { CarriedCount: numberProp(newCarriedCount) });
    }

    tasks.push({
      pageId: page.id,
      name: getTitle(page.properties, 'Name') || '(untitled task)',
      url: getTitleUrl(page.properties, 'Name'),
      status: (getStatus(page.properties, 'Status') as TaskItem['status'] | null) ?? 'Not started',
      due: getDate(page.properties, 'Due'),
      priority: getSelect(page.properties, 'Priority') as TaskItem['priority'] | null,
      carriedCount: newCarriedCount,
      firstPinged: newFirstPinged,
    });
  }

  if (tasks.length === 0) {
    await ctx.bot.sendPlain(ctx.config.CHANNEL_TODO, '✅ Nothing outstanding this morning.', [buildAddTaskRow()]);
    ctx.logger.info('todo job: nothing outstanding');
    return;
  }

  const { embed, components } = buildTodoMessage(tasks, today);
  await ctx.bot.sendEmbed(ctx.config.CHANNEL_TODO, embed, components);
  ctx.logger.info('todo job: posted', { count: tasks.length, truncated: tasks.length > SELECT_OPTION_CAP });
}
