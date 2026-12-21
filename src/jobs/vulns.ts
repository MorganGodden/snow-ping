import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { EmbedBuilder } from '../clients/discord.js';
import { exponentialBackoffMs, retryWithBackoff } from '../lib/retry.js';
import { sleep } from '../lib/time.js';
import type { JobContext } from './todo.js';

/**
 * The products watched, by their NVD CPE name (vendor:product), checked against NVD's
 * `virtualMatchString`, which only matches CVEs NVD has tied to that exact product. That is what
 * keeps out the flood of "SQL injection in some-app.php" CVEs that a keyword search for "PHP"
 * would bring in. JavaScript has no product of its own: Node.js and npm stand in for it.
 */
export const WATCHED_PRODUCTS: readonly { tech: string; cpe: string }[] = [
  { tech: 'PHP', cpe: 'cpe:2.3:a:php:php' },
  { tech: 'Node.js', cpe: 'cpe:2.3:a:nodejs:node.js' },
  { tech: 'npm', cpe: 'cpe:2.3:a:npmjs:npm' },
  { tech: 'TypeScript', cpe: 'cpe:2.3:a:microsoft:typescript' },
  { tech: 'Flutter', cpe: 'cpe:2.3:a:flutter:flutter' },
  { tech: 'Dart', cpe: 'cpe:2.3:a:dart:dart_software_development_kit' },
  { tech: 'PostgreSQL', cpe: 'cpe:2.3:a:postgresql:postgresql' },
  { tech: 'MySQL', cpe: 'cpe:2.3:a:oracle:mysql' },
  { tech: 'MySQL', cpe: 'cpe:2.3:a:oracle:mysql_server' },
  { tech: 'MySQL', cpe: 'cpe:2.3:a:mysql:mysql' },
];

/**
 * The fast path. NVD can take days to tie a new CVE to a product (phpAfterShell, CVE-2026-126714,
 * sat a day+ with none), so CVEs are also pulled by the organisation that issued them (NVD's
 * `sourceIdentifier`) and matched on their description wording, which these issuers keep
 * consistent. `match` narrows issuers that cover more than the one product; the patterns were
 * checked against 90 days of each issuer's CVEs.
 */
export const WATCHED_SOURCES: readonly { tech: string; source: string; match?: RegExp }[] = [
  // The PHP Group only issues CVEs for PHP itself.
  { tech: 'PHP', source: 'security@php.net' },
  // The PostgreSQL CNA also covers pgBouncer, pgAdmin, psqlODBC and PostgreSQL Anonymizer.
  { tech: 'PostgreSQL', source: 'f86ef6dc-4d3a-42ad-8f28-e6d5547a5007', match: /\bin PostgreSQL\b(?! Anonymizer)/ },
  // Node.js core files through HackerOne, which also issues CVEs for products that merely run on Node.js.
  { tech: 'Node.js', source: 'support@hackerone.com', match: /\bA flaw in (?:the )?Node\.js\b/ },
  { tech: 'MySQL', source: 'secalert_us@oracle.com', match: /\bproduct of Oracle MySQL\b/ },
];

const NVD_URL = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
/**
 * Each run looks back over a week of NVD *modifications*, not publications: NVD often attaches the
 * product (CPE) to a CVE days after publishing it, and that is the moment it becomes findable here.
 * The overlap between runs is harmless because alerted IDs are remembered.
 */
const LOOKBACK_DAYS = 7;
/** A CVE published longer ago than this is old news being re-edited by NVD, not a new alert. */
export const FRESH_DAYS = 45;
/** Remembered IDs outlive FRESH_DAYS, after which they could never be alerted again anyway. */
const SEEN_RETENTION_DAYS = 120;
/** CVSS "critical" starts at 9.0 in every version from 3.0 on. */
export const CRITICAL_SCORE = 9.0;
/** Discord's cap on an embed description. */
const EMBED_DESCRIPTION_MAX = 4096;
/** Each CVE's description is cut to this in the alert, so several fit in one message. */
const SNIPPET_MAX = 220;
const DAY_MS = 86_400_000;

