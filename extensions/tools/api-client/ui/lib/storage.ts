import {
  AUTH_TYPES,
  BODY_TYPES,
  HTTP_METHODS,
  RAW_LANGUAGES,
  createDraft,
  createId,
  type AuthConfig,
  type HistoryEntry,
  type HttpMethod,
  type KeyValue,
  type RequestDraft,
  type ResponseSnapshot,
  type SavedRequest,
} from "./model";

export const SAVED_REQUESTS_KEY = "api-client.saved.v1";
export const HISTORY_KEY = "api-client.history.v1";
export const MAX_SAVED_REQUESTS = 100;
export const MAX_HISTORY = 50;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}

function rows(value: unknown): KeyValue[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).flatMap((item) => {
    const row = object(item);
    if (!row || typeof row.key !== "string" || typeof row.value !== "string") return [];
    return [{
      id: text(row.id) || createId(),
      key: row.key,
      value: row.value,
      enabled: typeof row.enabled === "boolean" ? row.enabled : true,
      fieldType: oneOf(row.fieldType, ["text", "file"] as const, "text"),
      fileName: text(row.fileName),
      fileSize: typeof row.fileSize === "number" && Number.isFinite(row.fileSize) ? Math.max(0, row.fileSize) : 0,
    }];
  });
}

function auth(value: unknown): AuthConfig {
  const source = object(value) ?? {};
  return {
    type: oneOf(source.type, AUTH_TYPES, "none"),
    token: text(source.token),
    username: text(source.username),
    password: text(source.password),
    key: text(source.key),
    value: text(source.value),
    addTo: oneOf(source.addTo, ["header", "query"] as const, "header"),
  };
}

export function normalizeDraft(value: unknown): RequestDraft {
  const source = object(value) ?? {};
  const fallback = createDraft();
  const timeout = typeof source.timeoutMs === "number" && Number.isFinite(source.timeoutMs)
    ? Math.min(120_000, Math.max(1_000, Math.round(source.timeoutMs)))
    : fallback.timeoutMs;
  return {
    name: text(source.name),
    method: oneOf(source.method, HTTP_METHODS, "GET"),
    url: text(source.url),
    params: rows(source.params),
    headers: rows(source.headers),
    bodyType: oneOf(source.bodyType, BODY_TYPES, "none"),
    rawLanguage: oneOf(source.rawLanguage, RAW_LANGUAGES, "json"),
    rawBody: text(source.rawBody),
    bodyRows: rows(source.bodyRows),
    auth: auth(source.auth),
    variables: rows(source.variables),
    timeoutMs: timeout,
  };
}

export function parseSavedRequests(json: string | null): SavedRequest[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.slice(0, MAX_SAVED_REQUESTS).flatMap((item) => {
      const saved = object(item);
      if (!saved || typeof saved.id !== "string" || !saved.id) return [];
      return [{
        id: saved.id,
        updatedAt: typeof saved.updatedAt === "number" ? saved.updatedAt : 0,
        draft: normalizeDraft(saved.draft),
      }];
    });
  } catch {
    return [];
  }
}

export function parseHistory(json: string | null): HistoryEntry[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.slice(0, MAX_HISTORY).flatMap((item) => {
      const entry = object(item);
      if (!entry || typeof entry.id !== "string" || typeof entry.url !== "string") return [];
      return [{
        id: entry.id,
        at: typeof entry.at === "number" ? entry.at : 0,
        method: oneOf(entry.method, HTTP_METHODS, "GET"),
        url: entry.url,
        status: typeof entry.status === "number" ? entry.status : 0,
        timeMs: typeof entry.timeMs === "number" ? entry.timeMs : 0,
        size: typeof entry.size === "number" ? entry.size : 0,
        ...(typeof entry.error === "string" ? { error: entry.error } : {}),
      }];
    });
  } catch {
    return [];
  }
}

export function historyEntry(
  draft: RequestDraft,
  result: ResponseSnapshot | null,
  error?: string,
): HistoryEntry {
  return {
    id: createId(),
    at: Date.now(),
    method: draft.method,
    url: draft.url,
    status: result?.status ?? 0,
    timeMs: result?.timeMs ?? 0,
    size: result?.size ?? 0,
    ...(error ? { error } : {}),
  };
}

export function prependHistory(entries: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...entries].slice(0, MAX_HISTORY);
}

export function draftFromHistory(entry: HistoryEntry): RequestDraft {
  return { ...createDraft(), method: entry.method as HttpMethod, url: entry.url };
}

export function requestDisplayName(draft: RequestDraft): string {
  if (draft.name.trim()) return draft.name.trim();
  if (draft.url.trim()) return `${draft.method} ${draft.url.trim()}`;
  return "未命名请求";
}

export function serialize<T>(value: T): string {
  return JSON.stringify(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
