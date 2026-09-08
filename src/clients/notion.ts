import type { Logger } from '../logger.js';
import { retryWithBackoff, exponentialBackoffMs } from '../lib/retry.js';
import { sleep } from '../lib/time.js';

export interface NotionClientOptions {
  token: string;
  version: string;
  logger: Logger;
  baseUrl?: string;
}

export interface NotionPage {
  id: string;
  archived: boolean;
  properties: Record<string, unknown>;
  url: string;
}

interface NotionQueryResponse {
  results: NotionPage[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface NotionDataSource {
  id: string;
  title: { plain_text: string }[];
  properties: Record<string, { id: string; type: string; [key: string]: unknown }>;
}

export interface NotionDatabase {
  id: string;
  title: { plain_text: string }[];
  data_sources: { id: string; name: string }[];
}

interface NotionSearchResponse {
  results: ({ object: string; id: string } & Record<string, unknown>)[];
  has_more: boolean;
  next_cursor: string | null;
}

class NotionApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'NotionApiError';
  }
}

/**
 * Thin typed wrapper over the Notion REST API, pinned to Notion-Version 2025-09-03
 * (the "data sources" model — databases are queried via /v1/data_sources/{id}/query,
 * not /v1/databases/{id}/query as in older API versions).
 *
 * Rate-limited to an average of 3 req/s per Notion's documented request limits,
 * with exponential backoff honouring Retry-After on 429.
 */
export class NotionClient {
  #token: string;
  #version: string;
  #logger: Logger;
  #baseUrl: string;
  #minIntervalMs = 1000 / 3;
  #nextAvailableAt = 0;

  constructor(opts: NotionClientOptions) {
    this.#token = opts.token;
    this.#version = opts.version;
    this.#logger = opts.logger;
    this.#baseUrl = opts.baseUrl ?? 'https://api.notion.com/v1';
  }

  async #throttle(): Promise<void> {
    const now = Date.now();
    const waitMs = this.#nextAvailableAt - now;
    this.#nextAvailableAt = Math.max(now, this.#nextAvailableAt) + this.#minIntervalMs;
    if (waitMs > 0) await sleep(waitMs);
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return retryWithBackoff(
      async () => {
        await this.#throttle();
        const init: RequestInit = {
          method,
          headers: {
            Authorization: `Bearer ${this.#token}`,
            'Notion-Version': this.#version,
            'Content-Type': 'application/json',
          },
        };
        if (body !== undefined) init.body = JSON.stringify(body);
        const res = await fetch(`${this.#baseUrl}${path}`, init);

        if (res.ok) return (await res.json()) as T;

        const responseBody = await res.json().catch(() => undefined);
        const retryAfterHeader = res.headers.get('Retry-After');
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : null;
        throw new NotionApiError(`Notion API ${method} ${path} -> ${res.status}`, res.status, retryAfterMs, responseBody);
      },
      {
        maxAttempts: 5,
        logger: this.#logger,
        label: `notion ${method} ${path}`,
        classify: (err, attempt) => {
          if (!(err instanceof NotionApiError)) return null;
          if (err.status === 429) return err.retryAfterMs ?? exponentialBackoffMs(attempt);
          if (err.status >= 500) return exponentialBackoffMs(attempt);
          return null; // 4xx other than 429 is not retryable
        },
      },
    );
  }

  /** Fetches every page matching the query, paginating to exhaustion. */
  async queryDataSourceAll(
    dataSourceId: string,
    body: { filter?: unknown; sorts?: unknown } = {},
  ): Promise<NotionPage[]> {
    const pages: NotionPage[] = [];
    let cursor: string | undefined;
    do {
      const res = await this.#request<NotionQueryResponse>('POST', `/data_sources/${dataSourceId}/query`, {
        ...body,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      pages.push(...res.results);
      cursor = res.has_more && res.next_cursor ? res.next_cursor : undefined;
    } while (cursor);
    return pages;
  }

  async getDataSource(dataSourceId: string): Promise<NotionDataSource> {
    return this.#request('GET', `/data_sources/${dataSourceId}`);
  }

  async updateDataSourceSchema(dataSourceId: string, properties: Record<string, unknown>): Promise<NotionDataSource> {
    return this.#request('PATCH', `/data_sources/${dataSourceId}`, { properties });
  }

  async getDatabase(databaseId: string): Promise<NotionDatabase> {
    return this.#request('GET', `/databases/${databaseId}`);
  }

  async createDatabase(parentPageId: string, title: string, properties: Record<string, unknown>): Promise<NotionDatabase> {
    return this.#request('POST', '/databases', {
      parent: { type: 'page_id', page_id: parentPageId },
      title: [{ type: 'text', text: { content: title } }],
      initial_data_source: { properties },
    });
  }

  /** Searches everything shared with the integration for a database matching `title` exactly. */
  async findDatabaseByTitle(title: string): Promise<NotionDatabase | null> {
    const res = await this.#request<NotionSearchResponse>('POST', '/search', {
      query: title,
      filter: { property: 'object', value: 'database' },
    });
    const match = res.results.find((r) => {
      const t = (r as { title?: { plain_text: string }[] }).title;
      return t?.[0]?.plain_text === title;
    });
    return match ? this.getDatabase(match.id) : null;
  }

  async getPage(pageId: string): Promise<NotionPage> {
    return this.#request('GET', `/pages/${pageId}`);
  }

  async updatePageProperties(pageId: string, properties: Record<string, unknown>): Promise<NotionPage> {
    return this.#request('PATCH', `/pages/${pageId}`, { properties });
  }

  /** Notion has no hard delete via the API — archiving is the closest equivalent and is reversible from the UI. */
  async archivePage(pageId: string): Promise<NotionPage> {
    return this.#request('PATCH', `/pages/${pageId}`, { archived: true });
  }

  async createPage(parent: { data_source_id: string } | { page_id: string }, properties: Record<string, unknown>): Promise<NotionPage> {
    return this.#request('POST', '/pages', { parent, properties });
  }

  async me(): Promise<unknown> {
    return this.#request('GET', '/users/me');
  }
}
