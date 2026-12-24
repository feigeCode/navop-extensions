import { expect, test } from "nsh/test";
import { createDraft, keyValue, type RequestDraft } from "./model";
import { executeRequest, prepareRequest, substitute } from "./request";
import { curlArguments } from "./curl";

function draft(patch: Partial<RequestDraft> = {}): RequestDraft {
  return { ...createDraft(), ...patch };
}

test("变量替换保留未定义变量", () => {
  const variables = [keyValue("host", "api.example.com"), keyValue("token", "secret")];
  expect(substitute("https://{{host}}/users?key={{missing}}", variables)).toBe("https://api.example.com/users?key={{missing}}");
});

test("准备请求时组合参数、请求头、鉴权和 Raw JSON", () => {
  const prepared = prepareRequest(draft({
    method: "POST",
    url: "https://{{host}}/users?existing=1",
    variables: [keyValue("host", "api.example.com"), keyValue("token", "abc")],
    params: [keyValue("page", "2"), { ...keyValue("ignored", "yes"), enabled: false }],
    headers: [keyValue("X-Token", "{{token}}")],
    auth: { ...createDraft().auth, type: "bearer", token: "{{token}}" },
    bodyType: "raw",
    rawBody: '{"name":"Navop"}',
  }));
  const url = new URL(prepared.url);
  expect(url.searchParams.get("existing")).toBe("1");
  expect(url.searchParams.get("page")).toBe("2");
  expect(prepared.headers).toEqual([
    ["X-Token", "abc"],
    ["Authorization", "Bearer abc"],
    ["Content-Type", "application/json"],
  ]);
  expect(prepared.body).toBe('{"name":"Navop"}');
});

test("Basic 与 Query API Key 使用正确编码和位置", () => {
  const basic = prepareRequest(draft({
    url: "https://api.example.com",
    auth: { ...createDraft().auth, type: "basic", username: "用户", password: "p:ss" },
  }));
  const encoded = Buffer.from("用户:p:ss", "utf8").toString("base64");
  expect(basic.headers).toEqual([["Authorization", `Basic ${encoded}`]]);

  const apiKey = prepareRequest(draft({
    url: "https://api.example.com",
    auth: { ...createDraft().auth, type: "api-key", key: "api_key", value: "a b", addTo: "query" },
  }));
  expect(new URL(apiKey.url).searchParams.get("api_key")).toBe("a b");
  expect(apiKey.headers.some(([key]) => key === "api_key")).toBe(false);
});

test("urlencoded 与 form-data 保留重复字段", () => {
  const rows = [keyValue("tag", "one"), keyValue("tag", "two")];
  const encoded = prepareRequest(draft({ method: "POST", url: "example.com", bodyType: "urlencoded", bodyRows: rows }));
  expect(String(encoded.body)).toBe("tag=one&tag=two");
  const form = prepareRequest(draft({ method: "POST", url: "example.com", bodyType: "form-data", bodyRows: rows }));
  expect(form.body instanceof FormData).toBe(true);
  expect((form.body as FormData).getAll("tag")).toEqual(["one", "two"]);
});

test("非法 JSON、协议和 GET 请求体在发网前失败", () => {
  expect(() => prepareRequest(draft({ method: "POST", url: "example.com", bodyType: "raw", rawBody: "{" }))).toThrow("JSON 请求体格式不正确");
  expect(() => prepareRequest(draft({ url: "ftp://example.com" }))).toThrow("只支持 HTTP/HTTPS");
  expect(() => prepareRequest(draft({ url: "example.com", bodyType: "raw", rawBody: "{}" }))).toThrow("GET 请求不能携带请求体");
});

test("执行请求返回状态、大小、Headers、Cookies 和美化 JSON", async () => {
  const fetcher = (async (_input: unknown, init?: RequestInit) => {
    expect(init?.method).toBe("POST");
    return new Response('{"ok":true,"items":[1,2]}', {
      status: 201,
      statusText: "Created",
      headers: { "Content-Type": "application/problem+json", "X-Test": "yes", "Set-Cookie": "session=abc; Path=/" },
    });
  }) as typeof fetch;
  const result = await executeRequest(draft({ method: "POST", url: "https://api.example.com", bodyType: "raw", rawBody: "{}" }), undefined, fetcher);
  expect(result.status).toBe(201);
  expect(result.statusText).toBe("Created");
  expect(result.isJson).toBe(true);
  expect(result.body).toContain('\n  "ok": true');
  expect(result.size).toBeGreaterThan(0);
  expect(result.headers.some((header) => header.key === "x-test" && header.value === "yes")).toBe(true);
  expect(result.cookies).toEqual(["session=abc; Path=/"]);
});

test("form-data 附件保留二进制 File 并生成 curl 文件字段", () => {
  const row = { ...keyValue("document"), fieldType: "file" as const };
  const file = new File([new Uint8Array([0, 255, 1])], "hello.txt", { type: "text/plain" });
  const prepared = prepareRequest(draft({ method: "POST", url: "https://api.test/upload", bodyType: "form-data", bodyRows: [row] }), new Map([[row.id, file]]));
  expect(prepared.attachments).toHaveLength(1);
  const uploaded = (prepared.body as FormData).get("document") as File;
  expect(uploaded.name).toBe("hello.txt");
  expect(uploaded.type).toBe("text/plain");
  const { args } = curlArguments(prepared, "token", 30_000, ["/tmp/hello.txt"]);
  expect(args).toContain("document=@/tmp/hello.txt;type=text/plain");
  expect(() => prepareRequest(draft({ method: "POST", url: "https://api.test/upload", bodyType: "form-data", bodyRows: [row] }))).toThrow("请选择文件字段 document");
});

test("执行请求在外部取消时给出稳定错误", async () => {
  const controller = new AbortController();
  const fetcher = ((_input: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  })) as typeof fetch;
  const pending = executeRequest(draft({ url: "https://api.example.com" }), controller.signal, fetcher);
  controller.abort();
  await expect(pending).rejects.toThrow("请求已取消");
});
