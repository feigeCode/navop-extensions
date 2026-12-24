import { expect, open, test } from "nsh/test";
import { createDraft, keyValue, type SavedRequest } from "../../lib/model";
import { HISTORY_KEY, SAVED_REQUESTS_KEY, serialize } from "../../lib/storage";

const VIEWPORT = { platform: "macos", width: 1400, height: 900, clock: {} } as const;

test("新建、编辑、保存并重新打开请求", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  await app.waitFor("text:未保存");
  await app.type("id:request-name", "用户列表");
  await app.type("id:request-url", "https://api.test/users");
  await app.press("添加参数");
  await app.type("参数名 1", "page");
  await app.type("参数值 1", "2");
  await app.press("保存请求");
  await app.waitFor("text:请求已保存到左侧列表。");

  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved).toHaveLength(1);
  expect(saved[0].draft.name).toBe("用户列表");
  expect(saved[0].draft.params[0].key).toBe("page");
  expect(saved[0].draft.params[0].value).toBe("2");

  await app.press("新建请求");
  expect(await app.value("id:request-url")).toBe("");
  await app.press("打开请求 用户列表");
  expect(await app.value("id:request-name")).toBe("用户列表");
  expect(await app.value("id:request-url")).toBe("https://api.test/users");
  expect(await app.value("参数名 1")).toBe("page");
});

test("发送完整请求并查看美化响应、Headers 和历史", async () => {
  const draft = {
    ...createDraft(),
    name: "创建用户",
    method: "POST" as const,
    url: "https://api.test/users",
    params: [keyValue("page", "2")],
    headers: [keyValue("X-Trace", "trace-1")],
    bodyType: "raw" as const,
    rawBody: '{"name":"Navop"}',
    auth: { ...createDraft().auth, type: "bearer" as const, token: "secret" },
  };
  const saved: SavedRequest = { id: "saved-create-user", updatedAt: 1, draft };
  const app = await open("../../App.tsx", {
    ...VIEWPORT,
    storage: { [SAVED_REQUESTS_KEY]: serialize([saved]) },
    network: {
      "POST https://api.test/users?page=2": (request) => ({
        status: 201,
        body: { ok: true, received: request.body },
      }),
    },
  });
  await app.press("打开请求 创建用户");
  await app.press("发送请求");
  await app.waitUntil(() => app.texts().some((text) => text.includes('"ok": true')));

  expect(app.texts().some((text) => text.includes('"ok": true'))).toBe(true);
  expect(app.requests()).toHaveLength(1);
  const sent = app.requests()[0];
  expect(sent.method).toBe("POST");
  expect(sent.body).toBe('{"name":"Navop"}');
  expect(sent.headers["x-trace"]).toBe("trace-1");
  expect(sent.headers.authorization).toBe("Bearer secret");

  await app.press("响应头");
  await app.waitUntil(() => app.texts().some((text) => text.toLowerCase().includes("content-type")));
  const storedHistory = JSON.parse(app.storage()[HISTORY_KEY] ?? "[]") as Array<{ status: number; url: string }>;
  expect(storedHistory).toHaveLength(1);
  expect(storedHistory[0].status).toBe(201);
  expect(storedHistory[0].url).toBe("https://api.test/users");
  await app.press("历史 1");
  await app.waitFor("text:/201 ·/");
});

test("Raw 请求体和 Bearer 鉴权可以连续编辑并保存", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  await app.waitFor("text:未保存");
  await app.press("鉴权页签");
  await app.press("鉴权方式");
  await app.press("Bearer Token");
  await app.type("id:auth-token", "abc123");
  await app.press("请求体页签");
  await app.press("Raw 请求体");
  await app.type("Raw 请求体编辑器", '{"ok":true}');
  await app.press("保存请求");
  await app.waitFor("text:请求已保存到左侧列表。");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved[0].draft.auth.token).toBe("abc123");
  expect(saved[0].draft.rawBody).toBe('{"ok":true}');
});

test("Postman 导入页面将集合写入已保存请求", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  await app.press("导入 / 导出");
  const collection = {
    info: { name: "示例集合", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    item: [{ name: "Ping", request: { method: "GET", url: "https://api.test/ping" } }],
  };
  await app.type("集合导入 JSON", JSON.stringify(collection));
  await app.press("导入到已保存请求");
  await app.waitFor("text:/已导入 1 个请求/");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved).toHaveLength(1);
  expect(saved[0].draft.name).toBe("Ping");
  await app.press("返回工作台");
  await app.press("打开请求 Ping");
  expect(await app.value("id:request-url")).toBe("https://api.test/ping");
});

