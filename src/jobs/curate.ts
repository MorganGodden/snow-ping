import { z } from 'zod';
import { NotionClient } from '../clients/notion.js';
import { callClaude } from '../clients/claude.js';
import {
  dateProp,
  getDate,
  getMultiSelect,
  getNumber,
  getRichText,
  getSelect,
  getTitle,
  getUrl,
  multiSelectProp,
  numberProp,
  richTextProp,
  selectProp,
  titleProp,
  urlProp,
} from '../lib/notionProps.js';
import { todayLondon } from '../lib/time.js';
import type { JobContext } from './todo.js';

/** Kept in sync with the Reading Backlog's live Tracks multi_select options (scripts/seed-notion.ts). */
const ALLOWED_TRACKS = ['UI/UX', 'Vue', 'Nuxt', 'TypeScript', 'Architecture', 'Testing', 'Methodology', 'Tooling'] as const;

/** Tracks to bias toward while the backlog is thin — Claude can still range outside these if reading history warrants it. */
const PRIORITY_TRACKS = ['UI/UX', 'Vue', 'Nuxt'];

// The tech job consumes one item per weekday (5/week) but curate only runs weekly, so the
// queue (Backlog + Active) needs topping up to roughly a week's reads plus a small buffer —
// otherwise a run that finds only 2-3 good topics leaves the backlog dry before Sunday.
const TARGET_QUEUE_SIZE = 8;
const MAX_HISTORY_ITEMS = 60;

const CandidateSchema = z.object({
  title: z.string().min(1),
  tracks: z.array(z.enum(ALLOWED_TRACKS)).min(1),
  subtopic: z.string().min(1),
  difficulty: z.enum(['Intro', 'Core', 'Advanced']),
  sourceType: z.enum(['docs', 'blog', 'paper', 'video', 'spec', 'release-notes']),
  estimatedMinutes: z.number().int().positive(),
  resourceUrl: z.string().url(),
  rationale: z.string().min(1),
});
const CurationSchema = z.object({ items: z.array(CandidateSchema).max(TARGET_QUEUE_SIZE) });
type Candidate = z.infer<typeof CandidateSchema>;

const CURATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      maxItems: TARGET_QUEUE_SIZE,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          tracks: { type: 'array', items: { type: 'string', enum: ALLOWED_TRACKS as unknown as string[] } },
          subtopic: { type: 'string' },
          difficulty: { type: 'string', enum: ['Intro', 'Core', 'Advanced'] },
          sourceType: { type: 'string', enum: ['docs', 'blog', 'paper', 'video', 'spec', 'release-notes'] },
          estimatedMinutes: { type: 'integer' },
          resourceUrl: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['title', 'tracks', 'subtopic', 'difficulty', 'sourceType', 'estimatedMinutes', 'resourceUrl', 'rationale'],
      },
    },
  },
  required: ['items'],
};

interface BacklogSummary {
  title: string;
  tracks: string[];
  subtopic: string;
  status: string;
  resourceUrl: string;
  priority: number;
  dateAdded: string;
  dateCompleted: string | null;
}

function toSummary(page: { id: string; properties: Record<string, unknown> }): BacklogSummary {
  return {
    title: getTitle(page.properties, 'Name') || '(untitled)',
    tracks: getMultiSelect(page.properties, 'Tracks'),
    subtopic: getRichText(page.properties, 'Subtopic'),
    status: getSelect(page.properties, 'Status') ?? 'Backlog',
    resourceUrl: getUrl(page.properties, 'ResourceURL') ?? '',
    priority: getNumber(page.properties, 'Priority') ?? 0,
    dateAdded: getDate(page.properties, 'DateAdded') ?? '',
    dateCompleted: getDate(page.properties, 'DateCompleted'),
  };
}

function formatLine(item: BacklogSummary): string {
  const parts = [item.title, item.tracks.join('/'), item.subtopic].filter(Boolean);
  return `- ${parts.join(' — ')}`;
}