export const ALERT_RED = 0xff0000;

export interface NvdCve {
  id: string;
  published: string;
  lastModified: string;
  vulnStatus?: string;
  descriptions: { lang: string; value: string }[];
  metrics?: Record<string, { type?: string; baseSeverity?: string; cvssData: { baseScore: number; baseSeverity?: string } }[] | undefined>;
}

export interface Vulnerability {
  cve: NvdCve;
  techs: string[];
}

export interface Severity {
  score: number;
  label: string;
  version: string;
}

/** NVD timestamps have no zone; they are UTC. */
function nvdDate(ts: string): Date {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(ts) ? ts : `${ts}Z`);
}

export function severityOf(cve: NvdCve): Severity | null {
  for (const [key, version] of [['cvssMetricV40', '4.0'], ['cvssMetricV31', '3.1'], ['cvssMetricV30', '3.0'], ['cvssMetricV2', '2.0']] as const) {
    const entries = cve.metrics?.[key];
    if (!entries?.length) continue;
    const entry = entries.find((e) => e.type === 'Primary') ?? entries[0]!;
    const label = entry.cvssData.baseSeverity ?? entry.baseSeverity ?? 'UNKNOWN';
    return { score: entry.cvssData.baseScore, label, version };
  }
  return null;
}

/**
 * The CVEs to alert on: critical, fresh, not rejected, not already alerted, worst first. A CVE not
 * scored yet is left out but not remembered, so it is picked up if a later score makes it critical
 * (scoring counts as a modification, which brings it back into the lookback window).
 */
export function selectNew(found: Vulnerability[], seen: Record<string, string>, now: Date): Vulnerability[] {
  const cutoff = now.getTime() - FRESH_DAYS * DAY_MS;
  return found
    .filter((v) => !(v.cve.id in seen))
    .filter((v) => (severityOf(v.cve)?.score ?? 0) >= CRITICAL_SCORE)
    .filter((v) => v.cve.vulnStatus !== 'Rejected')
    .filter((v) => nvdDate(v.cve.published).getTime() >= cutoff)
    .sort((a, b) => (severityOf(b.cve)?.score ?? -1) - (severityOf(a.cve)?.score ?? -1) || a.cve.id.localeCompare(b.cve.id));
}

function nvdLink(id: string): string {
  return `https://nvd.nist.gov/vuln/detail/${id}`;
}

