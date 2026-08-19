import { describe, expect, it } from 'vitest';
import { htmlToText } from './htmlToText.js';

describe('htmlToText', () => {
  it('strips tags and collapses whitespace', () => {
    const html = '<html><body><h1>Title</h1>\n  <p>Some   text.</p></body></html>';
    expect(htmlToText(html)).toBe('Title\nSome text.');
  });

  it('drops script and style contents entirely', () => {
    const html = '<style>.a{color:red}</style><script>alert(1)</script><p>Real content</p>';
    expect(htmlToText(html)).toBe('Real content');
  });

  it('decodes common HTML entities', () => {
    expect(htmlToText('<p>Fish &amp; chips &mdash; &quot;great&quot;</p>')).toBe('Fish & chips — "great"');
  });

  it('decodes numeric entities', () => {
    expect(htmlToText('<p>&#65;&#x42;</p>')).toBe('AB');
  });

  it('truncates to maxChars with an ellipsis', () => {
    const html = `<p>${'a'.repeat(100)}</p>`;
    const result = htmlToText(html, 10);
    expect(result).toBe(`${'a'.repeat(10)}…`);
  });

  it('leaves short content under the budget untouched', () => {
    const html = '<p>short</p>';
    expect(htmlToText(html, 10)).toBe('short');
  });
});
