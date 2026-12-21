import { describe, expect, it } from 'vitest';
import { acceptCandidates, type Candidate } from './curate.js';

const TODAY = '2026-11-03';
const none = { titles: [], urls: [] };

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  title: 'A paper', tracks: ['AI'], subtopic: 'evals', difficulty: 'Core', sourceType: 'paper', publishedDate: '2026-10-20',
  estimatedMinutes: 20, resourceUrl: 'https://arxiv.org/abs/2510.12345', rationale: 'Because.', ...over,
});
const reasons = (result: ReturnType<typeof acceptCandidates>) => result.rejected.map((r) => r.reason);

describe('acceptCandidates', () => {
  it('accepts a fresh item', () => {
    expect(acceptCandidates([candidate()], none, TODAY).accepted).toHaveLength(1);
  });
  it('applies the 90-day limit exactly', () => {
    expect(acceptCandidates([candidate({ publishedDate: '2026-08-05' })], none, TODAY).accepted).toHaveLength(1);
    expect(reasons(acceptCandidates([candidate({ publishedDate: '2026-08-04' })], none, TODAY))).toEqual(['stale']);
  });
  it('allows one foundational item, in an allowed track only', () => {
    const old = (title: string, url: string) => candidate({ title, resourceUrl: url, tracks: ['UI/UX'], publishedDate: '2010-01-01' });
    const result = acceptCandidates([old('One', 'https://a.example/1'), old('Two', 'https://a.example/2')], none, TODAY);
    expect(result.accepted.map((c) => c.title)).toEqual(['One']);
    expect(reasons(result)).toEqual(['stale']);
    expect(reasons(acceptCandidates([candidate({ tracks: ['AI'], publishedDate: '2010-01-01' })], none, TODAY))).toEqual(['stale']);
  });
  it('does not spend the foundational slot on a fresh item', () => {
    const result = acceptCandidates(
      [candidate({ tracks: ['Product'] }), candidate({ title: 'Old', resourceUrl: 'https://a.example/old', tracks: ['Product'], publishedDate: '2010-01-01' })],
      none,
      TODAY,
    );
    expect(result.accepted).toHaveLength(2);
  });
  it('rejects dates in the future or that are not real', () => {
    expect(reasons(acceptCandidates([candidate({ publishedDate: '2026-11-04' })], none, TODAY))).toEqual(['future-date']);
    expect(reasons(acceptCandidates([candidate({ publishedDate: '2026-02-30' })], none, TODAY))).toEqual(['invalid-date']);
  });
  it('spots an existing paper through a different URL form', () => {
    const existing = { titles: [], urls: ['arxiv.org/abs/2510.12345'] };
    expect(reasons(acceptCandidates([candidate({ resourceUrl: 'https://arxiv.org/pdf/2510.12345v2.pdf' })], existing, TODAY))).toEqual(['duplicate-url']);
  });
  it('spots duplicates by title and within one run', () => {
    expect(reasons(acceptCandidates([candidate({ title: '  a PAPER ' })], { titles: ['a paper'], urls: [] }, TODAY))).toEqual(['duplicate-title']);
    expect(reasons(acceptCandidates([candidate(), candidate({ title: 'Same link' })], none, TODAY))).toEqual(['duplicate-url']);
  });
});
