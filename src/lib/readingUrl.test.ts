import { describe, expect, it } from 'vitest';
import { canonicalUrl, readableUrl } from './readingUrl.js';

describe('canonicalUrl', () => {
  it('treats every form of an arXiv paper as one resource', () => {
    const key = 'arxiv.org/abs/2510.12345';
    expect(canonicalUrl('https://arxiv.org/abs/2510.12345')).toBe(key);
    expect(canonicalUrl('https://arxiv.org/abs/2510.12345v3')).toBe(key);
    expect(canonicalUrl('https://arxiv.org/pdf/2510.12345.pdf')).toBe(key);
    expect(canonicalUrl('https://www.arxiv.org/pdf/2510.12345v2')).toBe(key);
    expect(canonicalUrl('https://arxiv.org/html/2510.12345v1')).toBe(key);
  });
  it('ignores tracking params, fragments, trailing slashes, www and case', () => {
    const key = canonicalUrl('https://example.com/post');
    expect(canonicalUrl('https://www.example.com/post/')).toBe(key);
    expect(canonicalUrl('https://EXAMPLE.com/Post?utm_source=x&ref=hn')).toBe(key);
    expect(canonicalUrl('https://example.com/post#section')).toBe(key);
  });
  it('keeps params that identify the page', () => {
    expect(canonicalUrl('https://example.com/post?id=1')).not.toBe(canonicalUrl('https://example.com/post?id=2'));
  });
  it('copes with text that is not a URL', () => {
    expect(canonicalUrl('  Not A URL ')).toBe('not a url');
  });
});

describe('readableUrl', () => {
  it('reads the abstract page instead of an arXiv PDF', () => {
    expect(readableUrl('https://arxiv.org/pdf/2510.12345v2.pdf')).toBe('https://arxiv.org/abs/2510.12345');
  });
  it('reads the README instead of a repo page', () => {
    expect(readableUrl('https://github.com/DietrichGebert/ponytail')).toBe('https://raw.githubusercontent.com/DietrichGebert/ponytail/HEAD/README.md');
    expect(readableUrl('https://github.com/owner/repo.git')).toBe('https://raw.githubusercontent.com/owner/repo/HEAD/README.md');
  });
  it('leaves everything else alone', () => {
    for (const url of ['https://arxiv.org/abs/2510.12345', 'https://github.com/owner/repo/issues/1', 'https://example.com/a.html', 'not a url']) {
      expect(readableUrl(url)).toBe(url);
    }
  });
});
