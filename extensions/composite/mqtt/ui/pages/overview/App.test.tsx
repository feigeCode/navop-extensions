// MQTT 概览页的行为测试：宿主只提供两个 provider 方法
// （`middleware/metrics` 与 `middleware/group/clients`），页面自己算速率。
import { expect, open, test } from "nsh/test";
import { hostHandlers, TEST_CONNECTION, TEST_PARAMS } from "../../lib/test-host";

const state = { received: 1333, sent: 2008, fail: false, groups: [] as unknown[] };

const handlers = hostHandlers({
  "middleware/metrics": () => {
    if (state.fail) throw new Error("metrics unavailable");
    return {
      tps_in: 0,
      tps_out: 0,
      topic_count: 2,
      connection_count: 1,
      message_count_today: 42,
      extras: [
        ["received_total", String(state.received)],
        ["sent_total", String(state.sent)],
        ["buffered_messages", "7"],
        ["buffer_capacity", "1000"],
      ],
    };
  },
  // MQTT 没有订阅组，但 `group` 是必填入参，页面必须给一个非空值（旧声明写死 "local"）。
  "middleware/group/clients": (params: Record<string, unknown>) => {
    state.groups.push(params.group);
    if (state.fail) throw new Error("metrics unavailable");
    return {
      clients: [
        {
          client_id: "navop-1",
          client_addr: null,
          language: "RUST",
          version: "MQTT 5.0",
          subscriptions: ["sensors/#", "devices/+/state"],
        },
      ],
    };
  },
});

test("概览：状态条、指标、速率快照与自动刷新", async () => {
  state.received = 1333;
  state.sent = 2008;
  state.fail = false;
  state.groups = [];

  const app = await open("../../App.tsx", {
    host: {
      params: {
        ...TEST_PARAMS,
        route: "overview",
        backends: ["resource"],
        connection: {
          ...TEST_CONNECTION,
          config: {
            host: "broker.example.com",
            port: 443,
            protocol_version: "5.0",
            transport: "wss",
            websocket_path: "/custom/mqtt",
          },
        },
      },
      handlers,
    },
    clock: {},
    width: 1280,
    height: 900,
  });

  await app.waitFor("text:已连接");
  // 客户端列表请求必须带非空 group：不给就是 -32602「配置错误: `group` 不能为空」。
  expect(state.groups.length).toBeGreaterThan(0);
  expect(state.groups.every((group) => typeof group === "string" && group.length > 0)).toBe(true);
  expect(state.groups).toContain("local");
  const texts = app.texts();
  expect(texts).toContain("MQTT 连接");
  expect(texts).toContain("navop-1");
  expect(texts).toContain("MQTT 5.0");
  expect(texts).toContain("WSS");
  expect(texts).toContain("broker.example.com:443");
  expect(texts).toContain("TLS 加密");
  expect(texts).toContain("/custom/mqtt");
  expect(texts.includes("provider 未返回")).toBe(false);
  expect(texts).toContain("1,333");
  expect(texts).toContain("2,008");
  expect(texts).toContain("sensors/#");

  const clock = app.clock;
  if (clock === null) throw new Error("测试需要虚拟时钟");

  // 自动采样生成非零速率；不断言瞬时的 50.0 / 500.0，避免后续采样覆盖最新值。
  state.received += 100;
  state.sent += 1000;
  clock.runFor(2000);
  await app.waitUntil(() => {
    return (
      app.texts().includes("1,433") &&
      app.texts().some((text) => /^最近 \d+ 次采样，峰值 [1-9]\d*(\.\d+)? \/s$/.test(text))
    );
  });

  // 自动刷新关掉后，再走 4 秒不应再发请求。
  await app.press("text:自动刷新：开");
  await app.waitFor("text:自动刷新：关");
  await app.waitFor("text:刷新");

  const before = app.host.calls().filter((call) => call.name === "navop.resource.invoke").length;
  state.received += 999;
  clock.runFor(4000);
  const after = app.host.calls().filter((call) => call.name === "navop.resource.invoke").length;
  expect(after).toBe(before);

  // 手动刷新仍然可用。
  await app.press("text:刷新");
  await app.waitUntil(() => app.texts().includes("2,432"), { timeout: 3000 });

  // 重新开启后，定时器会自动拉取最新数据。
  await app.press("text:自动刷新：关");
  await app.waitFor("text:自动刷新：开");
  state.received += 100;
  const autoBefore = app.host.calls().filter((call) => call.name === "navop.resource.invoke").length;
  clock.runFor(2000);
  await app.waitUntil(() => {
    const calls = app.host.calls().filter((call) => call.name === "navop.resource.invoke").length;
    return calls > autoBefore && app.texts().includes("2,532");
  });
  await app.press("text:自动刷新：开");
  await app.waitFor("text:自动刷新：关");

  app.dispose();
});

test("概览：首载失败展示错误并可重试", async () => {
  state.fail = true;
  const app = await open("../../App.tsx", {
    host: { params: { ...TEST_PARAMS, route: "overview", backends: ["resource"] }, handlers },
    clock: {},
    width: 1280,
    height: 900,
  });

  await app.waitFor("text:加载失败：metrics unavailable");
  state.fail = false;
  await app.press("text:重试");
  await app.waitFor("text:已连接");
  expect(app.texts()).toContain("navop-1");

  app.dispose();
});