/** All of a run's alerts as one embed, so a run posts one message however many CVEs it finds. */
export function buildAlert(vulns: Vulnerability[]): EmbedBuilder {
  const blocks = vulns.map((v) => {
    const sev = severityOf(v.cve);
    const text = descriptionOf(v.cve).replace(/\s+/g, ' ').trim();
    const snippet = text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}…` : text || 'No description yet.';
    return `**[${v.cve.id}](${nvdLink(v.cve.id)})** · ${v.techs.join(', ')} · ${sev ? sev.score.toFixed(1) : '?'} · published ${v.cve.published.slice(0, 10)}\n${snippet}`;
  });

  let description = '';
  let shown = 0;
  for (const block of blocks) {
    const remaining = blocks.length - shown - 1;
    const reserve = remaining > 0 ? 40 : 0; // room for the "…and N more" line
    if (description.length + block.length + 2 + reserve > EMBED_DESCRIPTION_MAX) break;
    description += `${block}\n\n`;
    shown++;
  }
  if (shown < blocks.length) description += `…and ${blocks.length - shown} more critical CVEs on NVD.`;

  return new EmbedBuilder()
    .setColor(ALERT_RED)
    .setTitle(`🚨 ${vulns.length} new critical ${vulns.length === 1 ? 'vulnerability' : 'vulnerabilities'}`)
    .setDescription(description.trim())
    .setTimestamp(new Date());
}

class NvdHttpError extends Error {
  constructor(readonly status: number) {
    super(`NVD responded HTTP ${status}`);
  }
}

export function descriptionOf(cve: NvdCve): string {
  return cve.descriptions.find((d) => d.lang === 'en')?.value ?? cve.descriptions[0]?.value ?? '';
}

async function fetchCves(filter: Record<string, string>, start: Date, end: Date, apiKey: string | undefined): Promise<NvdCve[]> {
  const out: NvdCve[] = [];
  let startIndex = 0;
  for (;;) {
    const params = new URLSearchParams({
      ...filter,
      lastModStartDate: start.toISOString(),
      lastModEndDate: end.toISOString(),
      resultsPerPage: '2000',
      startIndex: String(startIndex),
    });
    const res = await fetch(`${NVD_URL}?${params}`, {
      headers: apiKey ? { apiKey } : {},
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new NvdHttpError(res.status);
    const body = (await res.json()) as { totalResults: number; vulnerabilities: { cve: NvdCve }[] };
    out.push(...body.vulnerabilities.map((v) => v.cve));
    startIndex += body.vulnerabilities.length;
    if (startIndex >= body.totalResults || body.vulnerabilities.length === 0) return out;
  }
}

/** Every watched product's recently modified CVEs, one entry per CVE with all the techs it hits. */
async function fetchAll(ctx: JobContext, now: Date): Promise<Vulnerability[]> {
  const apiKey = ctx.config.NVD_API_KEY;
  // NVD allows 5 requests per rolling 30s without a key and 50 with one.
  const gapMs = apiKey ? 700 : 6_500;
  const start = new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS);
  const byId = new Map<string, Vulnerability>();

  const queries = [
    ...WATCHED_PRODUCTS.map((p) => ({ tech: p.tech, filter: { virtualMatchString: p.cpe }, match: undefined as RegExp | undefined })),
    ...WATCHED_SOURCES.map((s) => ({ tech: s.tech, filter: { sourceIdentifier: s.source }, match: s.match })),
  ];

  for (const [i, q] of queries.entries()) {
    if (i > 0) await sleep(gapMs);
    const label = Object.values(q.filter)[0];
    const cves = await retryWithBackoff(() => fetchCves(q.filter, start, now, apiKey), {
      maxAttempts: 4,
      logger: ctx.logger,
      label: `vulns: NVD ${label}`,
      // 403 is how NVD says "rate limited"; 5xx and network errors are usually transient too.
      classify: (err, attempt) =>
        err instanceof NvdHttpError && err.status !== 403 && err.status < 500 ? null : Math.max(gapMs * 2, exponentialBackoffMs(attempt, 5_000, 60_000)),
    });
    for (const cve of cves) {
      if (q.match && !q.match.test(descriptionOf(cve))) continue;
      const entry = byId.get(cve.id) ?? { cve, techs: [] };
      if (!entry.techs.includes(q.tech)) entry.techs.push(q.tech);
      byId.set(cve.id, entry);
    }
  }
  return [...byId.values()];
}

function seenPath(ctx: JobContext): string {
  return join(dirname(ctx.config.STATE_FILE), 'vulns-seen.json');
}

async function loadSeen(path: string): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, string>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
}

async function saveSeen(path: string, seen: Record<string, string>, now: Date): Promise<void> {
  const cutoff = now.getTime() - SEEN_RETENTION_DAYS * DAY_MS;
  const kept = Object.fromEntries(Object.entries(seen).filter(([, at]) => new Date(at).getTime() >= cutoff));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(kept, null, 2), 'utf8');
}

/** Silent unless something new and critical turned up: no "all clear" message. */
export async function runVulnsJob(ctx: JobContext, now: Date = new Date()): Promise<void> {
  const path = seenPath(ctx);
  const seen = await loadSeen(path);
  const found = await fetchAll(ctx, now);
  const fresh = selectNew(found, seen, now);

  if (fresh.length === 0) {
    ctx.logger.info('vulns job: nothing new', { checked: found.length });
    return;
  }

  await ctx.bot.sendEmbed(ctx.config.CHANNEL_ALERTS, buildAlert(fresh));
  for (const v of fresh) seen[v.cve.id] = now.toISOString();
  await saveSeen(path, seen, now);
  ctx.logger.info('vulns job: posted alerts', { count: fresh.length, ids: fresh.map((v) => v.cve.id) });
}
