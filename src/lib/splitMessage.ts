/** Discord's limit on one message's content. */
export const DISCORD_MESSAGE_LIMIT = 2000;

/**
 * Packs whole lines into as few messages as fit, so an entry isn't cut in half. Only a single line
 * longer than the limit gets broken, as there's no other way to send it.
 */
export function splitMessage(lines: string[], limit = DISCORD_MESSAGE_LIMIT): string[] {
  const messages: string[] = [];
  let current = '';
  for (const line of lines) {
    for (let start = 0; start === 0 || start < line.length; start += limit) {
      const piece = line.slice(start, start + limit);
      const joined = current ? `${current}\n${piece}` : piece;
      if (joined.length <= limit) {
        current = joined;
      } else {
        messages.push(current);
        current = piece;
      }
    }
  }
  if (current) messages.push(current);
  return messages;
}
