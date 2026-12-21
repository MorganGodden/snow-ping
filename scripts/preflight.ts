#!/usr/bin/env tsx
/**
 * Pre-flight verification (brief §5). Deliberately does NOT go through
 * src/config.ts's strict zod parse — this script's job is to report on a
 * partially- or un-configured system, not to refuse to run on one.
 *
 * Run with: npm run preflight
 */
import { createRootLogger } from '../src/logger.js';

const logger = createRootLogger((process.env.LOG_LEVEL as 'debug' | 'info' | 'warn' | 'error') ?? 'info');

type CheckResult = { name: string; status: 'pass' | 'fail' | 'skip'; detail: string };
const results: CheckResult[] = [];

function record(name: string, status: CheckResult['status'], detail: string): void {
  results.push({ name, status, detail });
  const icon = status === 'pass' ? '✅' : status === 'fail' ? '❌' : '⏭️ ';
  console.log(`${icon} ${name}: ${detail}`);
}

async function checkKomgaOpenApi(): Promise<void> {
  const base = process.env.KOMGA_INTERNAL_URL;
  if (!base) return record('5.1 Komga OpenAPI spec', 'skip', 'KOMGA_INTERNAL_URL not set');

  const candidates = [`${base.replace(/\/$/, '')}/v3/api-docs`, `${base.replace(/\/$/, '')}/swagger-ui.html`];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const text = await res.text();
        record('5.1 Komga OpenAPI spec', 'pass', `${url} -> ${res.status}, ${text.length} bytes. Inspect manually for exact paths/shapes.`);
        return;
      }
      record('5.1 Komga OpenAPI spec', 'fail', `${url} -> ${res.status}`);
    } catch (err) {
      record('5.1 Komga OpenAPI spec', 'fail', `${url} -> ${String(err)}`);
    }
  }
}

