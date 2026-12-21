import { z } from 'zod';

const snowflake = z.string().regex(/^\d{17,20}$/, 'expected a Discord snowflake');

/** A comma-separated list of origins; unset or empty means none. */
const origins = z
  .string()
  .optional()
  .transform((s) => (s ?? '').split(',').map((o) => o.trim()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^https?:\/\/[^/\s]+$/, 'expected an origin like http://host:port, no path')));

const EnvSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_GUILD_ID: snowflake,
  CHANNEL_TODO: snowflake,
  CHANNEL_TECH: snowflake,
  CHANNEL_COMICS: snowflake,
  CHANNEL_NUTRITION: snowflake,
  CHANNEL_ALERTS: snowflake,

  NOTION_TOKEN: z.string().min(1),
  NOTION_VERSION: z.string().min(1).default('2025-09-03'),
  NOTION_DS_TASKS: z.string().min(1),
  NOTION_DS_READING_BACKLOG: z.string().min(1),
  NOTION_DS_COMICS_QUEUE: z.string().min(1),
  NOTION_DS_COMICS_SERIES: z.string().min(1),
  NOTION_DS_NUTRITION_LOG: z.string().min(1),

  KOMGA_INTERNAL_URL: z.string().url(),
  KOMGA_PUBLIC_URL: z.string().url(),
  KOMGA_API_KEY: z.string().min(1).optional(),
  KOMGA_USER: z.string().min(1).optional(),
  KOMGA_PASSWORD: z.string().min(1).optional(),

  CLAUDE_CODE_OAUTH_TOKEN: z.string().min(1),

  // Optional: raises NVD's rate limit from 5 to 50 requests per 30s, so the vulns job runs faster.
  NVD_API_KEY: z.string().min(1).optional(),

  TZ: z.literal('Europe/London'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  STATE_FILE: z.string().min(1).default('/data/state.json'),

  // Monitoring dashboard (src/dashboard): basic-auth password for the page, and a separate
  // read-only bearer token for Homepage's tile. Unset password = no login; unset token = no tile.
  DASHBOARD_PASSWORD: z.string().min(1).optional(),
  DASHBOARD_WIDGET_TOKEN: z.string().min(16).optional(),
  // Second listener for `tailscale serve` on the host, published on the host's 127.0.0.1 only.
  // Requests on it skip the password when they come from DASHBOARD_TAILNET_PEER (the network
  // gateway, which is how the host's loopback appears) with Tailscale's login header. Unset = off.
  DASHBOARD_TAILNET_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  DASHBOARD_TAILNET_PEER: z.string().ip().optional(),
  // Addresses for the /now page, kept in .env so this public repo doesn't map the home network.
  // Comma-separated origins (scheme://host[:port]) of Homepage, allowed to frame /now.
  DASHBOARD_FRAME_ANCESTORS: origins,
  // Comma-separated http:// origins the /now buttons may post from on the LAN listener.
  DASHBOARD_LAN_ORIGINS: origins,
  // The /now page's own https:// origin on Tailscale, the only one accepted on that listener.
  DASHBOARD_TAILNET_ORIGIN: z.string().url().optional(),
}).superRefine((env, ctx) => {
  if (!env.KOMGA_API_KEY && !(env.KOMGA_USER && env.KOMGA_PASSWORD)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'either KOMGA_API_KEY or both KOMGA_USER and KOMGA_PASSWORD must be set',
      path: ['KOMGA_API_KEY'],
    });
  }
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;

  // An unfilled-in placeholder like `KOMGA_USER=` (see .env.example) is present but empty once
  // Node's --env-file actually loads it — treat that the same as the var being absent entirely,
  // rather than as an explicit empty string failing the optional fields' min(1) checks below.
  const normalized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== '') normalized[key] = value;
  }

  const result = EnvSchema.safeParse(normalized);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
    // eslint-disable-next-line no-console
    console.error(`Invalid configuration:\n${lines.join('\n')}`);
    process.exit(1);
  }

  cached = result.data;
  return cached;
}

/** Test-only: clear the memoised config so a fresh env can be loaded. */
export function _resetConfigCache(): void {
  cached = undefined;
}
