/**
 * Narrow readers for Notion property values (the shapes returned by page
 * queries/gets, not the schema shapes used when creating/patching a
 * data source). Each tolerates a missing/empty property by returning a
 * sensible empty value rather than throwing — Notion omits unset
 * properties' inner value rather than always sending null.
 */

type PropertyBag = Record<string, unknown>;

function prop(properties: PropertyBag, name: string): Record<string, unknown> | undefined {
  return properties[name] as Record<string, unknown> | undefined;
}

export function getTitle(properties: PropertyBag, name: string): string {
  const items = prop(properties, name)?.title as { plain_text: string }[] | undefined;
  return items?.map((i) => i.plain_text).join('') ?? '';
}

/** The link on a title's first rich-text run, if any (see titleProp's optional `url` param). */
export function getTitleUrl(properties: PropertyBag, name: string): string | null {
  const items = prop(properties, name)?.title as { href: string | null }[] | undefined;
  return items?.[0]?.href ?? null;
}

export function getRichText(properties: PropertyBag, name: string): string {
  const items = prop(properties, name)?.rich_text as { plain_text: string }[] | undefined;
  return items?.map((i) => i.plain_text).join('') ?? '';
}

export function getStatus(properties: PropertyBag, name: string): string | null {
  const status = prop(properties, name)?.status as { name: string } | null | undefined;
  return status?.name ?? null;
}

export function getSelect(properties: PropertyBag, name: string): string | null {
  const select = prop(properties, name)?.select as { name: string } | null | undefined;
  return select?.name ?? null;
}

export function getMultiSelect(properties: PropertyBag, name: string): string[] {
  const items = prop(properties, name)?.multi_select as { name: string }[] | undefined;
  return items?.map((i) => i.name) ?? [];
}

export function getDate(properties: PropertyBag, name: string): string | null {
  const date = prop(properties, name)?.date as { start: string } | null | undefined;
  return date?.start ?? null;
}

export function getNumber(properties: PropertyBag, name: string): number | null {
  const value = prop(properties, name)?.number;
  return typeof value === 'number' ? value : null;
}

export function getUrl(properties: PropertyBag, name: string): string | null {
  const value = prop(properties, name)?.url;
  return typeof value === 'string' ? value : null;
}

export function getRelationIds(properties: PropertyBag, name: string): string[] {
  const items = prop(properties, name)?.relation as { id: string }[] | undefined;
  return items?.map((i) => i.id) ?? [];
}

export const titleProp = (content: string, url?: string) => ({
  title: [{ type: 'text' as const, text: { content, ...(url ? { link: { url } } : {}) } }],
});
export const richTextProp = (content: string) => ({ rich_text: [{ type: 'text' as const, text: { content } }] });
export const multiSelectProp = (names: string[]) => ({ multi_select: names.map((name) => ({ name })) });
export const statusProp = (name: string) => ({ status: { name } });
export const selectProp = (name: string) => ({ select: { name } });
export const dateProp = (isoDate: string | null) => ({ date: isoDate ? { start: isoDate } : null });
export const numberProp = (value: number) => ({ number: value });
export const urlProp = (value: string) => ({ url: value });
