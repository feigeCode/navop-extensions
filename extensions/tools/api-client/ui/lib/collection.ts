import {
  HTTP_METHODS,
  createDraft,
  createId,
  keyValue,
  type AuthConfig,
  type BodyType,
  type HttpMethod,
  type KeyValue,
  type RawLanguage,
  type SavedRequest,
} from "./model";
import { normalizeDraft } from "./storage";

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_KIND = "navop-api-client";

export type ImportSource = "backup" | "postman";

export type ImportResult = {
  requests: SavedRequest[];
  source: ImportSource;
  warnings: string[];
};

type ParseState = {
  requests: SavedRequest[];
  warnings: string[];
  index: number;
};

type ParsedBody = {
  bodyType: BodyType;
  rawLanguage: RawLanguage;
  rawBody: string;
  bodyRows: KeyValue[];
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function isIsoTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

export function createBackup(saved: SavedRequest[]): string {
  return JSON.stringify(
    {
      schema_version: BACKUP_SCHEMA_VERSION,
      kind: BACKUP_KIND,
      exportedAt: new Date().toISOString(),
      requests: saved,
    },
    null,
    2,
  );
}

function parseBackup(root: Record<string, unknown>): SavedRequest[] {
  if (root.kind !== BACKUP_KIND) {
    throw new Error(`备份文件 kind 字段必须为 ${BACKUP_KIND}。`);
  }
  if (root.schema_version !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`不支持的备份文件 schema_version，仅支持 ${BACKUP_SCHEMA_VERSION}。`);
  }
  if (typeof root.exportedAt !== "string" || !isIsoTimestamp(root.exportedAt)) {
    throw new Error("备份文件 exportedAt 必须是合法的 ISO 时间字符串。");
  }
  if (!Array.isArray(root.requests)) {
    throw new Error("备份文件 requests 必须是数组。");
  }
  return root.requests.map((item, index) => {
    const position = index + 1;
    const saved = asObject(item);
    if (!saved) throw new Error(`备份文件第 ${position} 个请求必须是对象。`);
    if (typeof saved.id !== "string" || !saved.id.trim()) {
      throw new Error(`备份文件第 ${position} 个请求缺少有效的 id。`);
    }
    if (typeof saved.updatedAt !== "number" || !Number.isFinite(saved.updatedAt) || saved.updatedAt < 0) {
      throw new Error(`备份文件第 ${position} 个请求的 updatedAt 必须是非负数字。`);
    }
    if (!asObject(saved.draft)) {
      throw new Error(`备份文件第 ${position} 个请求缺少有效的 draft 对象。`);
    }
    return {
      id: saved.id,
      updatedAt: saved.updatedAt,
      draft: normalizeDraft(saved.draft),
    };
  });
}

function isPostmanV2Schema(schema: string): boolean {
  return /^https?:\/\/schema\.getpostman\.com\/json\/collection\/v2\.[01]\.\d+\/collection\.json\/?$/i
    .test(schema.trim());
}

function joinStringParts(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .filter((part): part is string => typeof part === "string")
    .join(".");
}

function buildPostmanUrl(url: Record<string, unknown>): string {
  const raw = typeof url.raw === "string" ? url.raw.trim() : "";
  if (raw) return raw;
  const protocol = typeof url.protocol === "string" ? url.protocol.replace(/:$/, "") : "";
  const host = joinStringParts(url.host);
  if (!host) return "";
  const port = typeof url.port === "string" ? url.port : "";
  const pathValue = typeof url.path === "string"
    ? url.path
    : Array.isArray(url.path)
      ? url.path
        .filter((part): part is string => typeof part === "string")
        .map((part) => part.replace(/^\/+/, ""))
        .join("/")
      : "";
  const path = pathValue ? `/${pathValue.replace(/^\/+/, "")}` : "";
  return `${protocol || "http"}://${host}${port ? `:${port}` : ""}${path}`;
}

