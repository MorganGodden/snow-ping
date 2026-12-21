import { describe, expect, it } from 'vitest';
import { tailnetOk, viaTailnetPort, type TailnetRequest } from './tailnet.js';

const cfg = { port: 8090, peer: '172.30.9.1' };
const req = (over: Partial<TailnetRequest> = {}): TailnetRequest => ({
  localPort: 8090, remoteAddress: '::ffff:172.30.9.1', login: 'me@example.com', ...over,
});

describe('viaTailnetPort', () => {
  it('is true only on the configured port', () => {
    expect(viaTailnetPort(req(), cfg)).toBe(true);
    expect(viaTailnetPort(req({ localPort: 8080 }), cfg)).toBe(false);
  });
  it('is off when no port is set', () => {
    expect(viaTailnetPort(req(), { port: undefined, peer: cfg.peer })).toBe(false);
  });
});

describe('tailnetOk', () => {
  it('accepts serve: the gateway with a login header', () => {
    expect(tailnetOk(req(), cfg)).toBe(true);
    expect(tailnetOk(req({ remoteAddress: '172.30.9.1' }), cfg)).toBe(true);
  });
  it('refuses another container on the network, such as Komga', () => {
    expect(tailnetOk(req({ remoteAddress: '::ffff:172.30.9.2' }), cfg)).toBe(false);
  });
  it('refuses without the login header', () => {
    expect(tailnetOk(req({ login: undefined }), cfg)).toBe(false);
    expect(tailnetOk(req({ login: '' }), cfg)).toBe(false);
    expect(tailnetOk(req({ login: ['a', 'b'] }), cfg)).toBe(false);
  });
  it('refuses everything when no peer is set', () => {
    expect(tailnetOk(req(), { port: 8090, peer: undefined })).toBe(false);
  });
});
