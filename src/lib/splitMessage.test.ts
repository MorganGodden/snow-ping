import { describe, expect, it } from 'vitest';
import { splitMessage } from './splitMessage.js';

describe('splitMessage', () => {
  it('keeps short content in one message', () => {
    expect(splitMessage(['one', 'two'], 20)).toEqual(['one\ntwo']);
  });
  it('fills a message exactly to the limit', () => {
    expect(splitMessage(['12345', '6789'], 10)).toEqual(['12345\n6789']);
    expect(splitMessage(['12345', '67890'], 10)).toEqual(['12345', '67890']);
  });
  it('never splits a line that fits in a message of its own', () => {
    const lines = Array.from({ length: 8 }, (_, i) => `${i}`.repeat(400));
    const messages = splitMessage(lines);
    expect(messages.every((m) => m.length <= 2000)).toBe(true);
    expect(messages.join('\n')).toBe(lines.join('\n'));
    expect(messages).toHaveLength(2);
  });
  it('breaks a single line that is over the limit', () => {
    expect(splitMessage(['x'.repeat(25)], 10)).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
  });
  it('sends nothing for no content', () => {
    expect(splitMessage([])).toEqual([]);
  });
});
