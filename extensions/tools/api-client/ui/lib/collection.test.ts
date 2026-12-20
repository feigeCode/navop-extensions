import { expect, test } from "nsh/test";
import { createBackup, parseImport } from "./collection";
import { createDraft, keyValue, type SavedRequest } from "./model";

function postmanCollection(
  items: unknown[],
  version = "2.1.0",
  name = "测试集合",
): string {
  return JSON.stringify({
    info: {
      name,
      schema: `https://schema.getpostman.com/json/collection/v${version}/collection.json`,
    },
    item: items,
  });
}

test("原生备份导出与导入往返保留请求 id 和完整草稿", () => {
  const draft = createDraft();
  draft.name = "创建用户";
  draft.method = "POST";
  draft.url = "https://api.example.com/users";
  draft.params = [keyValue("page", "1")];
  draft.headers = [keyValue("Content-Type", "application/json")];
  draft.bodyType = "raw";
  draft.rawLanguage = "json";
  draft.rawBody = '{"name":"Ada"}';
  draft.auth = { ...draft.auth, type: "bearer", token: "secret" };
  draft.variables = [keyValue("userId", "42")];
  draft.timeoutMs = 15_000;
  const saved: SavedRequest[] = [{ id: "saved-1", updatedAt: 1234, draft }];

  const backup = createBackup(saved);
  expect(backup).toContain("\n  ");
  const raw = JSON.parse(backup) as Record<string, unknown>;
  expect(raw.schema_version).toBe(1);
  expect(raw.kind).toBe("navop-api-client");
  expect(typeof raw.exportedAt).toBe("string");
  expect(raw.exportedAt as string).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(raw.requests).toEqual(saved);

  const imported = parseImport(backup);
  expect(imported.source).toBe("backup");
  expect(imported.warnings).toEqual([]);
  expect(imported.requests).toEqual(saved);
});

test("原生备份严格校验非法结构并抛出中文错误", () => {
  const valid = {
    schema_version: 1,
    kind: "navop-api-client",
    exportedAt: "2026-01-02T03:04:05.000Z",
    requests: [],
  };

  expect(() => parseImport("")).toThrow("文件内容为空");
  expect(() => parseImport("{")).toThrow("有效的 JSON");
  expect(() => parseImport("[]")).toThrow("JSON 对象");
  expect(() => parseImport("{}")).toThrow("无法识别的文件格式");
  expect(() => parseImport(JSON.stringify({ ...valid, kind: "other" }))).toThrow("kind");
  expect(() => parseImport(JSON.stringify({ ...valid, schema_version: 2 }))).toThrow("schema_version");
  expect(() => parseImport(JSON.stringify({ ...valid, exportedAt: "2026-01-02" }))).toThrow("ISO");
  expect(() => parseImport(JSON.stringify({ ...valid, requests: {} }))).toThrow("requests");
  expect(() => parseImport(JSON.stringify({ ...valid, requests: [null] }))).toThrow("第 1 个请求");
  expect(() => parseImport(JSON.stringify({
    ...valid,
    requests: [{ id: "", updatedAt: 1, draft: {} }],
  }))).toThrow("id");
  expect(() => parseImport(JSON.stringify({
    ...valid,
    requests: [{ id: "x", updatedAt: -1, draft: {} }],
  }))).toThrow("updatedAt");
  expect(() => parseImport(JSON.stringify({
    ...valid,
    requests: [{ id: "x", updatedAt: 1, draft: null }],
  }))).toThrow("draft");
});

