type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

function serializeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!fields) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = value instanceof Error ? { message: value.message, stack: value.stack, name: value.name } : value;
  }
  return out;
}

/** Receives every line that is written, after level filtering (the dashboard keeps warn/error). */
export type LogSink = (line: { ts: string; level: Level; msg: string } & Record<string, unknown>) => void;

function createLogger(minLevel: Level, bindings: Record<string, unknown>, sink?: LogSink): Logger {
  const write = (level: Level, msg: string, fields?: Record<string, unknown>) => {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
    const line = {
      ts: new Date().toISOString(),
      level,
      msg,
      ...bindings,
      ...serializeFields(fields),
    };
    const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    out.write(`${JSON.stringify(line)}\n`);
    sink?.(line);
  };

  return {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
    child: (childBindings) => createLogger(minLevel, { ...bindings, ...childBindings }, sink),
  };
}

export function createRootLogger(minLevel: Level = 'info', sink?: LogSink): Logger {
  return createLogger(minLevel, {}, sink);
}