function buildPrompt(done: BacklogSummary[], skipped: BacklogSummary[], queued: BacklogSummary[], target: number): string {
  return [
    'You are curating a personal technical reading backlog stored in Notion. Your job is to propose the next',
    'new reading topics — NOT to summarise or re-list what already exists.',
    '',
    `The backlog currently has ${queued.length} unread item(s) queued. A daily ping consumes one item per weekday, so`,
    `the queue needs a healthy buffer of about ${TARGET_QUEUE_SIZE} items (roughly a week of weekday reads plus a`,
    `small buffer) to avoid running dry before the next curation pass. Propose up to ${target} new topics to close`,
    'that gap — do not stop early out of excess caution while the buffer is below target, but still hold the quality',
    'bar: every topic must be a genuine, well-sourced next step, not a placeholder to hit the count.',
    '',
    `Allowed track values (pick only from this list): ${ALLOWED_TRACKS.join(', ')}.`,
    `Right now, bias toward these tracks if a good next topic fits them: ${PRIORITY_TRACKS.join(', ')}. That said, use judgement —`,
    'if the reading history clearly points somewhere else (e.g. a prerequisite gap, or a natural follow-on to something just',
    'finished), propose that instead. Do not force a fit into the priority tracks.',
    '',
    `Already read and confirmed (${done.length} items — this is your strongest signal for what "next" should build on):`,
    done.length > 0 ? done.map(formatLine).join('\n') : '(none yet — this is the first curation pass, so lean on the priority tracks above)',
    '',
    `Explicitly skipped/rejected (${skipped.length} items — avoid resurfacing similar topics without a strong reason):`,
    skipped.length > 0 ? skipped.map(formatLine).join('\n') : '(none)',
    '',
    `Already queued, not yet read (${queued.length} items — do NOT propose duplicates or close variants of these):`,
    queued.length > 0 ? queued.map(formatLine).join('\n') : '(none)',
    '',
    'For each proposed topic:',
    '- Use web search to find ONE real, currently-live, high-quality resource (official docs, a strong blog post/tutorial,',
    '  a spec, or release notes). Only use a URL you actually found via search/fetch — never invent or guess one.',
    '- title: a short, specific title for the reading item (not just the resource\'s page title if that\'s generic).',
    '- tracks: 1-2 values from the allowed list above.',
    '- subtopic: a few words naming the specific angle (this appears in the Discord ping footer).',
    '- difficulty: Intro/Core/Advanced, relative to what\'s already been read.',
    '- sourceType: docs/blog/paper/video/spec/release-notes.',
    '- estimatedMinutes: a realistic read/watch time.',
    '- resourceUrl: the real URL you found.',
    '- rationale: 1-2 sentences on why this is a good next topic given the reading history above.',
    '',
    `Aim for ${target} items to bring the buffer up to target. Only fall short of that if you genuinely can't find`,
    `${target} distinct, worthwhile topics — never pad with a weak or redundant one just to hit the count.`,
  ].join('\n');
}

async function urlIsReachable(url: string, logger: JobContext['logger']): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8_000), redirect: 'follow' });
    if (res.ok) return true;
    // Some servers reject HEAD (405/403) but serve GET fine — retry once before giving up.
    if (res.status === 405 || res.status === 403) {
      const retry = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(8_000), redirect: 'follow' });
      return retry.ok;
    }
    logger.warn('curate job: candidate URL unreachable', { url, status: res.status });
    return false;
  } catch (err) {
    logger.warn('curate job: candidate URL fetch threw', { url, err });
    return false;
  }
}