test("Postman 2.1 支持嵌套文件夹、URL query 合并、禁用行和认证", () => {
  const collection = postmanCollection([
    {
      name: "用户",
      item: [
        {
          id: "postman-item-id",
          name: "创建用户",
          request: {
            method: "post",
            header: [
              { key: "Content-Type", value: "application/json" },
              { key: "X-Disabled", value: "1", disabled: true },
              { key: "", value: "" },
            ],
            body: {
              mode: "raw",
              raw: '{"name":"Ada"}',
              options: { raw: { language: "json" } },
            },
            url: {
              raw: "https://api.example.com/users?page=1&filter=active",
              query: [
                { key: "page", value: "1" },
                { key: "debug", value: "true", disabled: true },
                { key: "filter", value: "raw-wins" },
              ],
            },
            auth: {
              type: "bearer",
              bearer: [{ key: "token", value: "secret-token" }],
            },
          },
        },
        {
          name: "删除用户",
          request: {
            method: "DELETE",
            url: "https://api.example.com/users/1",
            auth: {
              type: "basic",
              basic: [
                { key: "username", value: "ada" },
                { key: "password", value: "pass" },
              ],
            },
          },
        },
      ],
    },
    {
      name: "列表",
      request: {
        method: "GET",
        url: "https://api.example.com/items",
        auth: {
          type: "apikey",
          apikey: [
            { key: "key", value: "X-Api-Key" },
            { key: "value", value: "abc" },
            { key: "in", value: "query" },
          ],
        },
      },
    },
  ]);

  const imported = parseImport(collection);
  expect(imported.source).toBe("postman");
  expect(imported.warnings).toEqual([]);
  expect(imported.requests).toHaveLength(3);
  expect(imported.requests.map((item) => item.id)).not.toContain("postman-item-id");
  expect(new Set(imported.requests.map((item) => item.id)).size).toBe(3);
  const now = Date.now();
  for (const request of imported.requests) {
    expect(request.updatedAt).toBeGreaterThan(0);
    expect(request.updatedAt).toBeLessThanOrEqual(now);
  }

  const create = imported.requests[0];
  expect(create.draft.name).toBe("创建用户");
  expect(create.draft.method).toBe("POST");
  expect(create.draft.url).toBe("https://api.example.com/users");
  expect(create.draft.params.map((row) => [row.key, row.value, row.enabled])).toEqual([
    ["page", "1", true],
    ["filter", "active", true],
    ["debug", "true", false],
  ]);
  expect(create.draft.headers.map((row) => [row.key, row.value, row.enabled])).toEqual([
    ["Content-Type", "application/json", true],
    ["X-Disabled", "1", false],
  ]);
  expect(create.draft.bodyType).toBe("raw");
  expect(create.draft.rawLanguage).toBe("json");
  expect(create.draft.rawBody).toBe('{"name":"Ada"}');
  expect(create.draft.auth.type).toBe("bearer");
  expect(create.draft.auth.token).toBe("secret-token");

  const remove = imported.requests[1];
  expect(remove.draft.method).toBe("DELETE");
  expect(remove.draft.auth.type).toBe("basic");
  expect(remove.draft.auth.username).toBe("ada");
  expect(remove.draft.auth.password).toBe("pass");

  const list = imported.requests[2];
  expect(list.draft.auth).toEqual({
    type: "api-key",
    token: "",
    username: "",
    password: "",
    key: "X-Api-Key",
    value: "abc",
    addTo: "query",
  });
});

