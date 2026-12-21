const ARXIV_HOST = /^(?:www\.|export\.)?arxiv\.org$/;
const ARXIV_PATH = /^\/(abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/;
const GITHUB_REPO_ROOT = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/;
const TRACKING_PARAM = /^(?:utm_.+|fbclid|gclid|ref|ref_src)$/;

function parse(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

function arxivMatch(parsed: URL): RegExpExecArray | null {
  return ARXIV_HOST.test(parsed.hostname.toLowerCase()) ? ARXIV_PATH.exec(parsed.pathname) : null;
}

/**
 * A comparison key rather than a link: two URLs for one resource get the same key, so a paper's
 * abs page, PDF and later versions all count as one item.
 */
export function canonicalUrl(url: string): string {
  const parsed = parse(url);
  if (!parsed) return url.trim().toLowerCase();

  const arxiv = arxivMatch(parsed);
  if (arxiv) return `arxiv.org/abs/${arxiv[2]}`;

  for (const name of [...parsed.searchParams.keys()]) {
    if (TRACKING_PARAM.test(name.toLowerCase())) parsed.searchParams.delete(name);
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.replace(/\/+$/, '');
  return `${host}${path}${parsed.search}`.toLowerCase();
}

/** Where to fetch text from: a PDF can't be read as HTML, and a repo page is mostly GitHub's chrome. */
export function readableUrl(url: string): string {
  const parsed = parse(url);
  if (!parsed) return url;

  const arxiv = arxivMatch(parsed);
  if (arxiv?.[1] === 'pdf') return `https://arxiv.org/abs/${arxiv[2]}`;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const repo = host === 'github.com' ? GITHUB_REPO_ROOT.exec(parsed.pathname) : null;
  if (repo) return `https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/HEAD/README.md`;

  return url;
}
