import type { Logger } from '../logger.js';

export interface KomgaClientOptions {
  internalUrl: string;
  publicUrl: string;
  apiKey?: string;
  user?: string;
  password?: string;
  logger: Logger;
}

export interface KomgaBookMetadata {
  number: string;
  numberSort: number;
  title: string;
  summary: string;
}

export interface KomgaBook {
  id: string;
  seriesId: string;
  seriesTitle: string;
  name: string;
  metadata: KomgaBookMetadata;
  media: { pagesCount: number };
}

export interface KomgaPage<T> {
  content: T[];
  totalPages: number;
  totalElements: number;
  number: number; // current page, 0-indexed
  last: boolean;
}

export interface KomgaSeries {
  id: string;
  name: string;
  booksCount: number;
  metadata: { status: string };
}

export interface KomgaReadProgress {
  page: number;
  completed: boolean;
  readDate: string | null;
}

/**
 * Endpoint paths below (/api/v1/...) follow Komga's published, versioned REST API
 * and are believed stable, but per the brief they are UNVERIFIED against a live
 * instance — this NUC has no Komga deployment yet. Re-run scripts/preflight.ts
 * against the real KOMGA_INTERNAL_URL before trusting this client, in particular:
 *   - the exact reader deep-link path (bookDeepLink below is a best guess)
 *   - the read-progress request/response shape
 *   - whether pagination params are `page`/`size` (Spring default) as assumed
 */
export class KomgaClient {
  #internalUrl: string;
  #publicUrl: string;
  #authHeader: Record<string, string>;
  #logger: Logger;

  constructor(opts: KomgaClientOptions) {
    this.#internalUrl = opts.internalUrl.replace(/\/$/, '');
    this.#publicUrl = opts.publicUrl.replace(/\/$/, '');
    this.#logger = opts.logger;

    if (opts.apiKey) {
      this.#authHeader = { 'X-API-Key': opts.apiKey };
    } else if (opts.user && opts.password) {
      const basic = Buffer.from(`${opts.user}:${opts.password}`).toString('base64');
      this.#authHeader = { Authorization: `Basic ${basic}` };
    } else {
      throw new Error('KomgaClient: no auth configured (need apiKey or user+password)');
    }
  }

  async #request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.#internalUrl}${path}`, {
      ...init,
      headers: { ...this.#authHeader, 'Content-Type': 'application/json', ...init.headers },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Komga API ${init.method ?? 'GET'} ${path} -> ${res.status}: ${body.slice(0, 500)}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** Raw fetch, not JSON — for verifying reachability of the OpenAPI spec during preflight. */
  async fetchOpenApiSpecRaw(): Promise<{ status: number; body: string }> {
    const res = await fetch(`${this.#internalUrl}/v3/api-docs`, { headers: this.#authHeader });
    return { status: res.status, body: await res.text() };
  }

  async listSeries(params: { search?: string; page?: number; size?: number } = {}): Promise<KomgaPage<KomgaSeries>> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 20));
    return this.#request(`/api/v1/series?${qs.toString()}`);
  }

  async listBooksInSeries(seriesId: string, params: { page?: number; size?: number } = {}): Promise<KomgaPage<KomgaBook>> {
    const qs = new URLSearchParams();
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 100));
    qs.set('sort', 'metadata.numberSort,asc');
    return this.#request(`/api/v1/series/${seriesId}/books?${qs.toString()}`);
  }

  async getBook(bookId: string): Promise<KomgaBook> {
    return this.#request(`/api/v1/books/${bookId}`);
  }

  async getReadProgress(bookId: string): Promise<KomgaReadProgress | null> {
    try {
      return await this.#request(`/api/v1/books/${bookId}/read-progress`);
    } catch (err) {
      // No progress recorded yet is a valid state, not an error.
      if (err instanceof Error && err.message.includes('-> 404')) return null;
      throw err;
    }
  }

  async putReadProgress(bookId: string, progress: { page: number; completed: boolean }): Promise<void> {
    await this.#request(`/api/v1/books/${bookId}/read-progress`, {
      method: 'PATCH',
      body: JSON.stringify(progress),
    });
  }

  async listReadLists(): Promise<KomgaPage<{ id: string; name: string; bookIds: string[] }>> {
    return this.#request('/api/v1/readlists?page=0&size=100');
  }

  /** Cover thumbnail — safe to embed by URL only when KOMGA_PUBLIC_URL is reachable from Discord's fetcher; otherwise omit and link only. */
  publicThumbnailUrl(bookId: string): string {
    return `${this.#publicUrl}/api/v1/books/${bookId}/thumbnail`;
  }

  /** UNVERIFIED — confirm the real reader route via preflight (§5.5) before shipping. */
  publicBookDeepLink(bookId: string): string {
    return `${this.#publicUrl}/book/${bookId}`;
  }
}
