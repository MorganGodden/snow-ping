import type { JobContext } from './todo.js';

/** Phase 2 fills this in: Reading Backlog selection, Claude summarisation with caching/fallback, embed post. */
export async function runTechJob(ctx: JobContext): Promise<void> {
  ctx.logger.warn('tech job not yet implemented (Phase 2)');
}
