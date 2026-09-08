export type JobName = 'todo' | 'tech' | 'comics' | 'curate' | 'nutrition';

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

export type DecodedCustomId = DecodedButtonId | DecodedSelectId;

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

export type ReadingTrack = 'UI/UX' | 'Vue' | 'Nuxt' | 'TypeScript' | 'Architecture' | 'Testing' | 'Methodology' | 'Tooling';
export type ReadingDifficulty = 'Intro' | 'Core' | 'Advanced';
export type ReadingStatus = 'Backlog' | 'Active' | 'Done' | 'Skipped';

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
  sourceType: 'docs' | 'blog' | 'paper' | 'video' | 'spec' | 'release-notes';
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
