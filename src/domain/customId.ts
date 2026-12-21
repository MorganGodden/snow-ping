import type { ButtonAction, ButtonTrack, DecodedCustomId, SelectTrack } from './types.js';

const PREFIX = 'v1';
const BUTTON_ACTIONS: readonly ButtonAction[] = ['done', 'defer', 'skip'];
const BUTTON_TRACKS: readonly ButtonTrack[] = ['todo', 'tech', 'comic'];
const SELECT_TRACKS: readonly SelectTrack[] = ['todo', 'nutrition'];

// Discord customId is capped at 100 chars; v1:done:comic:<32 hex> is 42 chars, well under.
const BARE_NOTION_ID = /^[0-9a-f]{32}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Fixed ids outside the v1 action/track/id scheme above: these don't target an existing Notion
// page (there isn't one yet), so router.ts matches them by exact string before decodeCustomId.
// Todo's add-task is dateless (it always appends in place to whatever message it's on); nutrition's
// add is NOT — see encodeAddNutritionId below and DecodedAddNutritionId's doc comment.
export const ADD_TASK_BUTTON_ID = 'todo:add-task';
export const ADD_TASK_MODAL_ID = 'todo:add-task-modal';

/** Strips dashes so a Notion page UUID fits compactly into a customId or select option value. */
export function stripDashes(notionPageId: string): string {
  return notionPageId.replace(/-/g, '');
}

export function encodeButtonId(action: ButtonAction, track: ButtonTrack, notionPageId: string): string {
  const bare = stripDashes(notionPageId);
  if (!BARE_NOTION_ID.test(bare)) {
    throw new Error(`encodeButtonId: not a valid Notion page id: ${notionPageId}`);
  }
  return `${PREFIX}:${action}:${track}:${bare}`;
}

export function encodeSelectId(track: SelectTrack, isoDate: string): string {
  if (!DATE.test(isoDate)) {
    throw new Error(`encodeSelectId: expected yyyy-mm-dd, got: ${isoDate}`);
  }
  return `${PREFIX}:sel:${track}:${isoDate}`;
}

/**
 * One id, reused as both the "+ Log food/drink" button's customId and the modal shown from it —
 * carrying the message's own date is what lets a click on an old message correctly act on that
 * message's day rather than "today" at click time (see DecodedAddNutritionId).
 */
export function encodeAddNutritionId(isoDate: string): string {
  if (!DATE.test(isoDate)) {
    throw new Error(`encodeAddNutritionId: expected yyyy-mm-dd, got: ${isoDate}`);
  }
  return `${PREFIX}:add:nutrition:${isoDate}`;
}

/** Never throws — returns null for anything unparseable so callers can reply "this message is stale". */
export function decodeCustomId(raw: string): DecodedCustomId | null {
  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;

  const [, action, track, id] = parts as [string, string, string, string];

  if (action === 'sel') {
    if (!SELECT_TRACKS.includes(track as SelectTrack) || !DATE.test(id)) return null;
    return { kind: 'select', track: track as SelectTrack, date: id };
  }

  if (action === 'add') {
    if (track !== 'nutrition' || !DATE.test(id)) return null;
    return { kind: 'addNutrition', date: id };
  }

  if (!BUTTON_ACTIONS.includes(action as ButtonAction)) return null;
  if (!BUTTON_TRACKS.includes(track as ButtonTrack)) return null;
  if (!BARE_NOTION_ID.test(id)) return null;

  return { kind: 'button', action: action as ButtonAction, track: track as ButtonTrack, notionPageId: id };
}

/** Notion accepts page ids with or without dashes; reintroduce them where a canonical UUID is wanted. */
export function toDashedUuid(bareId: string): string {
  if (!BARE_NOTION_ID.test(bareId)) {
    throw new Error(`toDashedUuid: not a bare 32-hex id: ${bareId}`);
  }
  return `${bareId.slice(0, 8)}-${bareId.slice(8, 12)}-${bareId.slice(12, 16)}-${bareId.slice(16, 20)}-${bareId.slice(20)}`;
}