test("Postman 2.0 支持字符串请求、URL 对象分字段、表单和 raw 语言推断", () => {
  const collection = postmanCollection(
    [
      {
        request: "https://api.example.com/string?from=string",
      },
      {
        name: "表单",
        request: {
          method: "POST",
          url: {
            protocol: "https",
            host: ["api", "example", "com"],
            path: ["v1", "form"],
            query: [{ key: "a", value: "1" }],
          },
          body: {
            mode: "urlencoded",
            urlencoded: [
              { key: "name", value: "Ada" },
              { key: "skip", value: "x", disabled: true },
            ],
          },
          auth: {
            type: "apikey",
            apikey: {
              key: "X-Key",
              value: "header-value",
              in: "header",
            },
          },
        },
      },
      {
        name: "上传",
        request: {
          method: "POST",
          header: [{ key: "Content-Type", value: "application/xml" }],
          url: { raw: "https://api.example.com/upload" },
          body: {
            mode: "formdata",
            formdata: [
              { key: "title", value: "hello" },
              { key: "file", value: "/tmp/a.txt", type: "file" },
            ],
          },
        },
      },
      {
        name: "XML",
        request: {
          method: "POST",
          header: [{ key: "Content-Type", value: "application/xml" }],
          url: "https://api.example.com/xml",
          body: { mode: "raw", raw: "<root/>" },
        },
      },
    ],
    "2.0.0",
  );

  const imported = parseImport(collection);
  expect(imported.source).toBe("postman");
  expect(imported.requests).toHaveLength(4);

  const stringRequest = imported.requests[0];
  expect(stringRequest.draft.name).toBe("GET https://api.example.com/string?from=string");
  expect(stringRequest.draft.method).toBe("GET");
  expect(stringRequest.draft.url).toBe("https://api.example.com/string");
  expect(stringRequest.draft.params.map((row) => [row.key, row.value])).toEqual([["from", "string"]]);

  const form = imported.requests[1];
  expect(form.draft.url).toBe("https://api.example.com/v1/form");
  expect(form.draft.params.map((row) => [row.key, row.value])).toEqual([["a", "1"]]);
  expect(form.draft.bodyType).toBe("urlencoded");
  expect(form.draft.bodyRows.map((row) => [row.key, row.value, row.enabled])).toEqual([
    ["name", "Ada", true],
    ["skip", "x", false],
  ]);
  expect(form.draft.auth.type).toBe("api-key");
  expect(form.draft.auth.addTo).toBe("header");
  expect(form.draft.auth.key).toBe("X-Key");

  const upload = imported.requests[2];
  expect(upload.draft.bodyType).toBe("form-data");
  expect(upload.draft.bodyRows.map((row) => [row.key, row.value])).toEqual([
    ["title", "hello"],
    ["file", "/tmp/a.txt"],
  ]);
  expect(imported.warnings.some((warning) => warning.includes("文件类型"))).toBe(true);

  const xml = imported.requests[3];
  expect(xml.draft.bodyType).toBe("raw");
  expect(xml.draft.rawBody).toBe("<root/>");
  expect(xml.draft.rawLanguage).toBe("xml");
});

test("Postman 对不支持项与非 HTTP URL 给出 warnings 且不崩溃", () => {
  const collection = postmanCollection([
    { name: "FTP", request: { method: "GET", url: "ftp://files.example.com/a" } },
    { name: "WS", request: { method: "GET", url: { raw: "ws://example.com/socket" } } },
    "bad-item",
    { name: "空项" },
    { name: "无 URL", request: { method: "GET" } },
    { name: "无效 request", request: 42 },
    {
      name: "异常方法",
      request: {
        method: "TRACE",
        url: "https://api.example.com/trace",
        body: { mode: "graphql", graphql: { query: "{}" } },
        auth: { type: "oauth2", oauth2: [] },
      },
    },
  ]);

  const imported = parseImport(collection);
  expect(imported.source).toBe("postman");
  expect(imported.requests).toHaveLength(1);
  const fallback = imported.requests[0];
  expect(fallback.draft.name).toBe("异常方法");
  expect(fallback.draft.method).toBe("GET");
  expect(fallback.draft.url).toBe("https://api.example.com/trace");
  expect(fallback.draft.bodyType).toBe("none");
  expect(fallback.draft.auth.type).toBe("none");

  const messages = imported.warnings.join("\n");
  expect(messages).toContain("FTP");
  expect(messages).toContain("HTTP/HTTPS");
  expect(messages).toContain("WS");
  expect(messages).toContain("缺少 request");
  expect(messages).toContain("TRACE");
  expect(messages).toContain("graphql");
  expect(messages).toContain("oauth2");
});

test("损坏或不支持的 Postman Collection 抛出中文错误", () => {
  expect(() => parseImport(JSON.stringify({
    info: {},
    item: {},
  }))).toThrow("item");
  expect(() => parseImport(JSON.stringify({
    info: { name: "x", schema: "https://schema.getpostman.com/json/collection/v1.0.0/collection.json" },
    item: [],
  }))).toThrow("版本");
  expect(() => parseImport(JSON.stringify({
    item: [],
  }))).toThrow("info");
  expect(() => parseImport(JSON.stringify({
    info: { name: "x", schema: 1 },
    item: [],
  }))).toThrow("info.schema");
});
