import {
  AUTH_TYPES,
  BODY_TYPES,
  RAW_LANGUAGES,
  type AuthConfig,
  type KeyValue,
  type RawLanguage,
  type RequestDraft,
  type ResponseHeader,
  type ResponseSnapshot,
} from "./model";
import { executeCurlRequest } from "./curl";
import { createResponseSnapshot } from "./response";

export type PreparedRequest = {
  method: string;
  url: string;
  headers: Array<[string, string]>;
  body: BodyInit | null;
  attachments: Array<{ key: string; file: File }>;
};

export function substitute(input: string, variables: KeyValue[]): string {
  const values = new Map(
    variables
      .filter((row) => row.enabled && row.key.trim().length > 0)
      .map((row) => [row.key.trim(), row.value]),
  );
  return input.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (original, key: string) => values.get(key) ?? original);
}

export function normalizeHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error("请输入请求 URL。");
  const normalized = trimmed.includes("://") ? trimmed : `http://${trimmed.replace(/^\/+/, "")}`;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error("URL 格式不正确，请输入例如 https://api.example.com/users。");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("当前版本只支持 HTTP/HTTPS URL。");
  }
  if (!url.hostname) throw new Error("URL 缺少主机名。");
  if (url.username || url.password) throw new Error("请使用 Auth 页签设置用户名和密码，不要把凭证写进 URL。");
  url.hash = "";
  return url;
}

function resolvedRows(rows: KeyValue[], variables: KeyValue[]): Array<[string, string]> {
  return rows
    .filter((row) => row.enabled && row.key.trim().length > 0)
    .map((row) => [
      substitute(row.key.trim(), variables),
      substitute(row.value, variables),
    ]);
}

function hasHeader(headers: Array<[string, string]>, name: string): boolean {
  return headers.some(([key]) => key.toLowerCase() === name.toLowerCase());
}

function addDefaultHeader(headers: Array<[string, string]>, name: string, value: string): void {
  if (!hasHeader(headers, name)) headers.push([name, value]);
}

function rawContentType(language: RawLanguage): string {
  switch (language) {
    case "json": return "application/json";
    case "xml": return "application/xml";
    case "html": return "text/html";
    case "javascript": return "application/javascript";
    case "text": return "text/plain";
  }
}

function applyAuth(url: URL, headers: Array<[string, string]>, auth: AuthConfig, variables: KeyValue[]): void {
  switch (auth.type) {
    case "none":
      return;
    case "bearer":
      if (auth.token.trim()) addDefaultHeader(headers, "Authorization", `Bearer ${substitute(auth.token, variables)}`);
      return;
    case "basic": {
      const credentials = `${substitute(auth.username, variables)}:${substitute(auth.password, variables)}`;
      addDefaultHeader(headers, "Authorization", `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`);
      return;
    }
    case "api-key": {
      const key = substitute(auth.key.trim(), variables);
      if (!key) return;
      const value = substitute(auth.value, variables);
      if (auth.addTo === "query") url.searchParams.append(key, value);
      else addDefaultHeader(headers, key, value);
      return;
    }
  }
}

function prepareBody(draft: RequestDraft, variables: KeyValue[], headers: Array<[string, string]>, attachments: Array<{ key: string; file: File }>): BodyInit | null {
  if (draft.bodyType === "none") return null;
  if (draft.method === "GET" || draft.method === "HEAD") {
    throw new Error(`${draft.method} 请求不能携带请求体，请改用其他方法或将 Body 设为 none。`);
  }
  switch (draft.bodyType) {
    case "raw": {
      const body = substitute(draft.rawBody, variables);
      if (draft.rawLanguage === "json" && body.trim()) {
        try {
          JSON.parse(body);
        } catch (error) {
          throw new Error(`JSON 请求体格式不正确：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      addDefaultHeader(headers, "Content-Type", rawContentType(draft.rawLanguage));
      return body;
    }
    case "urlencoded": {
      const params = new URLSearchParams();
      for (const [key, value] of resolvedRows(draft.bodyRows, variables)) params.append(key, value);
      addDefaultHeader(headers, "Content-Type", "application/x-www-form-urlencoded");
      return params;
    }
    case "form-data": {
      const form = new FormData();
      for (const [key, value] of resolvedRows(draft.bodyRows.filter((row) => row.fieldType !== "file"), variables)) form.append(key, value);
      for (const { key, file } of attachments) form.append(key, file, file.name);
      return form;
    }
  }
}

function resolvedFiles(draft: RequestDraft, variables: KeyValue[], attachments: ReadonlyMap<string, File>): Array<{ key: string; file: File }> {
  if (draft.bodyType !== "form-data") return [];
  return draft.bodyRows
    .filter((row) => row.enabled && row.fieldType === "file" && row.key.trim().length > 0)
    .map((row) => {
      const key = substitute(row.key.trim(), variables);
      const file = attachments.get(row.id);
      if (!file) throw new Error(`请选择文件字段 ${key} 的附件。`);
      return { key, file };
    });
}

export function prepareRequest(draft: RequestDraft, attachments: ReadonlyMap<string, File> = new Map()): PreparedRequest {
  const variables = draft.variables.map((row) => ({ ...row, value: substitute(row.value, draft.variables) }));
  const url = normalizeHttpUrl(substitute(draft.url, variables));
  for (const [key, value] of resolvedRows(draft.params, variables)) url.searchParams.append(key, value);
  const headers = resolvedRows(draft.headers, variables);
  applyAuth(url, headers, draft.auth, variables);
  const files = resolvedFiles(draft, variables, attachments);
  const body = prepareBody(draft, variables, headers, files);
  return { method: draft.method, url: url.toString(), headers, body, attachments: files };
}

function responseHeaders(response: Response): ResponseHeader[] {
  const headers: ResponseHeader[] = [];
  response.headers.forEach((value, key) => headers.push({ key, value }));
  return headers;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function executeRequest(
  draft: RequestDraft,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  attachments: ReadonlyMap<string, File> = new Map(),
): Promise<ResponseSnapshot> {
  const prepared = prepareRequest(draft, attachments);
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1_000, draft.timeoutMs));
  const started = performance.now();
  try {
    const response = await fetcher(prepared.url, {
      method: prepared.method,
      headers: prepared.headers,
      body: prepared.body,
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") ?? "";
    return createResponseSnapshot({
      status: response.status,
      statusText: response.statusText,
      timeMs: performance.now() - started,
      size: bytes.byteLength,
      url: response.url || prepared.url,
      headers: responseHeaders(response),
      cookies: response.headers.getSetCookie(),
      rawBody: bytes.toString("utf8"),
      contentType,
    });
  } catch (error) {
    if (timedOut) throw new Error(`请求超过 ${Math.round(draft.timeoutMs / 1000)} 秒，已自动取消。`);
    if (signal?.aborted) throw new Error("请求已取消。");
    if ((error as { code?: unknown } | null)?.code === "ERR_ACCESS_DENIED") {
      return await executeCurlRequest(prepared, { timeoutMs: draft.timeoutMs, signal: controller.signal });
    }
    throw new Error(`请求失败：${errorMessage(error)}`);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export function isKnownBodyType(value: string): value is RequestDraft["bodyType"] {
  return (BODY_TYPES as readonly string[]).includes(value);
}

export function isKnownRawLanguage(value: string): value is RawLanguage {
  return (RAW_LANGUAGES as readonly string[]).includes(value);
}

export function isKnownAuthType(value: string): value is AuthConfig["type"] {
  return (AUTH_TYPES as readonly string[]).includes(value);
}
