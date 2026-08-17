import { describe, expect, it } from 'vitest';
import {
  dateProp,
  getDate,
  getMultiSelect,
  getNumber,
  getRelationIds,
  getRichText,
  getSelect,
  getStatus,
  getTitle,
  getUrl,
  numberProp,
  richTextProp,
  selectProp,
  statusProp,
  titleProp,
  urlProp,
} from './notionProps.js';

describe('notionProps readers (against Notion\'s read shape, which carries a server-computed plain_text)', () => {
  it('title', () => {
    expect(getTitle({ Name: { title: [{ plain_text: 'Buy milk' }] } }, 'Name')).toBe('Buy milk');
  });

  it('rich_text', () => {
    expect(getRichText({ Subtopic: { rich_text: [{ plain_text: 'composables' }] } }, 'Subtopic')).toBe('composables');
  });

  it('status', () => {
    expect(getStatus({ Status: statusProp('Done') }, 'Status')).toBe('Done');
  });

  it('select', () => {
    expect(getSelect({ Priority: selectProp('High') }, 'Priority')).toBe('High');
  });

  it('date', () => {
    expect(getDate({ Due: dateProp('2026-08-20') }, 'Due')).toBe('2026-08-20');
    expect(getDate({ Due: dateProp(null) }, 'Due')).toBeNull();
  });

  it('number', () => {
    expect(getNumber({ CarriedCount: numberProp(3) }, 'CarriedCount')).toBe(3);
  });

  it('url', () => {
    expect(getUrl({ ResourceURL: urlProp('https://vuejs.org') }, 'ResourceURL')).toBe('https://vuejs.org');
  });

  it('missing properties return empty/null rather than throwing', () => {
    expect(getTitle({}, 'Name')).toBe('');
    expect(getStatus({}, 'Status')).toBeNull();
    expect(getDate({}, 'Due')).toBeNull();
    expect(getNumber({}, 'CarriedCount')).toBeNull();
    expect(getMultiSelect({}, 'Track')).toEqual([]);
    expect(getRelationIds({}, 'Prerequisite')).toEqual([]);
  });
});

describe('notionProps writers (Notion\'s write shape — no plain_text, that\'s server-computed)', () => {
  it('title', () => {
    expect(titleProp('Buy milk')).toEqual({ title: [{ type: 'text', text: { content: 'Buy milk' } }] });
  });

  it('rich_text', () => {
    expect(richTextProp('composables')).toEqual({ rich_text: [{ type: 'text', text: { content: 'composables' } }] });
  });
});