function isHttpUrl(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  if (!value) return false;
  if (value === "http://" || value === "https://") return false;
  if (value.startsWith("http://") || value.startsWith("https://")) return true;
  if (/^[a-z][a-z0-9+.-]*:/.test(value)) return false;
  return true;
}

function splitUrl(raw: string): { baseUrl: string; queryString: string } {
  const hashIndex = raw.indexOf("#");
  const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const queryIndex = withoutHash.indexOf("?");
  if (queryIndex < 0) return { baseUrl: withoutHash, queryString: "" };
  return {
    baseUrl: withoutHash.slice(0, queryIndex),
    queryString: withoutHash.slice(queryIndex + 1),
  };
}

function parseQueryRows(
  queryString: string,
  queryInput: unknown,
  label: string,
  warnings: string[],
): KeyValue[] {
  const params: KeyValue[] = [];
  if (queryString) {
    for (const [key, value] of new URLSearchParams(queryString)) {
      params.push(keyValue(key, value));
    }
  }
  if (queryInput === undefined || queryInput === null) return params;
  if (!Array.isArray(queryInput)) {
    warnings.push(`${label} 的 URL query 不是数组，已忽略。`);
    return params;
  }
  queryInput.forEach((raw, index) => {
    const entry = asObject(raw);
    if (!entry) {
      warnings.push(`${label} 的第 ${index + 1} 个 query 参数格式无效，已跳过。`);
      return;
    }
    if (typeof entry.key !== "string") {
      warnings.push(`${label} 的第 ${index + 1} 个 query 参数缺少 key，已跳过。`);
      return;
    }
    const key = entry.key;
    const value = asText(entry.value);
    const enabled = entry.disabled !== true;
    const existing = params.find((row) => row.key === key);
    if (existing) {
      // raw URL 中已有的参数优先，同时保留 query 数组中的禁用标记。
      if (existing.value === value && !enabled) existing.enabled = false;
      return;
    }
    params.push({ ...keyValue(key, value), id: createId(), enabled });
  });
  return params;
}

function parsePostmanHeaders(value: unknown, label: string, warnings: string[]): KeyValue[] {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") {
    const rows: KeyValue[] = [];
    value.split(/\r?\n/).forEach((line) => {
      if (!line.trim()) return;
      const separator = line.indexOf(":");
      if (separator <= 0) {
        warnings.push(`${label} 的 header 行格式无效，已跳过：${line.trim()}`);
        return;
      }
      rows.push({
        ...keyValue(line.slice(0, separator).trim(), line.slice(separator + 1).trim()),
        id: createId(),
        enabled: true,
      });
    });
    return rows;
  }
  if (!Array.isArray(value)) {
    warnings.push(`${label} 的 header 不是数组，已忽略。`);
    return [];
  }
  const headers: KeyValue[] = [];
  value.forEach((raw, index) => {
    const entry = asObject(raw);
    if (!entry) {
      warnings.push(`${label} 的第 ${index + 1} 个 header 格式无效，已跳过。`);
      return;
    }
    if (typeof entry.key !== "string") {
      warnings.push(`${label} 的第 ${index + 1} 个 header 缺少 key，已跳过。`);
      return;
    }
    const key = entry.key;
    const headerValue = asText(entry.value);
    if (!key.trim() && !headerValue.trim()) return;
    if (!key.trim()) {
      warnings.push(`${label} 的第 ${index + 1} 个 header 缺少 key，已跳过。`);
      return;
    }
    headers.push({
      ...keyValue(key, headerValue),
      id: createId(),
      enabled: entry.disabled !== true,
    });
  });
  return headers;
}

