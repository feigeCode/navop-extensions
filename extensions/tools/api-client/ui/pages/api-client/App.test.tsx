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
  await app.waitFor("id:response-body");

  expect(await app.value("id:response-body")).toContain('"ok": true');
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
  await app.type("id:request-body", '{"ok":true}');
  await app.press("保存请求");
  await app.waitFor("text:请求已保存到左侧列表。");
  const saved = JSON.parse(app.storage()[SAVED_REQUESTS_KEY] ?? "[]") as SavedRequest[];
  expect(saved[0].draft.auth.token).toBe("abc123");
  expect(saved[0].draft.rawBody).toBe('{"ok":true}');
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
