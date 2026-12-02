import { createProblemResponse } from "./problem-details.js";

export interface IdempotencyRecord {
  status: number;
  headers: Array<[string, string]>;
  body: Uint8Array;
}

export interface IdempotencyStore {
  get(
    key: string,
  ): Promise<IdempotencyRecord | undefined> | IdempotencyRecord | undefined;
  acquireLock(key: string): Promise<boolean> | boolean;
  set(key: string, record: IdempotencyRecord, ttlMs?: number): Promise<void> | void;
  releaseLock(key: string): Promise<void> | void;
}

export interface InMemoryIdempotencyStoreOptions {
  ttlMs?: number | undefined;
  maxEntries?: number | undefined;
  now?: (() => number) | undefined;
}

interface StoredEntry {
  record: IdempotencyRecord;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 1000;
const NON_MUTATING_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, StoredEntry>();
  private readonly inFlight = new Set<string>();

  constructor(options: InMemoryIdempotencyStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  get(key: string): IdempotencyRecord | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.record;
  }

  acquireLock(key: string): boolean {
    if (this.inFlight.has(key)) {
      return false;
    }
    this.inFlight.add(key);
    return true;
  }

  set(key: string, record: IdempotencyRecord, ttlMs?: number): void {
    const now = this.now();
    for (const [existingKey, existingEntry] of this.entries) {
      if (existingEntry.expiresAt <= now) {
        this.entries.delete(existingKey);
      }
    }

    if (!this.entries.has(key) && this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    const effectiveTtl = ttlMs ?? this.ttlMs;
    this.entries.set(key, {
      record,
      expiresAt: now + effectiveTtl,
    });
  }

  releaseLock(key: string): void {
    this.inFlight.delete(key);
  }
}

export interface WithIdempotencyOptions {
  store?: IdempotencyStore | undefined;
  ttlMs?: number | undefined;
  traceId?: string | undefined;
}

const defaultStore = new InMemoryIdempotencyStore();

function buildReplayResponse(record: IdempotencyRecord): Response {
  const headers = new Headers(record.headers);
  headers.set("Idempotency-Replayed", "true");
  const body = new Uint8Array(record.body.byteLength);
  body.set(record.body);
  return new Response(body, {
    status: record.status,
    headers,
  });
}

export async function withIdempotency(
  request: Request,
  handler: () => Promise<Response> | Response,
  options: WithIdempotencyOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (NON_MUTATING_METHODS.has(method)) {
    return handler();
  }

  const rawKey = request.headers.get("Idempotency-Key");
  if (rawKey === null) {
    return handler();
  }

  const key = rawKey.trim();
  const traceId = options.traceId ?? request.headers.get("X-Trace-Id") ?? undefined;
  const pathname = new URL(request.url).pathname;

  if (key.length < 1 || key.length > 255) {
    return createProblemResponse({
      status: 400,
      title: "Invalid Idempotency-Key",
      detail: "Idempotency-Key header must be between 1 and 255 characters.",
      instance: pathname,
      retryable: false,
      traceId,
    });
  }

  const store = options.store ?? defaultStore;
  const scopedKey = `${method}:${pathname}:${key}`;

  const cached = await store.get(scopedKey);
  if (cached !== undefined) {
    return buildReplayResponse(cached);
  }

  const acquired = await store.acquireLock(scopedKey);
  if (!acquired) {
    return createProblemResponse({
      status: 409,
      title: "Idempotency conflict",
      detail: "A request with this Idempotency-Key is currently in progress.",
      instance: pathname,
      retryable: true,
      traceId,
    });
  }

  try {
    const response = await handler();
    if (response.status < 500) {
      const cloned = response.clone();
      const body = new Uint8Array(await cloned.arrayBuffer());
      const headers: Array<[string, string]> = [];
      cloned.headers.forEach((value, headerKey) => {
        headers.push([headerKey, value]);
      });
      await store.set(
        scopedKey,
        {
          status: cloned.status,
          headers,
          body,
        },
        options.ttlMs,
      );
    }
    return response;
  } finally {
    await store.releaseLock(scopedKey);
  }
}