function resolveRawLanguage(
  options: unknown,
  headers: KeyValue[],
  label: string,
  warnings: string[],
): RawLanguage {
  const optionRow = asObject(options);
  const rawOptions = asObject(optionRow?.raw);
  const language = typeof rawOptions?.language === "string"
    ? rawOptions.language.trim().toLowerCase()
    : "";
  const aliases: Record<string, RawLanguage> = {
    json: "json",
    xml: "xml",
    text: "text",
    html: "html",
    javascript: "javascript",
    js: "javascript",
  };
  if (language) {
    if (aliases[language]) return aliases[language];
    warnings.push(`${label} 的 raw 语言「${language}」暂不支持，已按 json 处理。`);
    return "json";
  }
  const contentType = headers
    .find((row) => row.key.trim().toLowerCase() === "content-type")
    ?.value.toLowerCase() ?? "";
  if (contentType.includes("json")) return "json";
  if (contentType.includes("xml")) return "xml";
  if (contentType.includes("html")) return "html";
  if (contentType.includes("javascript")) return "javascript";
  if (contentType.includes("text/plain")) return "text";
  return "json";
}

function parseBodyRows(
  value: unknown,
  label: string,
  warnings: string[],
  formData: boolean,
): KeyValue[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    warnings.push(`${label} 不是数组，已忽略。`);
    return [];
  }
  const rows: KeyValue[] = [];
  value.forEach((raw, index) => {
    const entry = asObject(raw);
    if (!entry) {
      warnings.push(`${label} 的第 ${index + 1} 项格式无效，已跳过。`);
      return;
    }
    if (typeof entry.key !== "string") {
      warnings.push(`${label} 的第 ${index + 1} 项缺少 key，已跳过。`);
      return;
    }
    const isFile = formData && typeof entry.type === "string" && entry.type.toLowerCase() === "file";
    let rowValue = asText(entry.value);
    if (isFile) {
      if (!rowValue) {
        if (typeof entry.src === "string") rowValue = entry.src;
        else if (Array.isArray(entry.src)) {
          rowValue = entry.src.find((part): part is string => typeof part === "string") ?? "";
        }
      }
      warnings.push(`${label} 的字段「${entry.key}」是文件类型，已保留路径文本，发送前请重新选择附件。`);
    }
    rows.push({
      ...keyValue(entry.key, rowValue),
      id: createId(),
      enabled: entry.disabled !== true,
      fieldType: isFile ? "file" : "text",
      fileName: isFile ? rowValue.split(/[\\/]/).pop() ?? "" : "",
      fileSize: 0,
    });
  });
  return rows;
}

function parsePostmanBody(
  value: unknown,
  headers: KeyValue[],
  label: string,
  warnings: string[],
): ParsedBody {
  const fallback: ParsedBody = {
    bodyType: "none",
    rawLanguage: "json",
    rawBody: "",
    bodyRows: [],
  };
  if (value === undefined || value === null) return fallback;
  const body = asObject(value);
  if (!body) {
    warnings.push(`${label} 的 body 格式无效，已忽略。`);
    return fallback;
  }
  const mode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "";
  if (!mode || mode === "none") return fallback;
  switch (mode) {
    case "raw": {
      if (body.raw !== undefined && typeof body.raw !== "string") {
        warnings.push(`${label} 的 raw 请求体不是字符串，已按空字符串处理。`);
      }
      const rawBody = typeof body.raw === "string" ? body.raw : "";
      return {
        bodyType: "raw",
        rawLanguage: resolveRawLanguage(body.options, headers, label, warnings),
        rawBody,
        bodyRows: [],
      };
    }
    case "urlencoded":
      return {
        bodyType: "urlencoded",
        rawLanguage: "json",
        rawBody: "",
        bodyRows: parseBodyRows(body.urlencoded, `${label} 的 urlencoded 请求体`, warnings, false),
      };
    case "formdata":
      return {
        bodyType: "form-data",
        rawLanguage: "json",
        rawBody: "",
        bodyRows: parseBodyRows(body.formdata, `${label} 的 formdata 请求体`, warnings, true),
      };
    default:
      warnings.push(`${label} 使用了暂不支持的 body 模式「${mode}」，已忽略请求体。`);
      return fallback;
  }
}

