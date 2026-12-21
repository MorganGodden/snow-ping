import { describe, expect, it } from 'vitest';
import { decodeCustomId, encodeAddNutritionId, encodeButtonId, encodeSelectId, toDashedUuid } from './customId.js';

const DASHED_ID = '1a2b3c4d-5e6f-7081-92a3-b4c5d6e7f809';
const BARE_ID = '1a2b3c4d5e6f708192a3b4c5d6e7f809';

describe('customId round-trip', () => {
  it('encodes and decodes a button id, stripping dashes', () => {
    const encoded = encodeButtonId('done', 'todo', DASHED_ID);
    expect(encoded).toBe(`v1:done:todo:${BARE_ID}`);

    const decoded = decodeCustomId(encoded);
    expect(decoded).toEqual({ kind: 'button', action: 'done', track: 'todo', notionPageId: BARE_ID });
  });

  it('encodes and decodes a select id', () => {
    const encoded = encodeSelectId('todo', '2026-08-18');
    expect(encoded).toBe('v1:sel:todo:2026-08-18');

    const decoded = decodeCustomId(encoded);
    expect(decoded).toEqual({ kind: 'select', track: 'todo', date: '2026-08-18' });
  });

  it('encodes and decodes a nutrition select id', () => {
    const encoded = encodeSelectId('nutrition', '2026-08-18');
    expect(encoded).toBe('v1:sel:nutrition:2026-08-18');

    const decoded = decodeCustomId(encoded);
    expect(decoded).toEqual({ kind: 'select', track: 'nutrition', date: '2026-08-18' });
  });

  it('encodes and decodes an add-nutrition id, carrying the message\'s own date rather than "today"', () => {
    const encoded = encodeAddNutritionId('2026-08-18');
    expect(encoded).toBe('v1:add:nutrition:2026-08-18');

    const decoded = decodeCustomId(encoded);
    expect(decoded).toEqual({ kind: 'addNutrition', date: '2026-08-18' });
  });

  it('rejects malformed dates at add-nutrition encode time', () => {
    expect(() => encodeAddNutritionId('not-a-date')).toThrow();
  });

  it('round-trips every button action/track combination', () => {
    const actions = ['done', 'defer', 'skip'] as const;
    const tracks = ['todo', 'tech', 'comic'] as const;
    for (const action of actions) {
      for (const track of tracks) {
        const encoded = encodeButtonId(action, track, BARE_ID);
        expect(decodeCustomId(encoded)).toEqual({ kind: 'button', action, track, notionPageId: BARE_ID });
      }
    }
  });

  it('stays well under Discord\'s 100 character customId limit', () => {
    const encoded = encodeButtonId('done', 'comic', BARE_ID);
    expect(encoded.length).toBeLessThan(100);
  });

  it('recovers a dashed uuid from a bare id', () => {
    expect(toDashedUuid(BARE_ID)).toBe(DASHED_ID);
  });

  it('rejects malformed notion ids at encode time', () => {
    expect(() => encodeButtonId('done', 'todo', 'not-an-id')).toThrow();
  });

  it('rejects malformed dates at encode time', () => {
    expect(() => encodeSelectId('todo', 'not-a-date')).toThrow();
  });

  describe('decode never throws, returns null for garbage', () => {
    const cases = [
      '',
      'v1',
      'v1:done',
      'v1:done:todo',
      'v2:done:todo:' + BARE_ID,
      'v1:bogus:todo:' + BARE_ID,
      'v1:done:bogus:' + BARE_ID,
      'v1:done:todo:not-hex',
      'v1:add:todo:2026-08-18',
      'v1:add:nutrition:not-a-date',
      'v1:done:todo:' + BARE_ID + 'extra',
      'v1:sel:tech:2026-08-18',
      'v1:sel:todo:2026-8-18',
      'plain garbage string',
      'v1:done:todo:' + BARE_ID + ':extra',
    ];

    for (const raw of cases) {
      it(`returns null for ${JSON.stringify(raw)}`, () => {
        expect(decodeCustomId(raw)).toBeNull();
      });
    }
  });
});
