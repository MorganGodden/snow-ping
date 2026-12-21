/**
 * The Tailscale listener: only the host can reach it (published on 127.0.0.1), and from inside
 * the container the host's loopback shows up as the network gateway. `tailscale serve` adds
 * Tailscale-User-Login and strips any copy a client sends.
 */
export interface TailnetRequest {
  localPort: number | undefined;
  remoteAddress: string | undefined;
  login: string | string[] | undefined;
}

export interface TailnetConfig {
  port: number | undefined;
  peer: string | undefined;
}

export function viaTailnetPort(req: TailnetRequest, cfg: TailnetConfig): boolean {
  return cfg.port !== undefined && req.localPort === cfg.port;
}

export function tailnetOk(req: TailnetRequest, cfg: TailnetConfig): boolean {
  // Node listens on ::, so IPv4 peers arrive as ::ffff:a.b.c.d.
  const remote = (req.remoteAddress ?? '').replace(/^::ffff:/, '');
  return Boolean(cfg.peer) && remote === cfg.peer && typeof req.login === 'string' && req.login.length > 0;
}
