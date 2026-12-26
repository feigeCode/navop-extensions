import { expect, open, test } from "nsh/test";
import { hostHandlers, TEST_PARAMS } from "../../lib/test-host";
import type { PermedAccount } from "../../types";

const ASSET = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "web-01",
  address: "10.0.0.10",
  platform: "Linux",
  category: "Host",
  organization: "Production",
  connectivity: "OK",
};
const OTHER_ASSET = { ...ASSET, id: "22222222-2222-4222-8222-222222222222", name: "db-01", address: "10.0.0.20" };
const READY = { authStatus: "ready", username: "alice", displayName: "Alice", organizations: [], serverVersion: "4.10.22" };
const ROOT = { id: "account-root", name: "root", username: "root", actions: ["connect"] };
const DEPLOY = { id: "account-deploy", name: "deploy", username: "deploy", actions: ["connect"] };
const MANUAL = { name: "Manual", username: "", virtual: true, actions: ["connect"] };
const DRAFT = {
  kind: "ssh_sftp",
  workspace_id: 7,
  sync_enabled: false,
  values: {
    name: "web-01 (root)",
    host: "10.0.0.10",
    port: 22,
    username: "root",
    jump_server: {
      host: "jms.example.com",
      port: 2222,
      username: "alice",
      password: { secretRef: "secret://self/42:auth.password" },
      mode: "BastionDirect",
      bastion: { asset: ASSET.id, account: "root", user_format: "JumpServer" },
    },
  },
};

function page(items = [ASSET], nextOffset?: number) {
  return { items, total: items.length, offset: 0, limit: 20, ...(nextOffset === undefined ? {} : { nextOffset }) };
}

function detail(accounts: PermedAccount[] = [ROOT], sshPorts = [22]) {
  return { asset: ASSET, accounts, sshPorts };
}