function collectAuthFields(value: unknown): Record<string, string> {
  const fields: Record<string, string> = {};
  if (Array.isArray(value)) {
    for (const raw of value) {
      const entry = asObject(raw);
      if (!entry || typeof entry.key !== "string") continue;
      fields[entry.key] = asText(entry.value);
    }
    return fields;
  }
  const map = asObject(value);
  if (map) {
    for (const [key, raw] of Object.entries(map)) {
      fields[key] = asText(raw);
    }
  }
  return fields;
}

function parsePostmanAuth(value: unknown, label: string, warnings: string[]): AuthConfig {
  const auth: AuthConfig = {
    type: "none",
    token: "",
    username: "",
    password: "",
    key: "",
    value: "",
    addTo: "header",
  };
  if (value === undefined || value === null) return auth;
  const source = asObject(value);
  if (!source) {
    warnings.push(`${label} 的 auth 格式无效，已忽略认证。`);
    return auth;
  }
  const rawType = typeof source.type === "string" ? source.type.trim() : "";
  const type = rawType.toLowerCase();
  if (!type || type === "none" || type === "noauth") return auth;
  const fields = collectAuthFields(source[type] ?? (rawType ? source[rawType] : undefined));
  switch (type) {
    case "bearer":
      auth.type = "bearer";
      auth.token = fields.token ?? "";
      return auth;
    case "basic":
      auth.type = "basic";
      auth.username = fields.username ?? "";
      auth.password = fields.password ?? "";
      return auth;
    case "apikey":
    case "api-key": {
      auth.type = "api-key";
      auth.key = fields.key ?? "";
      auth.value = fields.value ?? "";
      const location = (fields.in ?? "").trim().toLowerCase();
      if (location === "query") {
        auth.addTo = "query";
      } else {
        if (location && location !== "header") {
          warnings.push(`${label} 的 api-key 位置「${location}」不受支持，已放入 header。`);
        }
        auth.addTo = "header";
      }
      return auth;
    }
    default:
      warnings.push(`${label} 使用了不支持的认证类型「${rawType}」，已忽略认证。`);
      return auth;
  }
}

function parsePostmanItem(
  itemName: string,
  label: string,
  requestValue: unknown,
  warnings: string[],
): SavedRequest | null {
  let method: HttpMethod = "GET";
  let rawUrl = "";
  let headersInput: unknown;
  let bodyInput: unknown;
  let authInput: unknown;
  let queryInput: unknown;

  if (typeof requestValue === "string") {
    rawUrl = requestValue;
  } else {
    const request = asObject(requestValue);
    if (!request) {
      warnings.push(`已跳过${label}：request 必须是字符串或对象。`);
      return null;
    }
    const methodValue = request.method;
    if (typeof methodValue === "string" && methodValue.trim()) {
      const upper = methodValue.trim().toUpperCase();
      if ((HTTP_METHODS as readonly string[]).includes(upper)) {
        method = upper as HttpMethod;
      } else {
        warnings.push(`${label} 使用了不支持的请求方法「${methodValue}」，已改用 GET。`);
      }
    } else if (methodValue !== undefined && methodValue !== null && typeof methodValue !== "string") {
      warnings.push(`${label} 的请求方法不是字符串，已改用 GET。`);
    }
    const urlValue = request.url;
    if (typeof urlValue === "string") {
      rawUrl = urlValue;
    } else {
      const urlObject = asObject(urlValue);
      if (urlObject) {
        rawUrl = buildPostmanUrl(urlObject);
        queryInput = urlObject.query;
      } else if (urlValue !== undefined && urlValue !== null) {
        warnings.push(`已跳过${label}：URL 格式无效。`);
        return null;
      }
    }
    headersInput = request.header;
    bodyInput = request.body;
    authInput = request.auth;
  }

  const fullUrl = rawUrl.trim();
  if (!fullUrl) {
    warnings.push(`已跳过${label}：缺少请求 URL。`);
    return null;
  }
  if (!isHttpUrl(fullUrl)) {
    warnings.push(`已跳过${label}：URL 不是 HTTP/HTTPS（${fullUrl}）。`);
    return null;
  }
  const { baseUrl, queryString } = splitUrl(fullUrl);
  if (!baseUrl.trim() || baseUrl.trim() === "http://" || baseUrl.trim() === "https://") {
    warnings.push(`已跳过${label}：URL 缺少主机名。`);
    return null;
  }

  const draft = createDraft();
  draft.name = itemName || `${method} ${fullUrl}`;
  draft.method = method;
  draft.url = baseUrl;
  draft.params = parseQueryRows(queryString, queryInput, label, warnings);
  draft.headers = parsePostmanHeaders(headersInput, label, warnings);
  const body = parsePostmanBody(bodyInput, draft.headers, label, warnings);
  draft.bodyType = body.bodyType;
  draft.rawLanguage = body.rawLanguage;
  draft.rawBody = body.rawBody;
  draft.bodyRows = body.bodyRows;
  draft.auth = parsePostmanAuth(authInput, label, warnings);

  return {
    id: createId(),
    updatedAt: Date.now(),
    draft,
  };
}

