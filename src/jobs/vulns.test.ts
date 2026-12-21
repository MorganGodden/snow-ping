import { describe, expect, it } from 'vitest';
import { ALERT_RED, WATCHED_SOURCES, buildAlert, selectNew, severityOf, type NvdCve, type Vulnerability } from './vulns.js';

const NOW = new Date('2026-11-20T08:30:00Z');

const cve = (id: string, over: Partial<NvdCve> = {}): NvdCve => ({
  id,
  published: '2026-11-18T10:00:00.000',
  lastModified: '2026-11-19T10:00:00.000',
  vulnStatus: 'Analyzed',
  descriptions: [{ lang: 'en', value: `${id} description` }],
  ...over,
});
const vuln = (id: string, over: Partial<NvdCve> = {}, techs = ['PHP']): Vulnerability => ({ cve: cve(id, over), techs });
const scored = (score: number) => ({ cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: score, baseSeverity: score >= 9 ? 'CRITICAL' : 'HIGH' } }] });

describe('selectNew', () => {
  const crit = { metrics: scored(9.8) };

  it('drops CVEs already alerted, rejected, or published before the freshness window', () => {
    const picked = selectNew(
      [
        vuln('CVE-2026-0001', crit),
        vuln('CVE-2026-0002', crit),
        vuln('CVE-2026-0003', { ...crit, vulnStatus: 'Rejected' }),
        vuln('CVE-2026-0004', { ...crit, published: '2026-04-21T21:16:37.183' }),
      ],
      { 'CVE-2026-0002': '2026-11-19T16:30:00.000Z' },
      NOW,
    );
    expect(picked.map((v) => v.cve.id)).toEqual(['CVE-2026-0001']);
  });

  it('keeps only critical (9.0 and up), worst first, and leaves out unscored CVEs', () => {
    const picked = selectNew(
      [vuln('CVE-A'), vuln('CVE-B', { metrics: scored(8.9) }), vuln('CVE-C', { metrics: scored(9.0) }), vuln('CVE-D', { metrics: scored(10) })],
      {},
      NOW,
    );
    expect(picked.map((v) => v.cve.id)).toEqual(['CVE-D', 'CVE-C']);
  });
});

describe('severityOf', () => {
  it('prefers CVSS 4.0 over 3.1 and the primary scorer over a secondary one', () => {
    const sev = severityOf(cve('X', {
      metrics: {
        cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: 5, baseSeverity: 'MEDIUM' } }],
        cvssMetricV40: [
          { type: 'Secondary', cvssData: { baseScore: 6, baseSeverity: 'MEDIUM' } },
          { type: 'Primary', cvssData: { baseScore: 8.7, baseSeverity: 'HIGH' } },
        ],
      },
    }));
    expect(sev).toEqual({ score: 8.7, label: 'HIGH', version: '4.0' });
  });

  it('reads CVSS 2.0 severity from the entry, not cvssData', () => {
    expect(severityOf(cve('X', { metrics: { cvssMetricV2: [{ baseSeverity: 'HIGH', cvssData: { baseScore: 7.5 } }] } }))?.label).toBe('HIGH');
  });

  it('is null before NVD scores it', () => {
    expect(severityOf(cve('X'))).toBeNull();
  });
});

describe('buildAlert', () => {
  it('lists every CVE in one red embed, linking to NVD', () => {
    const embed = buildAlert([
      vuln('CVE-2026-1234', { metrics: scored(9.8) }, ['MySQL']),
      vuln('CVE-2026-5678', { metrics: scored(9.1) }, ['PHP']),
    ]).toJSON();
    expect(embed).toMatchObject({ color: ALERT_RED, title: '🚨 2 new critical vulnerabilities' });
    expect(embed.description).toContain('**[CVE-2026-1234](https://nvd.nist.gov/vuln/detail/CVE-2026-1234)** · MySQL · 9.8');
    expect(embed.description).toContain('CVE-2026-5678');
  });

  it('stays inside Discord\'s embed limit and says how many it left out', () => {
    const long = { metrics: scored(9.8), descriptions: [{ lang: 'en', value: 'x'.repeat(1000) }] };
    const embed = buildAlert(Array.from({ length: 40 }, (_, i) => vuln(`CVE-2026-${1000 + i}`, long))).toJSON();
    expect(embed.description!.length).toBeLessThanOrEqual(4096);
    expect(embed.description).toMatch(/…and \d+ more critical CVEs on NVD\.$/);
  });
});

describe('WATCHED_SOURCES description patterns', () => {
  const matches = (tech: string, text: string) => WATCHED_SOURCES.find((s) => s.tech === tech)?.match?.test(text);

  it('keep core PostgreSQL and drop the other projects its CNA covers', () => {
    expect(matches('PostgreSQL', 'Use after free in PostgreSQL plperl allows an object creator to execute arbitrary code')).toBe(true);
    expect(matches('PostgreSQL', 'Use after free in PostgreSQL Anonymizer allows a masked user to read data')).toBe(false);
    expect(matches('PostgreSQL', 'Improper authentication in PgBouncer 1.17.0 through 1.26.0 allows a remote attacker')).toBe(false);
  });

  it('keep Node.js core and drop products that merely run on it', () => {
    expect(matches('Node.js', 'A flaw in Node.js TLS hostname verification allows a certificate without a matching IP address SAN')).toBe(true);
    expect(matches('Node.js', 'The Node.js web service on VOS (previously Versa FlexVNF) is used for URL-based Zero Touch Provisioning')).toBe(false);
    expect(matches('Node.js', 'Static Code Injection in Plesk extensions "Ruby" before 1.6.6 and "Node.js Toolkit" before 2.5.0')).toBe(false);
  });

  it('keep Oracle MySQL and drop other Oracle products', () => {
    expect(matches('MySQL', 'Vulnerability in the MySQL Server product of Oracle MySQL (component: InnoDB).')).toBe(true);
    expect(matches('MySQL', 'Vulnerability in the Oracle WebLogic Server product of Oracle Fusion Middleware')).toBe(false);
  });

  it('take every PHP Group CVE without a pattern', () => {
    expect(WATCHED_SOURCES.find((s) => s.tech === 'PHP')?.match).toBeUndefined();
  });
});