test("导入编辑器在小窗口中保留底部操作区", async () => {
  const app = await open("../../App.tsx", { ...VIEWPORT, width: 900, height: 650 });
  await app.press("导入 / 导出");
  await app.type("集合导入 JSON", '{"schema_version":1,"kind":"navop-api-client","requests":[]}');
  expect(app.shows("导入到已保存请求")).toBe(true);
});

test("文件选择能力可读取 Postman JSON 并导入", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  const collection = {
    info: { name: "文件集合", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    item: [{ name: "文件请求", request: { method: "GET", url: "https://api.test/from-file" } }],
  };
  app.onPick(() => [{ name: "postman.json", type: "application/json", data: new TextEncoder().encode(JSON.stringify(collection)) }]);
  await app.press("导入 / 导出");
  await app.press("选择 JSON 文件");
  await app.waitFor("text:/已读取 postman.json/");
  expect(app.picks()[0].kind).toBe("files");
  expect(app.picks()[0].filters[0].extensions).toEqual(["json"]);
  await app.press("导入到已保存请求");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved[0].draft.name).toBe("文件请求");
});

test("Swagger 独立页面支持粘贴文档、预览和选择导入", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  await app.press("Swagger / OpenAPI");
  const document = {
    openapi: "3.0.0",
    info: { title: "接口调试 API" },
    servers: [{ url: "https://api.test/v1" }],
    paths: { "/users": { get: { summary: "用户列表" } } },
  };
  await app.type("Swagger OpenAPI 文档", JSON.stringify(document));
  await app.press("解析并预览");
  await app.waitUntil(() => app.texts().includes("接口调试 API"));
  await app.press("导入所选 1 个接口");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved).toHaveLength(1);
  expect(saved[0].draft.name).toBe("用户列表");
  expect(saved[0].draft.variables.find((row) => row.key === "baseUrl")?.value).toBe("https://api.test/v1");
  expect(app.texts()).toContain("接口调试");
});

test("传输错误就近展示且写入历史", async () => {
  const app = await open("../../App.tsx", {
    ...VIEWPORT,
    network: { "GET https://api.test/down": { error: "offline" } },
  });
  await app.type("id:request-url", "https://api.test/down");
  await app.press("发送请求");
  await app.waitFor("text:/offline/");
  expect(app.texts()).toContain("请求未完成");
  const storedHistory = JSON.parse(app.storage()[HISTORY_KEY] ?? "[]") as Array<{ error?: string }>;
  expect(storedHistory).toHaveLength(1);
  expect(storedHistory[0].error).toContain("offline");
});

test("附件选择控件保存文件元数据", async () => {
  const app = await open("../../App.tsx", VIEWPORT);
  app.onPick(() => [{ name: "hello.txt", type: "text/plain", data: new TextEncoder().encode("hello") }]);
  await app.press("请求体页签");
  await app.press("Form data 请求体");
  await app.press("添加表单字段");
  await app.type("表单字段名 1", "document");
  await app.press("字段类型 1");
  await app.press("文件");
  await app.press("选择附件 1");
  await app.waitFor("text:hello.txt");
  await app.press("保存请求");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved[0].draft.bodyRows[0].fieldType).toBe("file");
  expect(saved[0].draft.bodyRows[0].fileName).toBe("hello.txt");
});

test("响应文件通过保存对话框写入用户选择的位置", async () => {
  const app = await open("../../App.tsx", {
    ...VIEWPORT,
    network: { "GET https://api.test/file": { body: "binary-ok" } },
  });
  await app.type("id:request-url", "https://api.test/file");
  await app.press("发送请求");
  await app.waitUntil(() => app.texts().some((text) => text.includes("binary-ok")));
  const path = "/private/var/folders/rg/1d80_yzd1l53c_5rf7_5h5pc0000gn/T/opencode/api-client-download.txt";
  await app.onPickSavePath(path);
  await app.press("下载");
  await app.waitFor("text:/文件已保存到/");
  expect(app.texts().some((text) => text.includes("api-client-download.txt"))).toBe(true);
});

test("请求进行时可以取消", async () => {
  const app = await open("../../App.tsx", {
    ...VIEWPORT,
    clock: {},
    network: { "GET https://api.test/slow": { body: "late", delay: 5000 } },
  });
  await app.type("id:request-url", "https://api.test/slow");
  await app.press("发送请求");
  await app.press("取消请求");
  await app.waitFor("text:请求已取消。");
  const storedHistory = JSON.parse(app.storage()[HISTORY_KEY] ?? "[]") as Array<{ error?: string }>;
  expect(storedHistory[0].error).toBe("请求已取消。");
});
