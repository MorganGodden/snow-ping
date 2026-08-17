import type { JobContext } from './todo.js';

/** Phase 3 fills this in: Komga reconciliation, queue advance, recommendation on empty queue. */
export async function runComicsJob(ctx: JobContext): Promise<void> {
  ctx.logger.warn('comics job not yet implemented (Phase 3)');
}
