import { spawn } from 'node:child_process';
import type { z } from 'zod';
import type { Logger } from '../logger.js';

export interface ClaudeCallOptions<T> {
  prompt: string;
  jsonSchema: object;
  schema: z.ZodType<T>;
  oauthToken: string;
  maxTurns?: number;
  maxBudgetUsd?: number;
  timeoutMs?: number;
  /** Tool names to pre-approve (e.g. ['WebSearch', 'WebFetch']) — skips the interactive permission prompt for exactly these tools. Omit for tool-free calls (the default; no tools are pre-approved). */
  allowedTools?: string[];
  logger: Logger;
  label: string;
}

export type ClaudeCallResult<T> =
  | { ok: true; data: T; costUsd: number; sessionId: string }
  | { ok: false; reason: 'timeout' | 'process-error' | 'is-error' | 'malformed-envelope' | 'validation-failed'; costUsd: number; detail: string };

interface ClaudeEnvelope {
  is_error: boolean;
  result?: string;
  structured_output?: unknown;
  session_id: string;
  total_cost_usd: number;
}

export interface ClaudeCallReport {
  label: string;
  durationMs: number;
  ok: boolean;
  reason?: string;
  costUsd: number;
}

let callListener: ((report: ClaudeCallReport) => void) | undefined;

/** Hears about every finished call (the dashboard's Claude history). One listener; a later call replaces it. */
export function onClaudeCall(listener: (report: ClaudeCallReport) => void): void {
  callListener = listener;
}

/**
 * Every call has a caller-visible deterministic fallback path (§6): a stuck,
 * failing, or invalid Claude Code invocation must never throw past this
 * function — callers branch on `ok` and post raw data instead.
 */
export async function callClaude<T>(opts: ClaudeCallOptions<T>): Promise<ClaudeCallResult<T>> {
  const started = Date.now();
  const result = await callClaudeWithRetry(opts);
  try {
    callListener?.({
      label: opts.label,
      durationMs: Date.now() - started,
      ok: result.ok,
      ...(result.ok ? {} : { reason: result.reason }),
      costUsd: result.costUsd,
    });
  } catch {
    // Monitoring must never break a job.
  }
  return result;
}

async function callClaudeWithRetry<T>(opts: ClaudeCallOptions<T>): Promise<ClaudeCallResult<T>> {
  const attempt = await runOnce(opts);
  if (attempt.ok) {
    const parsed = opts.schema.safeParse(attempt.envelope.structured_output ?? tryParseJson(attempt.envelope.result));
    if (parsed.success) {
      return { ok: true, data: parsed.data, costUsd: attempt.envelope.total_cost_usd, sessionId: attempt.envelope.session_id };
    }
    opts.logger.warn(`${opts.label}: structured output failed validation, retrying once`, { issues: parsed.error.issues });
  } else {
    return attempt;
  }

  const retry = await runOnce(opts);
  if (!retry.ok) return retry;

  const parsedRetry = retry.envelope.structured_output ?? tryParseJson(retry.envelope.result);
  const result = opts.schema.safeParse(parsedRetry);
  if (result.success) {
    return { ok: true, data: result.data, costUsd: retry.envelope.total_cost_usd, sessionId: retry.envelope.session_id };
  }
  return {
    ok: false,
    reason: 'validation-failed',
    costUsd: retry.envelope.total_cost_usd,
    detail: JSON.stringify(result.error.issues),
  };
}

function tryParseJson(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type RawAttempt = { ok: true; envelope: ClaudeEnvelope } | (ClaudeCallResult<never> & { ok: false });

async function runOnce<T>(opts: ClaudeCallOptions<T>): Promise<RawAttempt> {
  // Deliberately NOT --bare: verified on the installed CLI (2.1.234) that --bare
  // forces ANTHROPIC_API_KEY/apiKeyHelper auth and never reads OAuth or the
  // keychain, which breaks subscription billing entirely (confirmed live: a
  // --bare call fails with "Not logged in" even though the identical call
  // without --bare succeeds on OAuth). The brief's design requires subscription
  // billing via CLAUDE_CODE_OAUTH_TOKEN, so reproducibility-via-isolation comes
  // instead from running in a minimal container image with no CLAUDE.md, hooks,
  // or plugins to auto-discover — see Dockerfile.
  const args = [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(opts.jsonSchema),
    '--max-turns',
    String(opts.maxTurns ?? 8),
    '--max-budget-usd',
    String(opts.maxBudgetUsd ?? 0.4),
  ];

  if (opts.allowedTools && opts.allowedTools.length > 0) {
    args.push('--allowedTools', ...opts.allowedTools);
  }

  const childEnv: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: opts.oauthToken };
  delete childEnv.ANTHROPIC_API_KEY;

  const timeoutMs = opts.timeoutMs ?? 300_000;

  return new Promise<RawAttempt>((resolve) => {
    const child = spawn('claude', args, { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      opts.logger.error(`${opts.label}: claude invocation timed out`, { timeoutMs });
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5_000);
      resolve({ ok: false, reason: 'timeout', costUsd: 0, detail: `exceeded ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.logger.error(`${opts.label}: failed to spawn claude`, { err });
      resolve({ ok: false, reason: 'process-error', costUsd: 0, detail: String(err) });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      let envelope: ClaudeEnvelope;
      try {
        envelope = JSON.parse(stdout) as ClaudeEnvelope;
      } catch {
        opts.logger.error(`${opts.label}: claude produced unparseable output`, { code, stderr: stderr.slice(0, 2000) });
        resolve({ ok: false, reason: 'malformed-envelope', costUsd: 0, detail: stderr.slice(0, 2000) || 'no output' });
        return;
      }

      opts.logger.info(`${opts.label}: claude invocation complete`, {
        code,
        isError: envelope.is_error,
        costUsd: envelope.total_cost_usd,
        sessionId: envelope.session_id,
      });

      if (code !== 0 || envelope.is_error) {
        resolve({ ok: false, reason: 'is-error', costUsd: envelope.total_cost_usd ?? 0, detail: envelope.result ?? stderr.slice(0, 2000) });
        return;
      }

      resolve({ ok: true, envelope });
    });

    child.stdin.write(opts.prompt);
    child.stdin.end();
  });
}
