import type { ReadingSourceType, ReadingTrack } from './reading.js';

export type JobName = 'todo' | 'tech' | 'comics' | 'curate' | 'nutrition' | 'vulns';

export type ButtonAction = 'done' | 'defer' | 'skip';
export type ButtonTrack = 'todo' | 'tech' | 'comic';
export type SelectTrack = 'todo' | 'nutrition';

export interface DecodedButtonId {
  kind: 'button';
  action: ButtonAction;
  track: ButtonTrack;
  notionPageId: string;
}

export interface DecodedSelectId {
  kind: 'select';
  track: SelectTrack;
  date: string;
}

/**
 * Nutrition's add button/modal, unlike todo's dateless add-task, must know which day's message
 * they belong to — the add flow rebuilds the whole message from a per-day Notion query, so acting
 * on the wrong day (e.g. "today" at the moment of a late-night click on a previous day's message)
 * would silently overwrite that older message with the wrong day's content. See customId.ts.
 */
export interface DecodedAddNutritionId {
  kind: 'addNutrition';
  date: string;
}

export type DecodedCustomId = DecodedButtonId | DecodedSelectId | DecodedAddNutritionId;

export interface TaskItem {
  pageId: string;
  name: string;
  url: string | null;
  status: 'Not started' | 'In progress' | 'Done';
  due: string | null;
  priority: 'Low' | 'Medium' | 'High' | null;
  carriedCount: number;
  firstPinged: string | null;
}

export type ReadingDifficulty = 'Intro' | 'Core' | 'Advanced';
/** Retired means no longer in play without being a rejection, unlike Skipped: curate learns from Skipped. */
export type ReadingStatus = 'Backlog' | 'Active' | 'Done' | 'Skipped' | 'Retired';

export interface ReadingItem {
  pageId: string;
  title: string;
  tracks: ReadingTrack[];
  subtopic: string;
  difficulty: ReadingDifficulty;
  prerequisitePageIds: string[];
  status: ReadingStatus;
  priority: number;
  estimatedMinutes: number;
  resourceUrl: string;
  extraResources: string[];
  sourceType: ReadingSourceType;
  /** Null on items from before the field existed, and ranks below any dated item. */
  publishedDate: string | null;
  addedBy: 'seed' | 'claude-curation' | 'manual';
  summary: string | null;
  dateAdded: string;
  dateCompleted: string | null;
  carriedCount: number;
}

export type ComicQueueStatus = 'Backlog' | 'Active' | 'Done' | 'Skipped';

export interface ComicQueueItem {
  pageId: string;
  title: string;
  seriesName: string;
  komgaBookId: string;
  komgaSeriesId: string;
  issueNumber: number;
  queuePosition: number;
  status: ComicQueueStatus;
  sourceLink: string;
  dateCompleted: string | null;
  carriedCount: number;
}

export interface NutritionItem {
  pageId: string;
  description: string;
  calories: number;
  proteinG: number;
  loggedDate: string;
}

export type ComicSeriesStatus = 'Unread' | 'Reading' | 'Finished' | 'Abandoned';

export interface ComicSeriesItem {
  pageId: string;
  name: string;
  komgaSeriesId: string;
  status: ComicSeriesStatus;
  issueCount: number;
  tags: string[];
  rating: 'Loved' | 'Liked' | 'Meh' | null;
  startedAt: string | null;
  finishedAt: string | null;
  notes: string;
}
