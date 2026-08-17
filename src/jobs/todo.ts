import type { Env } from '../config.js';
import type { Logger } from '../logger.js';
import type { DiscordBot } from '../clients/discord.js';

export interface JobContext {
  config: Env;
  logger: Logger;
  bot: DiscordBot;
}

/** Phase 1 fills this in: Notion Tasks query, carry-over, embed + select menu post. */
export async function runTodoJob(ctx: JobContext): Promise<void> {
  ctx.logger.warn('todo job not yet implemented (Phase 1)');
}
