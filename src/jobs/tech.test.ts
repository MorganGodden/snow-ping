import { describe, expect, it, vi } from 'vitest';
import type { ReadingItem } from '../domain/types.js';
import { readyReading } from './tech.js';

const logger = { warn: vi.fn() } as unknown as Parameters<typeof readyReading>[1];

const item = (pageId: string, over: Partial<ReadingItem> = {}): ReadingItem => ({
  pageId, title: pageId, tracks: ['AI'], subtopic: '', difficulty: 'Core', prerequisitePageIds: [], status: 'Backlog', priority: 1,
  estimatedMinutes: 10, resourceUrl: '', extraResources: [], sourceType: 'blog', addedBy: 'claude-curation', summary: null,
  publishedDate: '2026-10-01', dateAdded: '2026-10-01', dateCompleted: null, carriedCount: 0, ...over,
});
const order = (items: ReadingItem[]) => readyReading(items, logger).map((i) => i.pageId);

describe('readyReading', () => {
  it('keeps the posted item first', () => {
    expect(order([item('new', { publishedDate: '2026-11-01' }), item('posted', { status: 'Active', publishedDate: '2026-01-01' })])).toEqual(['posted', 'new']);
  });
  it('puts the newest first, whatever the priority', () => {
    expect(order([item('old', { publishedDate: '2026-09-01', priority: 1 }), item('new', { publishedDate: '2026-10-30', priority: 9 })])).toEqual(['new', 'old']);
  });
  it('puts undated items last', () => {
    expect(order([item('undated', { publishedDate: null, priority: 1 }), item('dated', { priority: 9 })])).toEqual(['dated', 'undated']);
  });
  it('falls back to priority for equal dates', () => {
    expect(order([item('b', { priority: 2 }), item('a', { priority: 1 })])).toEqual(['a', 'b']);
  });
  it('rotates away from tracks just read, even past a newer item', () => {
    const done = item('done', { status: 'Done', tracks: ['AI'], dateCompleted: '2026-11-02' });
    expect(order([done, item('ai', { tracks: ['AI'], publishedDate: '2026-11-01' }), item('ux', { tracks: ['UI/UX'], publishedDate: '2026-09-01' })])).toEqual(['ux', 'ai']);
  });
  it('only counts the last 3 reads against a track', () => {
    const done = ['2026-11-04', '2026-11-03', '2026-11-02'].map((d, i) => item(`d${i}`, { status: 'Done', tracks: ['Product'], dateCompleted: d }));
    const older = item('older', { status: 'Done', tracks: ['AI'], dateCompleted: '2026-10-01' });
    expect(order([...done, older, item('ai', { publishedDate: '2026-11-01' }), item('product', { tracks: ['Product'], publishedDate: '2026-09-01' })])).toEqual(['ai', 'product']);
  });
  it('puts a deferred item behind anything not yet posted', () => {
    expect(order([item('deferred', { carriedCount: 1, publishedDate: '2026-11-01' }), item('other', { publishedDate: '2026-09-01' })])).toEqual(['other', 'deferred']);
  });
  it('leaves out finished items and unmet prerequisites', () => {
    const items = [
      item('retired', { status: 'Retired' }),
      item('skipped', { status: 'Skipped' }),
      item('blocked', { prerequisitePageIds: ['open'] }),
      item('open'),
    ];
    expect(order(items)).toEqual(['open']);
  });
});