async function checkKomgaAuth(): Promise<{ header: Record<string, string> } | null> {
  const base = process.env.KOMGA_INTERNAL_URL;
  if (!base) return null;

  const apiKey = process.env.KOMGA_API_KEY;
  const user = process.env.KOMGA_USER;
  const pass = process.env.KOMGA_PASSWORD;

  if (apiKey) {
    try {
      const res = await fetch(`${base.replace(/\/$/, '')}/api/v1/series?page=0&size=1`, {
        headers: { 'X-API-Key': apiKey },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        record('5.2 Komga auth', 'pass', 'X-API-Key header accepted');
        return { header: { 'X-API-Key': apiKey } };
      }
      record('5.2 Komga auth', 'fail', `X-API-Key rejected: HTTP ${res.status}`);
    } catch (err) {
      record('5.2 Komga auth', 'fail', `X-API-Key request failed: ${String(err)}`);
    }
  } else if (user && pass) {
    const basic = Buffer.from(`${user}:${pass}`).toString('base64');
    try {
      const res = await fetch(`${base.replace(/\/$/, '')}/api/v1/series?page=0&size=1`, {
        headers: { Authorization: `Basic ${basic}` },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        record('5.2 Komga auth', 'pass', 'Basic auth accepted (no API key configured)');
        return { header: { Authorization: `Basic ${basic}` } };
      }
      record('5.2 Komga auth', 'fail', `Basic auth rejected: HTTP ${res.status}`);
    } catch (err) {
      record('5.2 Komga auth', 'fail', `Basic auth request failed: ${String(err)}`);
    }
  } else {
    record('5.2 Komga auth', 'skip', 'no KOMGA_API_KEY or KOMGA_USER/KOMGA_PASSWORD set');
  }
  return null;
}

async function checkLibraryGranularity(auth: { header: Record<string, string> } | null): Promise<void> {
  const base = process.env.KOMGA_INTERNAL_URL;
  if (!base || !auth) return record('5.3 Library granularity', 'skip', 'no working Komga auth');

  try {
    const seriesRes = await fetch(`${base.replace(/\/$/, '')}/api/v1/series?page=0&size=5`, {
      headers: auth.header,
      signal: AbortSignal.timeout(8000),
    });
    if (!seriesRes.ok) return record('5.3 Library granularity', 'fail', `list series -> HTTP ${seriesRes.status}`);
    const seriesPage = (await seriesRes.json()) as { content: { id: string; name: string }[] };

    if (seriesPage.content.length === 0) {
      return record('5.3 Library granularity', 'fail', 'no series found in library');
    }

    const samples: string[] = [];
    let sampledBooks = 0;
    let likelyIssueCount = 0;
    let likelyTradeCount = 0;

    for (const series of seriesPage.content) {
      const booksRes = await fetch(`${base.replace(/\/$/, '')}/api/v1/series/${series.id}/books?page=0&size=5`, {
        headers: auth.header,
        signal: AbortSignal.timeout(8000),
      });
      if (!booksRes.ok) continue;
      const booksPage = (await booksRes.json()) as {
        content: { id: string; name: string; metadata: { number: string; numberSort: number; title: string }; media: { pagesCount: number } }[];
      };
      for (const book of booksPage.content) {
        sampledBooks += 1;
        const pages = book.media?.pagesCount ?? 0;
        if (pages > 0 && pages <= 60) likelyIssueCount += 1;
        if (pages > 90) likelyTradeCount += 1;
        samples.push(
          `${series.name} / id=${book.id} name=${book.name} number=${book.metadata?.number} numberSort=${book.metadata?.numberSort} pagesCount=${pages} title=${book.metadata?.title}`,
        );
      }
    }

    console.log('\n--- sampled books ---');
    for (const line of samples) console.log(`  ${line}`);
    console.log('---------------------\n');

    if (sampledBooks === 0) {
      record('5.3 Library granularity', 'fail', 'sampled series had no books');
    } else if (likelyTradeCount > likelyIssueCount) {
      record(
        '5.3 Library granularity',
        'fail',
        `STOP: ${likelyTradeCount}/${sampledBooks} sampled books look like collected trades (>90 pages), only ${likelyIssueCount} look issue-sized. The whole design assumes one book = one issue. Report this back before proceeding.`,
      );
    } else {
      record('5.3 Library granularity', 'pass', `${likelyIssueCount}/${sampledBooks} sampled books are issue-sized (<=60 pages)`);
    }
  } catch (err) {
    record('5.3 Library granularity', 'fail', String(err));
  }
}

async function checkMetadataQuality(auth: { header: Record<string, string> } | null): Promise<void> {
  const base = process.env.KOMGA_INTERNAL_URL;
  if (!base || !auth) return record('5.4 Metadata quality', 'skip', 'no working Komga auth');
  record('5.4 Metadata quality', 'skip', 'inspect the "sampled books" output above manually for populated number/summary/title fields — not auto-scored');
}

async function checkExternalReachability(): Promise<void> {
  const publicUrl = process.env.KOMGA_PUBLIC_URL;
  if (!publicUrl) return record('5.5 External reachability', 'skip', 'KOMGA_PUBLIC_URL not set');
  try {
    const res = await fetch(publicUrl, { signal: AbortSignal.timeout(8000) });
    record(
      '5.5 External reachability',
      res.ok ? 'pass' : 'fail',
      `${publicUrl} -> HTTP ${res.status}. Confirm manually from a phone off the LAN, and confirm the reader's deep-link URL format (currently guessed in src/clients/komga.ts as /book/{id} — UNVERIFIED).`,
    );
  } catch (err) {
    record('5.5 External reachability', 'fail', `${publicUrl} -> ${String(err)}`);
  }
}

async function checkClaudeCli(): Promise<void> {
  const { execFileSync } = await import('node:child_process');
  try {
    const help = execFileSync('claude', ['--help'], { encoding: 'utf8', timeout: 10_000 });
    // --max-turns is deliberately excluded here: verified 2026-08-17 against CLI 2.1.234
    // that it's accepted (unlike a genuinely unknown flag, which Commander rejects) but
    // simply undocumented in --help — so absence from --help is not a failure for it.
    const flags = ['--print', '--output-format', '--json-schema', '--allowedTools', '--max-budget-usd', '--bare'];
    const missing = flags.filter((f) => !help.includes(f));
    if (missing.length > 0) {
      record('5.6 Claude CLI flags', 'fail', `missing from --help: ${missing.join(', ')}`);
    } else {
      record('5.6 Claude CLI flags', 'pass', 'all required flags present in --help (--max-turns is accepted but undocumented — verified separately, not via --help)');
    }
  } catch (err) {
    record('5.6 Claude CLI flags', 'fail', String(err));
    return;
  }

  try {
    const out = execFileSync('claude', ['-p', 'reply with the word ok', '--output-format', 'json'], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    const envelope = JSON.parse(out) as Record<string, unknown>;
    const fields = ['result', 'structured_output', 'is_error', 'session_id', 'total_cost_usd'];
    const present = fields.filter((f) => f in envelope);
    const missing = fields.filter((f) => !(f in envelope));
    record(
      '5.6 Claude CLI smoke test',
      envelope.is_error ? 'fail' : 'pass',
      `present: [${present.join(', ')}]${missing.length ? `; absent: [${missing.join(', ')}] (structured_output only appears when --json-schema is used)` : ''}`,
    );
  } catch (err) {
    record('5.6 Claude CLI smoke test', 'fail', String(err));
  }

  // Confirmed live on 2026-08-17 (CLI 2.1.234): --bare's own --help text states
  // "OAuth and keychain are never read" in bare mode, and a --bare call fails
  // with "Not logged in" under subscription auth even though the identical call
  // without --bare succeeds. This directly conflicts with the brief's design of
  // combining --bare with CLAUDE_CODE_OAUTH_TOKEN for unattended subscription
  // billing — src/clients/claude.ts deliberately omits --bare because of this.
  try {
    let out: string;
    try {
      out = execFileSync('claude', ['-p', 'reply with the word ok', '--output-format', 'json', '--bare'], {
        encoding: 'utf8',
        timeout: 30_000,
      });
    } catch (err) {
      // A non-zero exit (e.g. is_error: true) makes execFileSync throw, but the
      // JSON envelope is still on stdout — recover it rather than treating this as a hard failure.
      const stdout = (err as { stdout?: string }).stdout;
      if (!stdout) throw err;
      out = stdout;
    }
    const envelope = JSON.parse(out) as { is_error: boolean; result?: string };
    if (envelope.is_error && !process.env.ANTHROPIC_API_KEY) {
      record(
        '5.6 Claude CLI --bare/OAuth conflict',
        'fail',
        `as expected: --bare fails under subscription auth ("${envelope.result}"). This is a known, permanent conflict with the brief's design — src/clients/claude.ts omits --bare deliberately. Not a regression to fix.`,
      );
    } else if (!envelope.is_error) {
      record(
        '5.6 Claude CLI --bare/OAuth conflict',
        'pass',
        'unexpected: --bare succeeded under subscription auth on this install — the conflict noted in src/clients/claude.ts may no longer apply. Re-check before re-adding --bare.',
      );
    } else {
      record('5.6 Claude CLI --bare/OAuth conflict', 'skip', `--bare failed but ANTHROPIC_API_KEY is set, so this isn't a clean test of the conflict: ${envelope.result}`);
    }
  } catch (err) {
    record('5.6 Claude CLI --bare/OAuth conflict', 'fail', String(err));
  }
}

async function checkClaudeAuth(): Promise<void> {
  if (process.env.ANTHROPIC_API_KEY) {
    record('5.7 Claude auth', 'fail', 'ANTHROPIC_API_KEY is SET — headless runs will bill the API plan, not the subscription. Unset it.');
  } else {
    record('5.7 Claude auth', 'pass', 'ANTHROPIC_API_KEY is unset');
  }
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    record('5.7 Claude auth', 'fail', 'CLAUDE_CODE_OAUTH_TOKEN not set — run `claude setup-token` and store the result');
  } else {
    record('5.7 Claude auth', 'pass', 'CLAUDE_CODE_OAUTH_TOKEN is set (value not printed)');
  }
}

async function checkNotion(): Promise<void> {
  const token = process.env.NOTION_TOKEN;
  const version = process.env.NOTION_VERSION ?? '2025-09-03';
  if (!token) return record('5.8 Notion access', 'skip', 'NOTION_TOKEN not set');

  try {
    const res = await fetch('https://api.notion.com/v1/users/me', {
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': version },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return record('5.8 Notion access', 'fail', `/users/me -> HTTP ${res.status}`);
    record('5.8 Notion access', 'pass', 'token authenticates against /v1/users/me');
  } catch (err) {
    return record('5.8 Notion access', 'fail', String(err));
  }

  const dataSources: [string, string | undefined][] = [
    ['Tasks', process.env.NOTION_DS_TASKS],
    ['Reading Backlog', process.env.NOTION_DS_READING_BACKLOG],
    ['Comics Queue', process.env.NOTION_DS_COMICS_QUEUE],
    ['Comics Series', process.env.NOTION_DS_COMICS_SERIES],
    ['Nutrition Log', process.env.NOTION_DS_NUTRITION_LOG],
  ];
  for (const [name, id] of dataSources) {
    if (!id) {
      record(`5.8 Notion data source: ${name}`, 'skip', 'id not set in env — run scripts/seed-notion.ts');
      continue;
    }
    try {
      const res = await fetch(`https://api.notion.com/v1/data_sources/${id}`, {
        headers: { Authorization: `Bearer ${token}`, 'Notion-Version': version },
        signal: AbortSignal.timeout(8000),
      });
      record(`5.8 Notion data source: ${name}`, res.ok ? 'pass' : 'fail', `${id} -> HTTP ${res.status}`);
    } catch (err) {
      record(`5.8 Notion data source: ${name}`, 'fail', String(err));
    }
  }
}

async function checkDiscord(): Promise<void> {
  const token = process.env.DISCORD_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const channels: [string, string | undefined][] = [
    ['todo', process.env.CHANNEL_TODO],
    ['tech', process.env.CHANNEL_TECH],
    ['comics', process.env.CHANNEL_COMICS],
    ['nutrition', process.env.CHANNEL_NUTRITION],
    ['alerts', process.env.CHANNEL_ALERTS],
  ];
  if (!token) return record('5.9 Discord', 'skip', 'DISCORD_TOKEN not set');

  const { Client, GatewayIntentBits } = await import('discord.js');
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  try {
    await Promise.race([
      client.login(token),
      new Promise((_, reject) => setTimeout(() => reject(new Error('login timeout')), 15_000)),
    ]);
    await new Promise<void>((resolve) => client.once('clientReady', () => resolve()));
    record('5.9 Discord login', 'pass', `logged in as ${client.user?.tag}`);

    if (guildId) {
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      record('5.9 Discord guild', guild ? 'pass' : 'fail', guild ? `bot present in guild ${guild.name}` : `bot not in guild ${guildId}`);
    } else {
      record('5.9 Discord guild', 'skip', 'DISCORD_GUILD_ID not set');
    }

    for (const [name, id] of channels) {
      if (!id) {
        record(`5.9 Discord channel: ${name}`, 'skip', 'not set in env');
        continue;
      }
      const channel = await client.channels.fetch(id).catch(() => null);
      const canPost = channel?.isTextBased() && 'send' in channel;
      record(`5.9 Discord channel: ${name}`, canPost ? 'pass' : 'fail', canPost ? `resolved ${id}` : `could not resolve/post to ${id}`);
    }
  } catch (err) {
    record('5.9 Discord login', 'fail', String(err));
  } finally {
    client.destroy();
  }
}

async function main(): Promise<void> {
  console.log('Running pre-flight checks (brief §5)...\n');

  await checkKomgaOpenApi();
  const komgaAuth = await checkKomgaAuth();
  await checkLibraryGranularity(komgaAuth);
  await checkMetadataQuality(komgaAuth);
  await checkExternalReachability();
  await checkClaudeCli();
  await checkClaudeAuth();
  await checkNotion();
  await checkDiscord();

  console.log('\n=== Summary ===');
  const failed = results.filter((r) => r.status === 'fail');
  const skipped = results.filter((r) => r.status === 'skip');
  console.log(`${results.length - failed.length - skipped.length}/${results.length} passed, ${failed.length} failed, ${skipped.length} skipped`);

  if (failed.length > 0) {
    console.log('\nFailed checks — resolve before writing/running job code against these systems:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exitCode = 1;
  }

  logger.info('preflight complete', { passed: results.length - failed.length - skipped.length, failed: failed.length, skipped: skipped.length });
}

void main();
