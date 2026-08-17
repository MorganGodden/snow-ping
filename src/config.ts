import { z } from 'zod';

const snowflake = z.string().regex(/^\d{17,20}$/, 'expected a Discord snowflake');

const EnvSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_GUILD_ID: snowflake,
  CHANNEL_TODO: snowflake,
  CHANNEL_TECH: snowflake,
  CHANNEL_COMICS: snowflake,

  NOTION_TOKEN: z.string().min(1),
  NOTION_VERSION: z.string().min(1).default('2025-09-03'),
  NOTION_DS_TASKS: z.string().min(1),
  NOTION_DS_READING_BACKLOG: z.string().min(1),
  NOTION_DS_COMICS_QUEUE: z.string().min(1),
  NOTION_DS_COMICS_SERIES: z.string().min(1),

  KOMGA_INTERNAL_URL: z.string().url(),
  KOMGA_PUBLIC_URL: z.string().url(),
  KOMGA_API_KEY: z.string().min(1).optional(),
  KOMGA_USER: z.string().min(1).optional(),
  KOMGA_PASSWORD: z.string().min(1).optional(),

  CLAUDE_CODE_OAUTH_TOKEN: z.string().min(1),

  TZ: z.literal('Europe/London'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  STATE_FILE: z.string().min(1).default('/data/state.json'),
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

  const result = EnvSchema.safeParse(source);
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
