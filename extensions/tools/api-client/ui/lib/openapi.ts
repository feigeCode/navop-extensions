import { parse as parseYaml } from "yaml";
import {
  HTTP_METHODS,
  createDraft,
  keyValue,
  type AuthConfig,
  type HttpMethod,
  type KeyValue,
  type RawLanguage,
  type RequestDraft,
} from "./model";

export type OpenApiOperation = {
  id: string;
  method: HttpMethod;
  name: string;
  path: string;
  tag: string;
  draft: RequestDraft;
};

export type OpenApiDocument = {
  title: string;
  kind: "openapi3" | "swagger2";
  servers: string[];
  operations: OpenApiOperation[];
  warnings: string[];
};

type JsonObject = Record<string, unknown>;

const METHODS = new Set<string>(HTTP_METHODS);

function object(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function resolve(root: JsonObject, value: unknown): unknown {
  let current = value;
  for (let depth = 0; depth < 32; depth += 1) {
    const holder = object(current);
    const reference = holder.$ref;
    if (typeof reference !== "string" || !reference.startsWith("#")) return current;
    const pointer = reference.slice(1);
    if (!pointer.startsWith("/")) return current;
    try {
      current = pointer.slice(1).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
        .reduce<unknown>((parent, key) => object(parent)[key], root);
    } catch {
      return current;
    }
  }
  return current;
}

function parseDocument(source: string): JsonObject {
  const trimmed = source.trim();
  if (!trimmed) throw new Error("请先选择或粘贴 Swagger / OpenAPI 文档。");
  try {
    return object(JSON.parse(trimmed));
  } catch {
    try {
      return object(parseYaml(trimmed));
    } catch {
      throw new Error("文档不是有效的 JSON 或 YAML，请检查内容。");
    }
  }
}

function pathTemplate(path: string): string {
  return path.replace(/\{([^{}]+)\}/g, (_match, name: string) => `{{${name}}}`);
}

function serverUrl(value: unknown): string {
  return text(value).trim().replace(/\/+$/, "");
}

function swaggerServer(root: JsonObject): string {
  const host = text(root.host).trim();
  if (!host) return "";
  const scheme = array(root.schemes).find((item) => item === "https" || item === "http") ?? "https";
  return serverUrl(`${scheme}://${host}${text(root.basePath)}`);
}

function openapiServers(root: JsonObject): string[] {
  return array(root.servers).flatMap((entry) => {
    const server = serverUrl(object(entry).url);
    return server ? [server] : [];
  });
}

function parameterValue(parameter: JsonObject): string {
  const schema = object(parameter.schema);
  for (const candidate of [parameter.example, schema.example, parameter.default, schema.default, parameter["x-example"]]) {
    if (candidate !== undefined) return valueText(candidate);
  }
  return "";
}

function combinedParameters(root: JsonObject, pathItem: JsonObject, operation: JsonObject): JsonObject[] {
  const combined = new Map<string, JsonObject>();
  for (const item of [...array(pathItem.parameters), ...array(operation.parameters)]) {
    const parameter = object(resolve(root, item));
    const key = `${text(parameter.in)}:${text(parameter.name)}`;
    if (text(parameter.name)) combined.set(key, parameter);
  }
  return [...combined.values()];
}

function applyParameters(draft: RequestDraft, parameters: JsonObject[], root: JsonObject, warnings: string[], swaggerConsumes: string[] = []): void {
  for (const parameter of parameters) {
    const name = text(parameter.name);
    if (!name) continue;
    const location = text(parameter.in);
    const value = parameterValue(parameter);
    if (location === "body") {
      const media = swaggerConsumes[0] || "application/json";
      applyRawBody(draft, root, object(parameter.schema), text(media) || "application/json", warnings);
      continue;
    }
    if (location === "formData") {
      draft.bodyType = swaggerConsumes.some((value) => value.toLowerCase().split(";")[0].trim() === "application/x-www-form-urlencoded") ? "urlencoded" : "form-data";
      if (text(parameter.type) === "file") {
        warnings.push(`已跳过文件字段 ${name}：当前版本仅支持文本表单。`);
        continue;
      }
      draft.bodyRows.push(keyValue(name, value));
      continue;
    }
    if (location === "path") {
      if (!draft.variables.some((row) => row.key === name)) draft.variables.push(keyValue(name, value));
      continue;
    }
    if (location === "query") draft.params.push(keyValue(name, value));
    else if (location === "header") draft.headers.push(keyValue(name, value));
    else if (location === "cookie") draft.headers.push(keyValue("Cookie", `${name}=${value}`));
  }
}

function operationConsumes(root: JsonObject, operation: JsonObject): string[] {
  const values = [...array(operation.consumes), ...array(root.consumes)];
  return values.length > 0 ? values.map(text).filter(Boolean) : ["application/json"];
}

function rawLanguage(contentType: string): RawLanguage {
  const value = contentType.toLowerCase();
  if (value.includes("xml")) return "xml";
  if (value.includes("html")) return "html";
  if (value.includes("javascript")) return "javascript";
  if (value.includes("json")) return "json";
  return "text";
}

function schemaExample(root: JsonObject, value: unknown, depth = 0): unknown {
  if (depth > 8) return null;
  if (typeof value === "boolean") return value ? {} : null;
  const schema = object(resolve(root, value));
  for (const candidate of [schema.example, schema.default, schema.const, array(schema.enum)[0]]) {
    if (candidate !== undefined) return candidate;
  }
  for (const keyword of ["oneOf", "anyOf"]) {
    const first = array(schema[keyword])[0];
    if (first !== undefined) return schemaExample(root, first, depth + 1);
  }
  if (Array.isArray(schema.allOf)) {
    return Object.fromEntries(array(schema.allOf).flatMap((part) => {
      const example = schemaExample(root, part, depth + 1);
      return example !== null && typeof example === "object" && !Array.isArray(example) ? Object.entries(example as JsonObject) : [];
    }));
  }
  const type = text(schema.type);
  if (type === "object" || schema.properties !== undefined || schema.additionalProperties !== undefined) {
    return Object.fromEntries(Object.entries(object(schema.properties)).map(([key, property]) => [key, schemaExample(root, property, depth + 1)]));
  }
  if (type === "array") return [schemaExample(root, schema.items, depth + 1)];
  if (type === "boolean") return true;
  if (type === "number" || type === "integer") return 0;
  if (type === "null") return null;
  const format = text(schema.format);
  if (format === "date-time") return "2026-01-01T00:00:00Z";
  if (format === "date") return "2026-01-01";
  if (format === "uuid") return "00000000-0000-0000-0000-000000000000";
  if (format === "email") return "user@example.com";
  if (format === "uri" || format === "url") return "https://example.com";
  if (format === "ipv4") return "127.0.0.1";
  if (format === "ipv6") return "::1";
  return "string";
}

function exampleText(root: JsonObject, media: JsonObject, language: RawLanguage): string {
  const schema = object(media.schema);
  let example = media.example ?? schema.example;
  if (example === undefined) {
    const named = Object.values(object(media.examples)).map(object).find((entry) => entry.value !== undefined);
    example = named?.value;
  }
  if (example === undefined) example = schemaExample(root, schema);
  if (language === "json") {
    if (typeof example === "string" && /^[\[{]/.test(example.trim())) {
      try {
        return JSON.stringify(JSON.parse(example), null, 2);
      } catch {
        // 按普通字符串示例处理。
      }
    }
    return JSON.stringify(example, null, 2);
  }
  return valueText(example);
}

function applyRawBody(draft: RequestDraft, root: JsonObject, media: JsonObject, contentType: string, _warnings: string[]): void {
  draft.bodyType = "raw";
  draft.rawLanguage = rawLanguage(contentType);
  draft.rawBody = exampleText(root, media, draft.rawLanguage);
}

function applyOpenApiBody(draft: RequestDraft, root: JsonObject, operation: JsonObject, warnings: string[]): void {
  const content = object(object(resolve(root, operation.requestBody)).content);
  const entries = Object.entries(content);
  if (entries.length === 0) return;
  const preferred = ["application/json", "application/x-www-form-urlencoded", "multipart/form-data"];
  const selected = preferred.map((target) => entries.find(([key]) => key.toLowerCase().split(";")[0].trim() === target) ?? null).find(Boolean)
    ?? entries[0];
  if (!selected) return;
  const [contentType, value] = selected;
  const media = object(value);
  if (contentType.toLowerCase().split(";")[0].trim() === "application/x-www-form-urlencoded"
    || contentType.toLowerCase().split(";")[0].trim() === "multipart/form-data") {
    draft.bodyType = contentType.toLowerCase().split(";")[0].trim() === "multipart/form-data" ? "form-data" : "urlencoded";
    const formSchema = object(resolve(root, media.schema));
    for (const [name, property] of Object.entries(object(formSchema.properties))) {
      const schema = object(property);
      if (schema.format === "binary" || schema.type === "file") {
        warnings.push(`已跳过文件字段 ${name}：当前版本仅支持文本表单。`);
      } else {
        draft.bodyRows.push(keyValue(name, valueText(schema.example ?? schema.default)));
      }
    }
    return;
  }
  applyRawBody(draft, root, media, contentType, warnings);
}

function applyAuth(draft: RequestDraft, root: JsonObject, operation: JsonObject, kind: OpenApiDocument["kind"], warnings: string[]): void {
  const requirements = operation.security ?? root.security;
  const requirement = object(array(requirements)[0]);
  const name = Object.keys(requirement)[0];
  if (!name) return;
  const definitions = kind === "openapi3" ? object(root.components) : root;
  const schemes = kind === "openapi3" ? object(definitions.securitySchemes) : object(definitions.securityDefinitions);
  const scheme = object(resolve(root, schemes[name]));
  const type = text(scheme.type).toLowerCase();
  const httpScheme = text(scheme.scheme).toLowerCase();
  const variable = (key: string, value = "") => {
    if (!draft.variables.some((row) => row.key === key)) draft.variables.push(keyValue(key, value));
  };
  const bearer = () => {
    draft.auth = { ...draft.auth, type: "bearer", token: "{{bearer_token}}" };
    variable("bearer_token");
  };
  const basic = () => {
    draft.auth = { ...draft.auth, type: "basic", username: "{{username}}", password: "{{password}}" };
    variable("username");
    variable("password");
  };
  const apiKey = () => {
    draft.auth = {
      ...draft.auth,
      type: "api-key",
      key: text(scheme.name) || "X-API-Key",
      value: "{{api_key}}",
      addTo: text(scheme.in) === "query" ? "query" : "header",
    };
    variable("api_key");
  };
  if (kind === "openapi3" && type === "http" && httpScheme === "bearer") bearer();
  else if ((kind === "openapi3" && type === "http" && httpScheme === "basic") || (kind === "swagger2" && type === "basic")) basic();
  else if (kind === "swagger2" && type === "apikey" && text(scheme.in) === "header" && text(scheme.name).toLowerCase() === "authorization") bearer();
  else if (type === "apikey") apiKey();
  else warnings.push(`安全方案 ${name} 暂不支持自动导入，请手动配置鉴权。`);
}

function importOperation(
  root: JsonObject,
  path: string,
  pathItemValue: unknown,
  method: string,
  operationValue: unknown,
  index: number,
  kind: OpenApiDocument["kind"],
  hasServer: boolean,
  warnings: string[],
): OpenApiOperation | null {
  if (!METHODS.has(method.toUpperCase())) return null;
  const pathItem = object(pathItemValue);
  const operation = object(operationValue);
  const upperMethod = method.toUpperCase() as HttpMethod;
  const draft = createDraft();
  draft.method = upperMethod;
  draft.name = text(operation.summary) || text(operation.operationId) || `${upperMethod} ${path}`;
  draft.url = `${hasServer ? "{{baseUrl}}" : ""}${pathTemplate(path)}`;
  applyParameters(draft, combinedParameters(root, pathItem, operation), root, warnings, kind === "swagger2" ? operationConsumes(root, operation) : []);
  if (kind === "openapi3") applyOpenApiBody(draft, root, operation, warnings);
  applyAuth(draft, root, operation, kind, warnings);
  return {
    id: `operation-${index}`,
    method: upperMethod,
    name: draft.name,
    path,
    tag: array(operation.tags).map(text).find(Boolean) ?? "默认分组",
    draft,
  };
}

export function parseOpenApi(source: string): OpenApiDocument {
  const root = parseDocument(source);
  const kind: OpenApiDocument["kind"] | null = String(root.openapi ?? "").startsWith("3")
    ? "openapi3"
    : String(root.swagger ?? "").startsWith("2")
      ? "swagger2"
      : null;
  if (!kind) throw new Error("仅支持 Swagger 2.0 和 OpenAPI 3.x 文档。");
  const warnings: string[] = [];
  const servers = kind === "openapi3" ? openapiServers(root) : [swaggerServer(root)].filter(Boolean);
  const paths = object(root.paths);
  const operations: OpenApiOperation[] = [];
  let index = 0;
  for (const [path, pathValue] of Object.entries(paths)) {
    const pathItem = kind === "openapi3" ? object(resolve(root, pathValue)) : object(pathValue);
    for (const [method, operation] of Object.entries(pathItem)) {
      if (method === "trace") {
        warnings.push(`已跳过 ${path} 的 TRACE 操作：当前请求模型不支持。`);
        continue;
      }
      const imported = importOperation(root, path, pathItem, method, operation, index, kind, servers.length > 0, warnings);
      if (imported) {
        operations.push(imported);
        index += 1;
      }
    }
  }
  if (servers.length === 0) warnings.push("文档未提供 Server；导入后请补全请求 URL。");
  if (operations.length === 0) warnings.push("文档中没有可导入的 HTTP 操作。");
  return {
    title: text(object(root.info).title) || (kind === "openapi3" ? "OpenAPI 导入" : "Swagger 导入"),
    kind,
    servers,
    operations,
    warnings,
  };
}

export function draftForOperation(operation: OpenApiOperation, server = ""): RequestDraft {
  const draft = {
    ...operation.draft,
    params: operation.draft.params.map((row) => ({ ...row })),
    headers: operation.draft.headers.map((row) => ({ ...row })),
    bodyRows: operation.draft.bodyRows.map((row) => ({ ...row })),
    variables: operation.draft.variables.map((row) => ({ ...row })),
    auth: { ...operation.draft.auth } as AuthConfig,
  };
  if (server) {
    const base = draft.variables.find((row) => row.key === "baseUrl");
    if (base) base.value = server;
    else draft.variables.unshift(keyValue("baseUrl", server));
  }
  return draft;
}
