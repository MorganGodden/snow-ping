import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import type { Env } from '../config.js';
import type { Logger } from '../logger.js';
import type { DiscordBot } from '../clients/discord.js';
import type { ActivityLog } from '../lib/activity.js';
import type { StateStore } from '../lib/state.js';
import type { Scheduler } from '../scheduler.js';
import { jobStatus, widgetSummary, type JobStatus } from './status.js';
import { actionRequestAllowed, isNowAction, loadNow, renderNow, runNowAction, type NowData } from './now.js';
import { tailnetOk, viaTailnetPort } from './tailnet.js';

/** Inside the container; the host port is set in docker-compose.yml. */
const PORT = 8080;
const CHECK_TTL_MS = 60_000;
const CHECK_TIMEOUT_MS = 5_000;
/** The now page is open, so this also caps how often a visitor can reach Notion and Komga. */
const NOW_TTL_MS = 5 * 60_000;
/** A button press is one field holding a page id. */
const MAX_ACTION_BODY = 1024;

/** What the now page loads. An iframe can't send credentials, so these skip basic auth. */
const PUBLIC_FILES = new Set([
  '/now.css',
  '/fonts/ibm-plex-sans-latin-400-normal.woff2',
  '/fonts/ibm-plex-sans-latin-500-normal.woff2',
  '/fonts/ibm-plex-sans-latin-600-normal.woff2',
]);

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export interface DashboardDeps {
  config: Env;
  logger: Logger;
  bot: DiscordBot;
  scheduler: Scheduler;
  state: StateStore;
  activity: ActivityLog;
  bootedAt: Date;
}

interface ServiceCheck {
  ok: boolean;
  detail: string;
  latencyMs: number | null;
}

type Services = Record<'discord' | 'komga' | 'notion', ServiceCheck>;

/**
 * Monitoring for this daemon: job health, run history, Claude calls, recent warnings/errors
 * and reachability of Discord, Komga and Notion. Nothing here can start a job (that stays
 * with `/ping run` in Discord). The only writes are the now page's Done/Skip/Defer buttons,
 * limited to the item it's showing (see runNowAction).
 *
 * GET /healthz is open; GET /api/widget takes `Authorization: Bearer <DASHBOARD_WIDGET_TOKEN>`
 * (and is off without one); GET /now and its cover, stylesheet and fonts are open on purpose,
 * for Homepage's iframe tile, and show only the current comic and reading item; everything
 * else takes HTTP basic auth with DASHBOARD_PASSWORD when that is set.
 */
