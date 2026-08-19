import { z } from 'zod';
import { NotionClient } from '../clients/notion.js';
import { callClaude } from '../clients/claude.js';
import { EmbedBuilder, ButtonStyle, buildButtonRow } from '../clients/discord.js';
import { encodeButtonId } from '../domain/customId.js';
import {
  dateProp,
  getDate,
  getMultiSelect,
  getNumber,
  getRelationIds,
  getRichText,
  getSelect,
  getTitle,
  getUrl,
  numberProp,
  richTextProp,
  selectProp,
} from '../lib/notionProps.js';
import { htmlToText } from '../lib/htmlToText.js';
import { todayLondon } from '../lib/time.js';
import type { ReadingItem, ReadingStatus } from '../domain/types.js';
import type { JobContext } from './todo.js';

const FALLBACK_SUMMARY = 'Summary unavailable right now — here\'s the link.';

const SummarySchema = z.object({ summary: z.string().min(1) });

function toReadingItem(page: { id: string; properties: Record<string, unknown> }): ReadingItem {
  return {
    pageId: page.id,
    title: getTitle(page.properties, 'Name') || '(untitled)',
    tracks: getMultiSelect(page.properties, 'Tracks') as ReadingItem['tracks'],
    subtopic: getRichText(page.properties, 'Subtopic'),
    difficulty: (getSelect(page.properties, 'Difficulty') as ReadingItem['difficulty']) ?? 'Intro',
    prerequisitePageIds: getRelationIds(page.properties, 'Prerequisites'),
    status: (getSelect(page.properties, 'Status') as ReadingStatus) ?? 'Backlog',
    priority: getNumber(page.properties, 'Priority') ?? 0,
    estimatedMinutes: getNumber(page.properties, 'EstimatedMinutes') ?? 0,
    resourceUrl: getUrl(page.properties, 'ResourceURL') ?? '',
    extraResources: getRichText(page.properties, 'ExtraResources').split('\n').filter(Boolean),
    sourceType: (getSelect(page.properties, 'SourceType') as ReadingItem['sourceType']) ?? 'blog',
    addedBy: (getSelect(page.properties, 'AddedBy') as ReadingItem['addedBy']) ?? 'manual',
    summary: getRichText(page.properties, 'Summary') || null,
    dateAdded: getDate(page.properties, 'DateAdded') ?? todayLondon(),
    dateCompleted: getDate(page.properties, 'DateCompleted'),
    carriedCount: getNumber(page.properties, 'CarriedCount') ?? 0,
  };
}

async function fetchArticleText(url: string, logger: JobContext['logger']): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      logger.warn('tech job: article fetch failed', { url, status: res.status });
      return null;
    }
    return htmlToText(await res.text());
  } catch (err) {
    logger.warn('tech job: article fetch threw', { url, err });
    return null;
  }
}

async function summarise(item: ReadingItem, ctx: JobContext): Promise<string | null> {
  const text = await fetchArticleText(item.resourceUrl, ctx.logger);
  if (!text) return null;

  const prompt = [
    `Title: ${item.title}`,
    item.subtopic ? `Subtopic: ${item.subtopic}` : null,
    `Source type: ${item.sourceType}`,
    '',
    'Write the actual summary content itself — 2-4 sentences a reader could read standalone to decide',
    'whether to open the full article. Do NOT describe what a summary would contain or narrate that',
    'you wrote one; the `summary` field must be the summary prose itself, nothing else.',
    '',
    'Article text:',
    text,
  ]
    .filter((line) => line !== null)
    .join('\n');

  const result = await callClaude({
    prompt,
    jsonSchema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
    schema: SummarySchema,
    oauthToken: ctx.config.CLAUDE_CODE_OAUTH_TOKEN,
    label: 'tech-job-summary',
    logger: ctx.logger,
  });

  if (!result.ok) {
    ctx.logger.warn('tech job: claude summarisation failed, using fallback', { reason: result.reason, detail: result.detail });
    return null;
  }
  return result.data.summary;
}

/** Phase 2: Reading Backlog selection, Claude summarisation with caching/fallback, embed post. */
export async function runTechJob(ctx: JobContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const today = todayLondon();

  const pages = await notion.queryDataSourceAll(ctx.config.NOTION_DS_READING_BACKLOG);
  const items = pages.map(toReadingItem);
  const statusById = new Map(items.map((i) => [i.pageId, i.status]));

  const candidates = items.filter((i) => i.status === 'Backlog' || i.status === 'Active');
  const ready = candidates.filter((i) =>
    i.prerequisitePageIds.every((prereqId) => {
      const prereqStatus = statusById.get(prereqId);
      if (!prereqStatus) {
        ctx.logger.warn('tech job: prerequisite id not found, treating as unsatisfied', { item: i.pageId, prereqId });
        return false;
      }
      return prereqStatus === 'Done';
    }),
  );

  if (ready.length === 0) {
    await ctx.bot.sendPlain(ctx.config.CHANNEL_TECH, "📚 Nothing ready to read — backlog's empty or everything's still blocked on prerequisites.");
    ctx.logger.info('tech job: nothing ready');
    return;
  }

  ready.sort((a, b) => a.priority - b.priority || b.carriedCount - a.carriedCount || a.estimatedMinutes - b.estimatedMinutes);
  const selected = ready[0]!;

  if (selected.status === 'Backlog') {
    await notion.updatePageProperties(selected.pageId, { Status: selectProp('Active') });
  } else {
    await notion.updatePageProperties(selected.pageId, { CarriedCount: numberProp(selected.carriedCount + 1) });
  }

  let summaryText = selected.summary;
  if (!summaryText) {
    summaryText = await summarise(selected, ctx);
    if (summaryText) {
      await notion.updatePageProperties(selected.pageId, { Summary: richTextProp(summaryText) });
    }
  }

  const embed = new EmbedBuilder()
    .setTitle(selected.title)
    .setURL(selected.resourceUrl)
    .setDescription(summaryText ?? FALLBACK_SUMMARY)
    .setFooter({
      text: `${selected.subtopic || selected.tracks.join(', ') || 'Reading'} · ${selected.difficulty} · ~${selected.estimatedMinutes}min · ${selected.sourceType}`,
    })
    .setColor(0x57f287)
    .setTimestamp(new Date());

  const buttonRow = buildButtonRow([
    { customId: encodeButtonId('done', 'tech', selected.pageId), label: 'Done', style: ButtonStyle.Success },
    { customId: encodeButtonId('defer', 'tech', selected.pageId), label: 'Defer', style: ButtonStyle.Secondary },
  ]);

  await ctx.bot.sendEmbed(ctx.config.CHANNEL_TECH, embed, [buttonRow]);
  ctx.logger.info('tech job: posted', { item: selected.pageId, cachedSummary: Boolean(selected.summary), today });
}
