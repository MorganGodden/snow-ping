/**
 * Single in-process mutex so a manual `npm run job` invocation can never
 * interleave with a cron-triggered run of the same or another job.
 */
export class AsyncLock {
  #tail: Promise<void> = Promise.resolve();

  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(fn, fn);
    // Swallow rejection in the chain itself so one failed job doesn't wedge the lock;
    // the caller still observes the rejection via the returned `run` promise.
    this.#tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