export async function startDashboard(deps: DashboardDeps): Promise<void> {
  const { config, logger } = deps;
  const log = logger.child({ component: 'dashboard' });
  const files = await loadStaticFiles(resolve('web'));
  const appVersion = await readFile('package.json', 'utf8').then((s) => (JSON.parse(s) as { version: string }).version, () => 'unknown');
  let claudeVersion = 'unknown';
  execFile('claude', ['--version'], { timeout: 15_000 }, (err, stdout) => {
    if (!err) claudeVersion = stdout.trim().replace(/\s*\(Claude Code\)$/, '');
  });

  let services: { at: number; value: Promise<Services> } | undefined;
  const getServices = (): Promise<Services> => {
    if (!services || Date.now() - services.at > CHECK_TTL_MS) {
      services = { at: Date.now(), value: checkServices(deps) };
    }
    return services.value;
  };

  let nowPage: { at: number; value: Promise<NowData> } | undefined;
  const getNow = (): Promise<NowData> => {
    if (!nowPage || Date.now() - nowPage.at > NOW_TTL_MS) {
      nowPage = { at: Date.now(), value: loadNow({ config, logger: log }) };
    }
    return nowPage.value;
  };

  const jobs = (now: Date): JobStatus[] =>
    deps.scheduler.jobs.map((job) =>
      jobStatus(
        {
          name: job.name,
          cronExpr: job.cronExpr,
          schedule: job.schedule,
          lastSuccessAt: deps.state.getLastRun(job.name)?.lastRunAt,
          running: deps.scheduler.running?.name === job.name,
        },
        deps.activity.runs,
        now,
      ),
    );

  const tailnet = { port: config.DASHBOARD_TAILNET_PORT, peer: config.DASHBOARD_TAILNET_PEER };
  const nowOrigins = { lan: config.DASHBOARD_LAN_ORIGINS, tailnet: config.DASHBOARD_TAILNET_ORIGIN };
  // Unset: nothing may frame /now.
  const frameAncestors = config.DASHBOARD_FRAME_ANCESTORS.join(' ') || "'none'";

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const tsReq = { localPort: req.socket.localPort, remoteAddress: req.socket.remoteAddress, login: req.headers['tailscale-user-login'] };
    const fromTailnet = viaTailnetPort(tsReq, tailnet);
    // The Tailscale port never falls back to the password.
    if (fromTailnet && !tailnetOk(tsReq, tailnet)) return send(res, 403, { error: 'forbidden' });

    if (req.method === 'POST' && isNowAction(path)) {
      if (!actionRequestAllowed(req.headers.origin, req.headers.host, nowOrigins, fromTailnet)) return send(res, 403, { error: 'forbidden' });
      if (req.headers['content-type'] !== 'application/x-www-form-urlencoded') return send(res, 415, { error: 'form post only' });
      const body = await readBody(req);
      if (body === null) return send(res, 413, { error: 'too large' });
      const notice = await runNowAction(path, new URLSearchParams(body).get('item'), await getNow(), { config, logger: log });
      nowPage = undefined; // the card should show the result straight away
      res.writeHead(303, { Location: `/now?notice=${notice}`, 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'read-only' });

    if (path === '/healthz') return send(res, 200, { ok: true });

    if (path === '/api/widget') {
      if (!bearerOk(req, config.DASHBOARD_WIDGET_TOKEN)) return send(res, 401, { error: 'unauthorized' });
      const now = new Date();
      const svc = Object.values(await getServices());
      return send(res, 200, widgetSummary(jobs(now), svc.filter((s) => s.ok).length, svc.length, now));
    }

    if (path === '/now') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS,
        'Content-Security-Policy': `default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors ${frameAncestors}`,
        // With no-referrer a browser posts `Origin: null`, which the buttons' check refuses.
        'Referrer-Policy': 'same-origin',
      });
      const notice = new URL(req.url ?? '/', 'http://localhost').searchParams.get('notice');
      res.end(req.method === 'HEAD' ? undefined : renderNow(await getNow(), notice));
      return;
    }

    // Takes no id, so it can only ever serve the current cover. ?b= just busts the cache.
    if (path === '/now/cover') {
      const { cover } = await getNow();
      if (!cover) return send(res, 404, { error: 'no cover' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600', ...SECURITY_HEADERS });
      res.end(req.method === 'HEAD' ? undefined : cover);
      return;
    }

    if (!fromTailnet && !PUBLIC_FILES.has(path) && config.DASHBOARD_PASSWORD && !basicOk(req, config.DASHBOARD_PASSWORD)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="snow-ping"', ...SECURITY_HEADERS });
      res.end();
      return;
    }

    if (path === '/api/status') {
      const now = new Date();
      const weekAgo = now.getTime() - 7 * 86_400_000;
      const dayAgo = now.getTime() - 86_400_000;
      const calls = deps.activity.claudeCalls;
      const week = calls.filter((c) => new Date(c.at).getTime() >= weekAgo);
      const running = deps.scheduler.running;
      return send(res, 200, {
        now: now.toISOString(),
        bootedAt: deps.bootedAt.toISOString(),
        versions: { app: appVersion, node: process.versions.node, claude: claudeVersion },
        running: running && { ...running, startedAt: running.startedAt.toISOString() },
        jobs: jobs(now),
        runs: deps.activity.runs.slice(0, 60),
        claude: {
          calls24h: calls.filter((c) => new Date(c.at).getTime() >= dayAgo).length,
          calls7d: week.length,
          failed7d: week.filter((c) => !c.ok).length,
          cost7d: week.reduce((sum, c) => sum + c.costUsd, 0),
          recent: calls.slice(0, 30),
        },
        services: await getServices(),
        events: deps.activity.events.slice(0, 60),
      });
    }

    const file = files.get(path === '/' ? '/index.html' : path);
    if (!file) return send(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': file.type,
      // Fonts never change; the page and its scripts revalidate so a rebuild shows at once.
      'Cache-Control': path.startsWith('/fonts/') ? 'public, max-age=604800, immutable' : 'no-cache',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  };

  const serve = (port: number, info: Record<string, unknown>): void => {
    const server = createServer((req, res) => {
      handle(req, res).catch((err: unknown) => {
        log.error('request failed', { err, url: req.url });
        if (!res.headersSent) send(res, 500, { error: 'internal error' });
        else res.end();
      });
    });
    server.on('error', (err) => log.error('dashboard server error', { err, port }));
    server.listen(port, () => log.info('dashboard listening', { port, ...info }));
  };
  serve(PORT, { password: Boolean(config.DASHBOARD_PASSWORD) });
  if (tailnet.port) serve(tailnet.port, { tailnet: true, peer: tailnet.peer });
}

/** Null when the body is over MAX_ACTION_BODY. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  let body = '';
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > MAX_ACTION_BODY) return null;
  }
  return body;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(body));
}

/** Compares digests so neither the length nor the content of the secret leaks through timing. */
function secretEquals(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function bearerOk(req: IncomingMessage, token: string | undefined): boolean {
  if (!token) return false;
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') && secretEquals(header.slice(7), token);
}

function basicOk(req: IncomingMessage, password: string): boolean {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  // Any user name, as on the game-dev dashboard.
  return secretEquals(decoded.slice(decoded.indexOf(':') + 1), password);
}

/** Everything under web/ is read once at boot and served from memory, so no request path touches the disk. */
async function loadStaticFiles(dir: string): Promise<Map<string, { type: string; body: Buffer }>> {
  const out = new Map<string, { type: string; body: Buffer }>();
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const type = CONTENT_TYPES[extname(entry.name)];
    if (!type) continue;
    out.set(`/${relative(dir, full).split('\\').join('/')}`, { type, body: await readFile(full) });
  }
  return out;
}

async function timed(fn: () => Promise<string>): Promise<ServiceCheck> {
  const started = Date.now();
  try {
    const detail = await fn();
    return { ok: true, detail, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err), latencyMs: null };
  }
}

