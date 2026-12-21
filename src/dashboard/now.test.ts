import { describe, expect, it, vi } from 'vitest';
import type { ReadingItem } from '../domain/types.js';
import { actionRequestAllowed, pickReading, renderNow, runNowAction, type NowData } from './now.js';
import { skipComic, skipReading } from '../interactions/itemActions.js';
import type { ActionContext } from '../interactions/itemActions.js';

vi.mock('../interactions/itemActions.js', () => ({
  markComicDone: vi.fn(), skipComic: vi.fn(), markReadingDone: vi.fn(), deferReading: vi.fn(), skipReading: vi.fn(),
}));

const reading = (over: Partial<ReadingItem> = {}): ReadingItem => ({
  pageId: 'r1', title: 'An article', tracks: [], subtopic: 'Nuxt', difficulty: 'Intro', prerequisitePageIds: [],
  status: 'Active', priority: 1, estimatedMinutes: 20, resourceUrl: 'https://example.com/a', extraResources: [],
  sourceType: 'docs', addedBy: 'seed', summary: 'The summary.', publishedDate: null, dateAdded: '2026-11-01', dateCompleted: null, carriedCount: 0, ...over,
});
const data = (over: Partial<NowData> = {}): NowData => ({ comic: null, comicError: false, reading: null, readingError: false, cover: null, ...over });
const comic = { pageId: 'c1', heading: 'Silver Surfer: Black #1', active: true, bookId: 'B1', url: 'https://komga.example/book/B1', page: 3, pages: 24, found: true };

describe('pickReading', () => {
  it('prefers the Active item over a better-ranked Backlog one', () => {
    const backlog = reading({ pageId: 'b', status: 'Backlog' });
    const active = reading({ pageId: 'a', status: 'Active' });
    expect(pickReading([backlog, active])?.pageId).toBe('a');
  });
  it('falls back to the first ready item, then to nothing', () => {
    expect(pickReading([reading({ pageId: 'b', status: 'Backlog' })])?.pageId).toBe('b');
    expect(pickReading([])).toBeNull();
  });
});

describe('renderNow', () => {
  it('shows the comic with its cover and progress', () => {
    const html = renderNow(data({ comic, cover: Buffer.from('x') }));
    expect(html).toContain('src="/now/cover?b=B1"');
    expect(html).toContain('Page 3 of 24');
    expect(html).toContain('href="https://komga.example/book/B1"');
  });
  it('escapes text from Notion', () => {
    const html = renderNow(data({ reading: reading({ title: '<script>x</script>', summary: '"a" & b' }) }));
    expect(html).not.toContain('<script>');
    expect(html).toContain('&#60;script&#62;x');
    expect(html).toContain('&#34;a&#34; &#38; b');
  });
  it('only links http(s) URLs', () => {
    const html = renderNow(data({ reading: reading({ resourceUrl: 'javascript:alert(1)' }) }));
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('An article');
  });
  it('says so when the book is missing from Komga, without linking to it', () => {
    const html = renderNow(data({ comic: { ...comic, found: false, page: null, pages: null } }));
    expect(html).toContain('Not found in Komga');
    expect(html).not.toContain('komga.example');
    expect(html).toContain('cover blank');
  });
  it('keeps one section working when the other fails', () => {
    const html = renderNow(data({ comicError: true, reading: reading() }));
    expect(html).toContain('load the comics queue');
    expect(html).toContain('An article');
  });
  it('covers both empty states', () => {
    const html = renderNow(data());
    expect(html).toContain('The queue is empty');
    expect(html).toContain('Nothing ready to read');
  });
});