function collectPostmanItems(items: unknown[], state: ParseState, depth: number): void {
  if (depth > 64) {
    state.warnings.push("Postman 文件夹嵌套过深，已跳过剩余内容。");
    return;
  }
  for (const raw of items) {
    const item = asObject(raw);
    if (!item) {
      state.index += 1;
      state.warnings.push(`已跳过第 ${state.index} 个 Postman item：格式无效。`);
      continue;
    }
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const children = item.item;
    if (Array.isArray(children)) {
      collectPostmanItems(children, state, depth + 1);
    }
    if (!("request" in item) || item.request === undefined || item.request === null) {
      if (!Array.isArray(children)) {
        state.index += 1;
        state.warnings.push(`已跳过${name ? `「${name}」` : `第 ${state.index} 项`}：缺少 request。`);
      }
      continue;
    }
    state.index += 1;
    const label = name ? `「${name}」` : `第 ${state.index} 项`;
    const saved = parsePostmanItem(name, label, item.request, state.warnings);
    if (saved) state.requests.push(saved);
  }
}

function parsePostmanCollection(root: Record<string, unknown>): ImportResult {
  const info = asObject(root.info);
  if (!info) throw new Error("Postman Collection 缺少有效的 info 对象。");
  const warnings: string[] = [];
  if (info.name !== undefined && typeof info.name !== "string") {
    warnings.push("Postman Collection 的 info.name 不是字符串，已忽略。");
  }
  if (typeof info.schema === "string") {
    if (!isPostmanV2Schema(info.schema)) {
      throw new Error("不支持的 Postman Collection 版本：仅支持 v2.0 或 v2.1。");
    }
  } else if (info.schema !== undefined) {
    throw new Error("Postman Collection 的 info.schema 必须是字符串。");
  } else {
    warnings.push("Postman Collection 缺少 info.schema，已按 v2.x 解析。");
  }
  if (!Array.isArray(root.item)) {
    throw new Error("Postman Collection 缺少有效的 item 列表。");
  }
  const state: ParseState = { requests: [], warnings, index: 0 };
  collectPostmanItems(root.item, state, 0);
  return { requests: state.requests, source: "postman", warnings };
}

export function parseImport(text: string): ImportResult {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("导入失败：文件内容为空。");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("导入失败：文件不是有效的 JSON。");
  }
  const root = asObject(parsed);
  if (!root) {
    throw new Error("导入失败：文件内容必须是 JSON 对象。");
  }
  if ("kind" in root || "schema_version" in root) {
    return {
      requests: parseBackup(root),
      source: "backup",
      warnings: [],
    };
  }
  if ("info" in root || "item" in root) {
    return parsePostmanCollection(root);
  }
  throw new Error("导入失败：无法识别的文件格式，仅支持 Navop API Client 备份和 Postman Collection v2.0/v2.1。");
}