async function checkServices({ config, bot }: DashboardDeps): Promise<Services> {
  const signal = () => AbortSignal.timeout(CHECK_TIMEOUT_MS);

  const discord = (async (): Promise<ServiceCheck> => {
    const client = bot.client;
    if (!client.isReady()) return { ok: false, detail: 'gateway not connected', latencyMs: null };
    const ping = client.ws.ping;
    return { ok: true, detail: `connected as ${client.user.tag}`, latencyMs: ping >= 0 ? ping : null };
  })();

  const komga = timed(async () => {
    const auth: Record<string, string> = config.KOMGA_API_KEY
      ? { 'X-API-Key': config.KOMGA_API_KEY }
      : { Authorization: `Basic ${Buffer.from(`${config.KOMGA_USER}:${config.KOMGA_PASSWORD}`).toString('base64')}` };
    const res = await fetch(`${config.KOMGA_INTERNAL_URL.replace(/\/$/, '')}/api/v1/libraries`, { headers: auth, signal: signal() });
    if (!res.ok) throw new Error(`libraries returned ${res.status}`);
    const libraries = (await res.json()) as unknown[];
    return `${libraries.length} ${libraries.length === 1 ? 'library' : 'libraries'}`;
  });

  const notion = timed(async () => {
    const res = await fetch('https://api.notion.com/v1/users/me', {
      headers: { Authorization: `Bearer ${config.NOTION_TOKEN}`, 'Notion-Version': config.NOTION_VERSION },
      signal: signal(),
    });
    if (!res.ok) throw new Error(`users/me returned ${res.status}`);
    const me = (await res.json()) as { name?: string };
    return me.name ? `integration "${me.name}"` : 'token accepted';
  });

  return { discord: await discord, komga: await komga, notion: await notion };
}
