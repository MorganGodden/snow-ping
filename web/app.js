// SnowPing monitor: polls /api/status and renders it. Everything from the server goes in
// through textContent (see h()), never as HTML, since it includes job and error output.

const REFRESH_MS = 30_000;
const TZ = 'Europe/London';
const $ = (id) => document.getElementById(id);

const HEALTH_LABEL = {
  ok: 'OK', failed: 'Failed', missed: 'Missed', pending: 'Due', running: 'Running', never: 'No runs',
};
const TRIGGER_LABEL = { cron: 'Schedule', 'catch-up': 'Catch-up', manual: '/ping run' };

/** h('div', {class: 'x'}, 'text', child) — strings become text nodes. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const pill = (kind, text) => h('span', { class: `pill ${kind}` }, text);

function relative(iso, now = Date.now()) {
  if (!iso) return '—';
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const units = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]];
  const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === 'minute') {
      const n = Math.round(diff / ms);
      return n === 0 ? 'just now' : fmt.format(n, unit);
    }
  }
}

function clock(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const time = d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

const timeEl = (iso, text) => h('time', { datetime: iso, title: iso ? new Date(iso).toLocaleString('en-GB', { timeZone: TZ }) : undefined }, text);

function duration(ms) {
  if (ms == null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`;
}

// --- Sections ---------------------------------------------------------------

function renderJobs(jobs, running) {
  $('jobs').replaceChildren(...jobs.map((j) => {
    const a = j.lastAttempt;
    const facts = [
      ['Next', h('span', {}, timeEl(j.nextAt, clock(j.nextAt)), ` · ${relative(j.nextAt)}`)],
      ['Last success', timeEl(j.lastSuccessAt, j.lastSuccessAt ? `${clock(j.lastSuccessAt)} · ${relative(j.lastSuccessAt)}` : 'never')],
      ['Past 7 days', `${j.week.ok} ok · ${j.week.failed} failed`],
    ];
    if (a) facts.splice(2, 0, ['Last attempt', `${clock(a.startedAt)} · ${a.ok ? 'ok' : 'failed'} (${TRIGGER_LABEL[a.trigger] || a.trigger})`]);
    if (j.health === 'running' && running) facts.unshift(['Started', `${relative(running.startedAt)} (${TRIGGER_LABEL[running.trigger]})`]);

    let note = null;
    if (j.health === 'failed' && a && a.error) note = h('p', { class: 'err' }, a.error);
    else if (j.health === 'missed') note = h('p', { class: 'err' }, `No success or attempt since its ${clock(j.lastSlotAt)} slot. Check the container was up, and the logs before this dashboard's history began.`);

    return h('article', { class: `card is-${j.health}` },
      h('div', { class: 'card-head' }, h('span', { class: 'card-title' }, j.name), pill(j.health, HEALTH_LABEL[j.health] || j.health)),
      h('p', { class: 'card-sub' }, j.schedule, ' · ', h('code', {}, j.cron)),
      h('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      note,
    );
  }));
}

function renderServices(services, claude, versions) {
  const names = { discord: 'Discord', komga: 'Komga', notion: 'Notion' };
  const cards = Object.entries(names).map(([key, label]) => {
    const s = services[key];
    return h('article', { class: `card ${s.ok ? '' : 'is-down'}` },
      h('div', { class: 'card-head' }, h('span', { class: 'card-title' }, label), pill(s.ok ? 'ok' : 'down', s.ok ? 'Up' : 'Down')),
      s.ok ? h('p', { class: 'card-sub' }, s.detail) : h('p', { class: 'err' }, s.detail),
      h('dl', { class: 'facts' }, h('dt', {}, 'Latency'), h('dd', {}, s.latencyMs == null ? '—' : `${s.latencyMs} ms`)),
    );
  });

  const lastCall = claude.recent[0];
  const claudeOk = !lastCall || lastCall.ok;
  cards.push(h('article', { class: `card ${claudeOk ? '' : 'is-failed'}` },
    h('div', { class: 'card-head' }, h('span', { class: 'card-title' }, 'Claude Code'),
      lastCall ? pill(claudeOk ? 'ok' : 'failed', claudeOk ? 'Last call ok' : 'Last call failed') : pill('never', 'No calls yet')),
    h('p', { class: 'card-sub' }, `CLI ${versions.claude}, headless with the subscription token`),
    h('dl', { class: 'facts' },
      h('dt', {}, 'Calls'), h('dd', {}, `${claude.calls24h} in 24 h · ${claude.calls7d} in 7 days`),
      h('dt', {}, 'Failed'), h('dd', {}, `${claude.failed7d} in 7 days`),
      h('dt', {}, 'API-equivalent'), h('dd', {}, `$${claude.cost7d.toFixed(2)} in 7 days`),
    ),
  ));
  $('services').replaceChildren(...cards);
}

function renderRuns(runs) {
  const body = $('runs').tBodies[0];
  if (!runs.length) {
    body.replaceChildren(h('tr', {}, h('td', { colspan: 5, class: 'empty' }, 'No runs recorded yet. Each attempt shows here from now on.')));
    return;
  }
  body.replaceChildren(...runs.map((r) => h('tr', {},
    h('td', { class: 'when' }, timeEl(r.startedAt, clock(r.startedAt))),
    h('td', {}, r.job),
    h('td', {}, TRIGGER_LABEL[r.trigger] || r.trigger),
    h('td', { class: 'num' }, duration(new Date(r.finishedAt) - new Date(r.startedAt))),
    h('td', {}, pill(r.ok ? 'ok' : 'failed', r.ok ? 'OK' : 'Failed'), r.error ? h('p', { class: 'err' }, r.error) : null),
  )));
}

function renderClaude(calls) {
  const body = $('claude-calls').tBodies[0];
  if (!calls.length) {
    body.replaceChildren(h('tr', {}, h('td', { colspan: 5, class: 'empty' }, 'No Claude calls recorded yet.')));
    return;
  }
  body.replaceChildren(...calls.map((c) => h('tr', {},
    h('td', { class: 'when' }, timeEl(c.at, clock(c.at))),
    h('td', {}, c.label),
    h('td', { class: 'num' }, duration(c.durationMs)),
    h('td', {}, pill(c.ok ? 'ok' : 'failed', c.ok ? 'OK' : c.reason || 'Failed')),
    h('td', { class: 'num' }, `$${c.costUsd.toFixed(3)}`),
  )));
}

function renderEvents(events) {
  if (!events.length) {
    $('events').replaceChildren(h('li', { class: 'empty' }, 'Nothing logged above info level.'));
    return;
  }
  $('events').replaceChildren(...events.map((e) => h('li', {},
    h('div', { class: 'event-head' },
      h('span', { class: `level ${e.level}` }, e.level),
      timeEl(e.ts, clock(e.ts)),
      e.job ? h('code', {}, e.job) : null,
    ),
    h('span', {}, e.msg),
    e.detail ? h('span', { class: 'event-detail' }, e.detail) : null,
  )));
}

function renderBar(data) {
  const bad = data.jobs.filter((j) => ['failed', 'missed', 'never'].includes(j.health)).length;
  const down = Object.values(data.services).filter((s) => !s.ok).length;
  const running = data.running;
  let status;
  if (bad || down) {
    const parts = [];
    if (bad) parts.push(`${bad} job${bad > 1 ? 's' : ''}`);
    if (down) parts.push(`${down} service${down > 1 ? 's' : ''}`);
    status = pill('attention', `${parts.join(', ')} need${bad + down > 1 ? '' : 's'} attention`);
  } else {
    status = pill('ok', 'All good');
  }
  $('bar-status').replaceChildren(...[
    running ? pill('running', `Running ${running.name}`) : null,
    status,
    h('span', { class: 'updated' }, `Updated ${clock(data.now)}`),
  ].filter(Boolean));
  document.title = bad || down ? `(!) SnowPing monitor` : 'SnowPing monitor';
}

function renderFoot(data) {
  $('foot').replaceChildren(
    h('span', {}, `Up since ${clock(data.bootedAt)} (${relative(data.bootedAt)})`),
    h('span', {}, `morning-pings ${data.versions.app}`),
    h('span', {}, `Node ${data.versions.node}`),
    h('span', {}, `Claude Code ${data.versions.claude}`),
  );
}

// --- Loop -------------------------------------------------------------------

async function refresh() {
  try {
    // Built on location.origin, which drops any user:password@ from the address bar (fetch rejects those).
    const res = await fetch(new URL('/api/status', location.origin), { cache: 'no-store' });
    if (!res.ok) throw new Error(`status returned ${res.status}`);
    const data = await res.json();
    renderBar(data);
    renderJobs(data.jobs, data.running);
    renderServices(data.services, data.claude, data.versions);
    renderRuns(data.runs);
    renderClaude(data.claude.recent);
    renderEvents(data.events);
    renderFoot(data);
    $('banner').hidden = true;
  } catch (err) {
    $('banner').textContent = `Can't reach the daemon (${err.message}). Showing the last data received; retrying every ${REFRESH_MS / 1000} s.`;
    $('banner').hidden = false;
  }
}

refresh();
setInterval(refresh, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
