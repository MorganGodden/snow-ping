import { sleep } from './time.js';
import type { Logger } from '../logger.js';

export class RetryExhaustedError extends Error {
  constructor(
    message: string,
    readonly cause: unknown,
  ) {
    super(message);
    this.name = 'RetryExhaustedError';
  }
}

export interface RetryOptions {
  maxAttempts: number;
  logger: Logger;
  label: string;
  /** Return a wait time in ms to retry, or null to stop retrying. */
  classify: (err: unknown, attempt: number) => number | null;
}

/**
 * Retries `fn` per `classify`'s verdict on each failure. `classify` decides both
 * whether an error is retryable and how long to wait (e.g. honouring Retry-After).
 */
export async function retryWithBackoff<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const waitMs = attempt < opts.maxAttempts ? opts.classify(err, attempt) : null;
      if (waitMs === null) break;
      opts.logger.warn(`${opts.label}: retrying after failure`, { attempt, waitMs, err });
      await sleep(waitMs);
    }
  }
  throw new RetryExhaustedError(`${opts.label}: exhausted ${opts.maxAttempts} attempts`, lastErr);
}

export function exponentialBackoffMs(attempt: number, baseMs = 500, maxMs = 15_000): number {
  const jitter = Math.random() * baseMs;
  return Math.min(maxMs, baseMs * 2 ** (attempt - 1) + jitter);
}