async function fixture(options: {
  session?: unknown;
  methods?: Record<string, (params: Record<string, unknown>) => unknown>;
  native?: {
    openConnection?: (request: unknown) => unknown;
    openConnectionEditor?: (request: unknown) => unknown;
  };
} = {}) {
  const invocations: Array<{ method: string; params: Record<string, unknown> }> = [];
  const methods: Record<string, (params: Record<string, unknown>) => unknown> = {
    "jumpserver/session/info": () => options.session ?? READY,
    "jumpserver/assets/list": () => page(),
    "jumpserver/assets/detail": () => detail(),
    "jumpserver/assets/connection-draft": () => DRAFT,
    ...(options.methods ?? {}),
  };
  const resourceHandlers = hostHandlers(
    Object.fromEntries(Object.entries(methods).map(([method, handler]) => [method, (params: Record<string, unknown>) => {
      invocations.push({ method, params });
      return handler(params);
    }])),
  );
  const app = await open("../../App.tsx", {
    width: 1280,
    height: 820,
    host: {
      params: TEST_PARAMS,
      handlers: {
        ...resourceHandlers,
        "navop.connections.openConnection": options.native?.openConnection ?? (() => ({ accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" } })),
        "navop.connections.openConnectionEditor": options.native?.openConnectionEditor ?? (() => ({ accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" }, editorMode: "new" })),
      },
    },
  });
  return { app, invocations };
}

test("加载授权资产并分页", async () => {
  const { app, invocations } = await fixture({
    methods: {
      "jumpserver/assets/list": (params) => params.offset === 1 ? page([OTHER_ASSET]) : page([ASSET], 1),
    },
  });
  await app.waitFor("text:web-01");
  expect(app.texts().join("\n")).toContain("Alice · 4.10.22");
  await app.press("下一页");
  await app.waitFor("text:db-01");
  expect(invocations.filter((call) => call.method === "jumpserver/assets/list").at(-1)?.params.offset).toBe(1);
  app.dispose();
});

test("空资产与加载失败都是明确状态", async () => {
  const empty = await fixture({ methods: { "jumpserver/assets/list": () => page([]) } });
  await empty.app.waitFor("text:没有匹配的授权资产");
  empty.app.dispose();
  const failed = await fixture({ methods: { "jumpserver/assets/list": () => { throw new Error("network unavailable"); } } });
  await failed.app.waitFor("text:加载失败：network unavailable");
  failed.app.dispose();
});

test("MFA 完成后进入资产页，OTP 不留在页面状态", async () => {
  let submitted = "";
  const { app } = await fixture({
    session: { authStatus: "mfa_required", username: "alice", organizations: [], mfaChoices: ["otp"] },
    methods: {
      "jumpserver/auth/mfa": (params) => {
        submitted = String(params.code ?? "");
        return READY;
      },
      "jumpserver/assets/list": () => page([]),
    },
  });
  await app.waitFor("text:需要 MFA 验证");
  await app.type("id:mfa-code", "016675");
  await app.press("验证并继续");
  await app.waitFor("text:没有匹配的授权资产");
  expect(submitted).toBe("016675");
  expect(app.texts()).not.toContain("016675");
  app.dispose();
});

test("快速连续搜索时旧响应不得覆盖新结果", async () => {
  const { app } = await fixture({
    methods: {
      "jumpserver/assets/list": (params) => {
        if (params.search === "old") {
          return new Promise((resolve) => {
            setTimeout(() => resolve(page([{ ...ASSET, name: "stale-result" }])), 300);
          });
        }
        if (params.search === "new") return page([OTHER_ASSET]);
        return page([ASSET]);
      },
    },
  });
  await app.waitFor("text:web-01");
  await app.type("id:asset-search", "old");
  await app.waitUntil(() => app.host.calls().some((call) => (call.data as { params?: { search?: string } })?.params?.search === "old"));
  await app.clear("id:asset-search");
  await app.type("id:asset-search", "new");
  await app.waitFor("text:db-01");
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(app.shows("text:stale-result")).toBe(false);
  expect(app.shows("text:db-01")).toBe(true);
  app.dispose();
});

test("单账号直接连接触发 openConnection，草稿不含明文密码", async () => {
  const opened: unknown[] = [];
  const drafts: unknown[] = [];
  const { app } = await fixture({
    methods: { "jumpserver/assets/connection-draft": () => { drafts.push(DRAFT); return DRAFT; } },
    native: { openConnection: (request) => { opened.push(request); return { accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" } }; } },
  });
  await app.waitFor("text:web-01");
  await app.press("text:web-01");
  await app.waitFor("text:授权账号");
  await app.press("连接");
  await app.waitFor("text:已请求打开原生 SSH 终端");
  expect(opened.length).toBe(1);
  expect(drafts.length).toBe(1);
  expect(JSON.stringify(opened[0])).toContain("secret://self/42:auth.password");
  expect(JSON.stringify(opened[0])).not.toContain("plain-password");
  expect(app.texts().join("\n")).not.toContain("secret://self/42:auth.password");
  app.dispose();
});

test("多账号必须明确选择，保存只打开原生编辑器", async () => {
  const opened: unknown[] = [];
  const edited: unknown[] = [];
  const { app } = await fixture({
    methods: { "jumpserver/assets/detail": () => detail([ROOT, DEPLOY]) },
    native: {
      openConnection: (request) => { opened.push(request); return { accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" } }; },
      openConnectionEditor: (request) => { edited.push(request); return { accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" }, editorMode: "new" }; },
    },
  });
  await app.waitFor("text:web-01");
  await app.press("text:web-01");
  await app.waitFor("text:授权账号");
  await app.press("保存为连接");
  await app.waitFor("text:请先选择资产和授权账号");
  expect(edited.length).toBe(0);
  await app.press("账号 root (root)");
  await app.press("保存为连接");
  await app.waitFor("text:已打开原生连接表单，请确认后保存");
  expect(opened.length).toBe(0);
  expect(edited.length).toBe(1);
  expect((edited[0] as { workspaceId?: number; editorMode?: string }).workspaceId).toBe(7);
  expect((edited[0] as { workspaceId?: number; editorMode?: string }).editorMode).toBe("new");
  app.dispose();
});

test("双击单账号资产等价于直接连接", async () => {
  const opened: unknown[] = [];
  const { app } = await fixture({
    native: { openConnection: (request) => { opened.push(request); return { accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" } }; } },
  });
  await app.waitFor("text:web-01");
  await app.press("text:web-01");
  await app.press("text:web-01");
  await app.waitFor("text:已请求打开原生 SSH 终端");
  expect(opened.length).toBe(1);
  app.dispose();
});

test("手工账号要求账号名，再透传同一草稿", async () => {
  const opened: unknown[] = [];
  const { app, invocations } = await fixture({
    methods: { "jumpserver/assets/detail": () => detail([MANUAL]) },
    native: { openConnection: (request) => { opened.push(request); return { accepted: true, connection: { id: null, name: "web-01", kind: "ssh_sftp" } }; } },
  });
  await app.waitFor("text:web-01");
  await app.press("text:web-01");
  await app.waitFor("text:手工账号名");
  await app.press("连接");
  await app.waitFor("text:手工账号需要输入账号名");
  await app.type("id:manual-username", "root");
  await app.press("连接");
  await app.waitFor("text:已请求打开原生 SSH 终端");
  expect(invocations.find((call) => call.method === "jumpserver/assets/connection-draft")?.params.accountUsername).toBe("root");
  expect(opened.length).toBe(1);
  app.dispose();
});

test("Token 过期后允许显式重新登录", async () => {
  let expired = true;
  const { app } = await fixture({
    methods: {
      "jumpserver/assets/list": () => { if (expired) throw new Error("LOGIN_REQUIRED: expired"); return page([]); },
      "jumpserver/auth/retry": () => { expired = false; return READY; },
    },
  });
  await app.waitFor("text:JumpServer 会话已过期");
  await app.press("重新登录");
  await app.waitFor("text:没有匹配的授权资产");
  app.dispose();
});