describe('buttons', () => {
  const ctx = { config: {}, logger: { info: vi.fn(), error: vi.fn() } } as unknown as ActionContext;

  it('matches Discord: Done/Skip on a comic, Done/Defer/Skip on reading, for posted items only', () => {
    const html = renderNow(data({ comic, reading: reading() }));
    expect(html).toContain('action="/now/comic/done"');
    expect(html).toContain('action="/now/comic/skip"');
    expect(html).toContain('action="/now/reading/done"');
    expect(html).toContain('action="/now/reading/defer"');
    expect(html).toContain('action="/now/reading/skip"');
    const upNext = renderNow(data({ comic: { ...comic, active: false }, reading: reading({ status: 'Backlog' }) }));
    expect(upNext).not.toContain('<form');
    expect(renderNow(data({ comic: { ...comic, found: false } }))).not.toContain('<form');
  });

  it('runs the action on the item being shown', async () => {
    vi.mocked(skipComic).mockClear().mockResolvedValue();
    await expect(runNowAction('/now/comic/skip', 'c1', data({ comic }), ctx)).resolves.toBe('comic-skipped');
    expect(skipComic).toHaveBeenCalledWith(ctx, 'c1');
  });

  it('skips the reading item being shown, and only that one', async () => {
    vi.mocked(skipReading).mockClear().mockResolvedValue();
    await expect(runNowAction('/now/reading/skip', 'r1', data({ reading: reading() }), ctx)).resolves.toBe('reading-skipped');
    expect(skipReading).toHaveBeenCalledWith(ctx, 'r1');
    vi.mocked(skipReading).mockClear();
    await expect(runNowAction('/now/reading/skip', 'other', data({ reading: reading() }), ctx)).resolves.toBe('reading-stale');
    await expect(runNowAction('/now/reading/skip', 'r1', data({ reading: reading({ status: 'Backlog' }) }), ctx)).resolves.toBe('reading-stale');
    expect(skipReading).not.toHaveBeenCalled();
  });

  it('refuses any page other than the one being shown', async () => {
    vi.mocked(skipComic).mockClear();
    await expect(runNowAction('/now/comic/skip', 'some-other-page', data({ comic }), ctx)).resolves.toBe('comic-stale');
    await expect(runNowAction('/now/comic/skip', null, data({ comic }), ctx)).resolves.toBe('comic-stale');
    await expect(runNowAction('/now/comic/skip', 'c1', data({ comic: { ...comic, active: false } }), ctx)).resolves.toBe('comic-stale');
    expect(skipComic).not.toHaveBeenCalled();
  });

  it('reports a failed write', async () => {
    vi.mocked(skipComic).mockClear().mockRejectedValue(new Error('notion down'));
    await expect(runNowAction('/now/comic/skip', 'c1', data({ comic }), ctx)).resolves.toBe('comic-failed');
  });

  const origins = { lan: ['http://dash.home.example:8081', 'http://dash.local:8081'], tailnet: 'https://dash.tailnet.example.ts.net' };

  it('only accepts posts from our own page on a known address', () => {
    expect(actionRequestAllowed('http://dash.home.example:8081', 'dash.home.example:8081', origins)).toBe(true);
    expect(actionRequestAllowed('http://dash.local:8081', 'dash.local:8081', origins)).toBe(true);
    expect(actionRequestAllowed('https://evil.example', 'dash.home.example:8081', origins)).toBe(false);
    expect(actionRequestAllowed('null', 'dash.home.example:8081', origins)).toBe(false);
    expect(actionRequestAllowed(undefined, 'dash.home.example:8081', origins)).toBe(false);
    // DNS rebinding: the browser's Host is the attacker's name.
    expect(actionRequestAllowed('http://evil.example:8081', 'evil.example:8081', origins)).toBe(false);
    expect(actionRequestAllowed('http://dash.home.example:8081', '192.0.2.10:8081', origins)).toBe(false);
  });

  it('accepts only its Tailscale origin on the Tailscale listener', () => {
    expect(actionRequestAllowed('https://dash.tailnet.example.ts.net', 'dash.tailnet.example.ts.net', origins, true)).toBe(true);
    expect(actionRequestAllowed('https://dash.tailnet.example.ts.net', '127.0.0.1:18081', origins, true)).toBe(true);
    expect(actionRequestAllowed('http://dash.home.example:8081', 'dash.home.example:8081', origins, true)).toBe(false);
    expect(actionRequestAllowed('https://evil.example', 'dash.tailnet.example.ts.net', origins, true)).toBe(false);
    expect(actionRequestAllowed(undefined, 'dash.tailnet.example.ts.net', origins, true)).toBe(false);
    // The LAN listener never accepts the Tailscale origin.
    expect(actionRequestAllowed('https://dash.tailnet.example.ts.net', 'dash.tailnet.example.ts.net', origins)).toBe(false);
  });

  it('accepts nothing when no origins are configured', () => {
    const none = { lan: [], tailnet: undefined };
    expect(actionRequestAllowed('http://dash.home.example:8081', 'dash.home.example:8081', none)).toBe(false);
    expect(actionRequestAllowed('https://dash.tailnet.example.ts.net', 'x', none, true)).toBe(false);
    expect(actionRequestAllowed(undefined, 'x', none, true)).toBe(false);
  });

  it('shows a notice in the section that was pressed', () => {
    const panels = (notice: string) => renderNow(data({ comic, reading: reading() }), notice).split('<section');
    expect(panels('comic-done')[1]).toContain('Comic done');
    expect(panels('comic-done')[2]).not.toContain('class="notice"');
    expect(panels('reading-deferred')[2]).toContain('Deferred');
    expect(panels('reading-deferred')[1]).not.toContain('class="notice"');
    expect(panels('reading-failed')[2]).toContain('Something went wrong');
  });

  it('keeps a notice when the section has nothing left to show', () => {
    expect(renderNow(data(), 'comic-done')).toContain('Comic done');
  });

  it('renders known notices only', () => {
    expect(renderNow(data(), '<script>')).not.toContain('class="notice"');
    expect(renderNow(data(), 'comic-nonsense')).not.toContain('class="notice"');
  });
});