/** Ongoing sourcing: finds new reading topics via web search, cross-referenced against reading history, and queues them. */
export async function runCurateJob(ctx: JobContext): Promise<void> {
  const notion = new NotionClient({ token: ctx.config.NOTION_TOKEN, version: ctx.config.NOTION_VERSION, logger: ctx.logger });
  const today = todayLondon();

  const pages = await notion.queryDataSourceAll(ctx.config.NOTION_DS_READING_BACKLOG);
  const items = pages.map(toSummary);

  const done = items
    .filter((i) => i.status === 'Done')
    .sort((a, b) => (b.dateCompleted ?? '').localeCompare(a.dateCompleted ?? ''))
    .slice(0, MAX_HISTORY_ITEMS);
  const skipped = items.filter((i) => i.status === 'Skipped').slice(0, MAX_HISTORY_ITEMS);
  const queued = items.filter((i) => i.status === 'Backlog' || i.status === 'Active');

  const existingTitles = new Set(items.map((i) => i.title.trim().toLowerCase()));
  const existingUrls = new Set(items.map((i) => i.resourceUrl.trim().toLowerCase()).filter(Boolean));
  const maxQueuedPriority = queued.reduce((max, i) => Math.max(max, i.priority), 0);

  const target = Math.max(0, TARGET_QUEUE_SIZE - queued.length);
  if (target === 0) {
    ctx.logger.info('curate job: backlog already has a healthy buffer, skipping', { queued: queued.length, target: TARGET_QUEUE_SIZE });
    return;
  }

  const result = await callClaude({
    prompt: buildPrompt(done, skipped, queued, target),
    jsonSchema: CURATION_JSON_SCHEMA,
    schema: CurationSchema,
    oauthToken: ctx.config.CLAUDE_CODE_OAUTH_TOKEN,
    allowedTools: ['WebSearch', 'WebFetch'],
    maxTurns: 40,
    maxBudgetUsd: 2.5,
    timeoutMs: 600_000,
    label: 'curate-job',
    logger: ctx.logger,
  });

  if (!result.ok) {
    ctx.logger.warn('curate job: claude curation failed, skipping this run', { reason: result.reason, detail: result.detail });
    return;
  }

  const accepted: Candidate[] = [];
  for (const candidate of result.data.items) {
    const titleKey = candidate.title.trim().toLowerCase();
    const urlKey = candidate.resourceUrl.trim().toLowerCase();

    if (existingTitles.has(titleKey)) {
      ctx.logger.info('curate job: skipping candidate, title already in backlog', { title: candidate.title });
      continue;
    }
    if (existingUrls.has(urlKey)) {
      ctx.logger.info('curate job: skipping candidate, URL already in backlog', { url: candidate.resourceUrl });
      continue;
    }
    if (!(await urlIsReachable(candidate.resourceUrl, ctx.logger))) {
      ctx.logger.info('curate job: skipping candidate, URL not reachable', { url: candidate.resourceUrl });
      continue;
    }

    existingTitles.add(titleKey);
    existingUrls.add(urlKey);
    accepted.push(candidate);
  }

  if (accepted.length === 0) {
    ctx.logger.info('curate job: no new topics accepted this run', { proposed: result.data.items.length });
    return;
  }

  for (const [index, candidate] of accepted.entries()) {
    await notion.createPage(
      { data_source_id: ctx.config.NOTION_DS_READING_BACKLOG },
      {
        Name: titleProp(candidate.title),
        Tracks: multiSelectProp(candidate.tracks),
        Subtopic: richTextProp(candidate.subtopic),
        Difficulty: selectProp(candidate.difficulty),
        Status: selectProp('Backlog'),
        Priority: numberProp(maxQueuedPriority + index + 1),
        EstimatedMinutes: numberProp(candidate.estimatedMinutes),
        ResourceURL: urlProp(candidate.resourceUrl),
        SourceType: selectProp(candidate.sourceType),
        AddedBy: selectProp('claude-curation'),
        DateAdded: dateProp(today),
        CarriedCount: numberProp(0),
      },
    );
  }

  const lines = accepted.map(
    (c) => `• **${c.title}** (${c.tracks.join('/')} · ${c.difficulty}) — <${c.resourceUrl}>\n   _${c.rationale}_`,
  );
  await ctx.bot.sendPlain(
    ctx.config.CHANNEL_TECH,
    `🧭 Added ${accepted.length} new reading topic${accepted.length === 1 ? '' : 's'} to the backlog:\n${lines.join('\n')}`,
  );

  ctx.logger.info('curate job: added new topics', { accepted: accepted.length, proposed: result.data.items.length, today });
}
