import { describe, expect, it } from 'vitest';
import { ageInDays, isCurrentTrack, isReadingExpired } from './reading.js';

describe('ageInDays', () => {
  it('counts whole days, negative for the future', () => {
    expect(ageInDays('2026-11-03', '2026-11-03')).toBe(0);
    expect(ageInDays('2026-08-05', '2026-11-03')).toBe(90);
    expect(ageInDays('2026-11-04', '2026-11-03')).toBe(-1);
  });
  it('rejects anything that is not a real date', () => {
    expect(ageInDays('2026-13-01', '2026-11-03')).toBeNull();
    expect(ageInDays('2026-02-30', '2026-11-03')).toBeNull();
    expect(ageInDays('October 2026', '2026-11-03')).toBeNull();
  });
});

describe('isCurrentTrack', () => {
  it('accepts only tracks new items can use', () => {
    expect(isCurrentTrack('Plugins & Skills')).toBe(true);
    expect(isCurrentTrack('Vue')).toBe(false);
  });
});

describe('isReadingExpired', () => {
  // Replays the job and buttons: a run posts the item, then the reader ignores or defers it.
  function postsBeforeExpiry(onPost: 'ignore' | 'defer' | 'ignore-then-defer'): number {
    let status = 'Backlog';
    let carriedCount = 0;
    let posts = 0;
    while (!isReadingExpired({ status, carriedCount })) {
      if (status === 'Backlog') status = 'Active';
      else carriedCount += 1;
      posts += 1;
      const defer = onPost === 'defer' || (onPost === 'ignore-then-defer' && posts === 3);
      if (defer) {
        status = 'Backlog';
        carriedCount += 1;
      }
      if (posts > 10) throw new Error('never expired');
    }
    return posts;
  }

  it('gives an item 3 posts however it was left unread', () => {
    expect(postsBeforeExpiry('ignore')).toBe(3);
    expect(postsBeforeExpiry('defer')).toBe(3);
    expect(postsBeforeExpiry('ignore-then-defer')).toBe(3);
  });
  it('never expires finished items', () => {
    expect(isReadingExpired({ status: 'Done', carriedCount: 44 })).toBe(false);
    expect(isReadingExpired({ status: 'Skipped', carriedCount: 44 })).toBe(false);
  });
});
