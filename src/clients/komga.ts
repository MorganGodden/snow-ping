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
  readProgress: KomgaReadProgress | null;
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
 * Endpoint paths below (/api/v1/...) follow Komga's published, versioned REST API.
 * Verified 2026-08-19 against a live Komga instance (see scripts/preflight.ts):
 *   - /book/{id} is the real frontend deep-link route (confirmed via the app's JS router)
 *   - read progress has no GET endpoint — it comes back embedded on the book (see getReadProgress)
 *   - pagination params are `page`/`size` (Spring default), as assumed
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

  async getSeries(seriesId: string): Promise<KomgaSeries> {
    return this.#request(`/api/v1/series/${seriesId}`);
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

  /**
   * There is no GET /read-progress endpoint (only PATCH/DELETE) — read progress
   * comes back embedded on the book itself. Verified against a live instance.
   */
  async getReadProgress(bookId: string): Promise<KomgaReadProgress | null> {
    const book = await this.getBook(bookId);
    return book.readProgress;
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

  /**
   * Verified: the thumbnail endpoint requires the same auth header as everything
   * else (X-API-Key/Basic only — no query-param auth option in Komga's API), so
   * this URL can NEVER be embedded directly in a Discord embed — Discord's fetcher
   * hits it unauthenticated and gets 401. Use getBookThumbnail() to fetch the bytes
   * and attach them to the message instead; keep this only for building links meant
   * to be opened in a browser where the user is already logged in.
   */
  publicThumbnailUrl(bookId: string): string {
    return `${this.#publicUrl}/api/v1/books/${bookId}/thumbnail`;
  }

  /** Cover thumbnail bytes, fetched with our own auth — for attaching to Discord messages. */
  async getBookThumbnail(bookId: string): Promise<Buffer> {
    const res = await fetch(`${this.#internalUrl}/api/v1/books/${bookId}/thumbnail`, { headers: this.#authHeader });
    if (!res.ok) throw new Error(`Komga API GET thumbnail -> ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Verified 2026-08-19 against a live instance's frontend router (see file header). */
  publicBookDeepLink(bookId: string): string {
    return `${this.#publicUrl}/book/${bookId}`;
  }
}
