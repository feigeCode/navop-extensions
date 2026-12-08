// 数据面（navop.terminal 的 UI set）在 headless 引擎里不可达，因此 UI 用例
// 覆盖外壳与路由，命令拼装 / 输出解析用纯函数用例覆盖。
import { expect, open, test } from "nsh/test";
import { TEST_PARAMS, hostHandlers } from "./lib/test-host";
import { commandFailure, pickSession, toTarget } from "./lib/server";
import {
  clampLogPanelHeight,
  filterLogLines,
  isCommandEcho,
  lastTimestamp,
  logFollowCommand,
  logRangeCommand,
  logSinceCommand,
  logTailCommand,
  normalizeRangeInput,
  mergeLogLines,
  parseLogLines,
  renderLogText,
} from "./lib/logs";
import { shortTime } from "./components/log-console";
import {
  containerStateTone,
  dockerActionCommand,
  dockerListCommand,
  parseContainers,
} from "./pages/docker/App";
import {
  formatAge,
  kubectlLogsCommand,
  kubectlPodsCommand,
  parsePods,
  podPhaseTone,
} from "./pages/kubernetes/App";
import {
  parseProcesses,
  parseResources,
  resourceCommand,
} from "./pages/resources/App";

function openApp(params: Record<string, unknown>) {
  return open("./App.tsx", {
    width: 1000,
    height: 640,
    host: { params, handlers: hostHandlers({}) },
  });
}

test("一个面板内可切换 Docker / Kubernetes 页签", async () => {
  const app = await openApp({ ...TEST_PARAMS, surface: "panel", panel: "containers" });
  await app.waitFor("text:服务器容器");
  expect(app.shows("label:运行中")).toBe(true);
  expect(app.shows("label:全部")).toBe(true);
  await app.press("label:页签 Kubernetes");
  await app.waitFor("text:只看异常");
  expect(app.shows("label:Pods")).toBe(true);
  await app.press("label:页签 容器");
  await app.waitFor("text:运行中");
  app.dispose();
});

test("logs:<id> 路由打开全宽日志视图，工具条上有暂停/放大控制", async () => {
  const app = await openApp({
    ...TEST_PARAMS,
    surface: "tab",
    route: "logs:abc123",
    context: {
      sessionId: "s1",
      connectionKind: "Ssh",
      label: "prod",
      containerId: "abc123",
      containerName: "web",
    },
  });
  await app.waitFor("text:容器日志 · web");
  expect(app.shows("label:暂停")).toBe(true);
  expect(app.shows("label:刷新日志")).toBe(true);
  expect(app.shows("label:时间戳开")).toBe(true);
  // 页签里不该出现「页签」切栏：这是一个专注看日志的页面。
  app.dispose();
});

test("tab 形态按 route 切换 Docker / Kubernetes", async () => {
  const app = await openApp({ ...TEST_PARAMS, route: "docker" });
  await app.waitFor("text:服务器容器");
  await app.press("label:页签 Kubernetes");
  await app.waitFor("text:只看异常");
  app.dispose();
});

test("正常 SSH 输出没有退出码时仍进入列表解析", () => {
  const stdout = '{"ID":"abc123","Names":"web","Image":"nginx","State":"running","Status":"Up 2 hours"}\n';
  const result = { stdout, stderr: "", exitCode: null, status: "exited" };
  expect(commandFailure(result, "docker ps 失败")).toBe(null);
  expect(parseContainers(result.stdout)).toEqual([
    { id: "abc123", name: "web", image: "nginx", state: "running", status: "Up 2 hours", ports: "" },
  ]);
  expect(commandFailure({ ...result, exitCode: 1 }, "失败")).toContain("abc123");
});

test("docker ps 的逐行 JSON 被解析成容器行，坏行跳过", () => {
  const rows = parseContainers(
    '{"ID":"abc123","Names":"web","Image":"nginx:1.27","State":"running","Status":"Up 2 hours","Ports":"80/tcp"}\nnot-json\n{"ID":"def456","Names":"db","Image":"postgres:17","State":"exited","Status":"Exited (0) 1 hour ago"}\n',
  );
  expect(rows.length).toBe(2);
  expect(rows[0].name).toBe("web");
  expect(rows[0].state).toBe("running");
  expect(rows[1].status).toBe("Exited (0) 1 hour ago");
  expect(containerStateTone(rows[0].state)).toBe("ok");
  expect(containerStateTone(rows[1].state)).toBe("danger");
});

test("docker 命令拼装含 -a 与动作", () => {
  expect(dockerListCommand(true)).toBe("docker ps -a --format '{{json .}}'");
  expect(dockerListCommand(false)).toBe("docker ps --format '{{json .}}'");
  expect(dockerActionCommand("stop", "abc123")).toBe("docker stop 'abc123'");
});

test("日志命令带时间戳：首帧取尾部，增量只取 since 之后", () => {
  expect(logTailCommand("abc123")).toBe("docker logs --timestamps --tail 200 'abc123' 2>&1");
  expect(logTailCommand("abc123", 1000)).toBe("docker logs --timestamps --tail 1000 'abc123' 2>&1");
  expect(logSinceCommand("abc123", "2026-11-30T02:13:45.123456789Z")).toBe(
    "docker logs --timestamps --since '2026-11-30T02:13:45.123456789Z' 'abc123' 2>&1",
  );
});

test("流式跟随与时间段查询的命令拼装", () => {
  expect(logFollowCommand("abc123")).toBe(
    "docker logs --timestamps --follow --tail 200 'abc123' 2>&1",
  );
  expect(logRangeCommand("abc123", "2026-12-08T10:00:00", "2026-12-08T11:00:00")).toBe(
    "docker logs --timestamps --since '2026-12-08T10:00:00' --until '2026-12-08T11:00:00' 'abc123' 2>&1 | tail -n 2000",
  );
  // 只给一端时另一端不出现（docker 的 --since/--until 必须成对出现才需要引号参数）。
  expect(logRangeCommand("abc123", "", "2026-12-08T11:00:00", 50)).toBe(
    "docker logs --timestamps --until '2026-12-08T11:00:00' 'abc123' 2>&1 | tail -n 50",
  );
  expect(logRangeCommand("abc123", "2026-12-08T10:00:00", "")).toBe(
    "docker logs --timestamps --since '2026-12-08T10:00:00' 'abc123' 2>&1 | tail -n 2000",
  );
});

test("时间段输入归一成 docker 认的格式，格式不对给出 null", () => {
  expect(normalizeRangeInput("")).toBe("");
  expect(normalizeRangeInput(" 2026-12-08 10:00 ")).toBe("2026-12-08T10:00:00");
  expect(normalizeRangeInput("2026-12-08 10:00:30")).toBe("2026-12-08T10:00:30");
  expect(normalizeRangeInput("2026-12-08T10:00")).toBe("2026-12-08T10:00:00");
  expect(normalizeRangeInput("10:00")).toBeNull();
  expect(normalizeRangeInput("2026-13-08 10:00")).toBe("2026-13-08T10:00:00");
});

test("日志行按时间戳前缀拆分，非时间戳行原样保留", () => {
  const lines = parseLogLines(
    "2026-11-30T02:13:45.123456789Z listening on :8080\nError response from daemon: boom\n",
  );
  expect(lines.length).toBe(2);
  expect(lines[0].ts).toBe("2026-11-30T02:13:45.123456789Z");
  expect(lines[0].text).toBe("listening on :8080");
  expect(lines[1].ts).toBe("");
  expect(lines[1].text).toBe("Error response from daemon: boom");
  expect(lastTimestamp(lines)).toBe("2026-11-30T02:13:45.123456789Z");
});

test("增量合并丢掉 --since 重复吐出的边界行，并按上限裁掉最旧的行", () => {
  const first = parseLogLines("2026-11-30T02:13:45.000000001Z a\n2026-11-30T02:13:46.000000001Z b\n");
  const next = parseLogLines(
    "2026-11-30T02:13:46.000000001Z b\n2026-11-30T02:13:47.000000001Z c\n",
  );
  const merged = mergeLogLines(first, next);
  expect(merged.map((line) => line.text)).toEqual(["a", "b", "c"]);
  expect(mergeLogLines(merged, [], 2).map((line) => line.text)).toEqual(["b", "c"]);
});

test("日志过滤大小写不敏感，空查询原样返回", () => {
  const lines = parseLogLines("2026-11-30T02:13:45.000000001Z GET /Health\n");
  expect(filterLogLines(lines, "  ").length).toBe(1);
  expect(filterLogLines(lines, "health").length).toBe(1);
  expect(filterLogLines(lines, "missing").length).toBe(0);
  expect(shortTime("2026-11-30T02:13:45.123456789Z")).toBe("02:13:45");
});

test("正则过滤按整行匹配，非法正则按无匹配处理", () => {
  const lines = parseLogLines(
    "2026-11-30T02:13:45.000000001Z GET /health\n2026-11-30T02:13:46.000000001Z POST /orders\n",
  );
  expect(filterLogLines(lines, "^GET|^POST", { regex: true }).length).toBe(2);
  expect(filterLogLines(lines, "POST /\\w+", { regex: true }).map((line) => line.text)).toEqual([
    "POST /orders",
  ]);
  expect(filterLogLines(lines, "get", { regex: true, caseSensitive: true }).length).toBe(0);
  expect(filterLogLines(lines, "get", { regex: true }).length).toBe(1);
  // 写了一半的 `[`：非法正则不能抛，也不能返回全部行。
  expect(filterLogLines(lines, "[", { regex: true }).length).toBe(0);
});

test("拖拽日志面板的高度被夹在可读区间里", () => {
  expect(clampLogPanelHeight(320)).toBe(320);
  expect(clampLogPanelHeight(10)).toBe(140);
  expect(clampLogPanelHeight(5000)).toBe(900);
  expect(clampLogPanelHeight(Number.NaN)).toBe(240);
  expect(clampLogPanelHeight(321.6)).toBe(322);
});

test("日志正文按时间戳开关拼成编辑器文本", () => {
  const lines = parseLogLines(
    "2026-11-30T02:13:45.000000001Z a\n2026-11-30T02:13:46.000000001Z b\n",
  );
  expect(renderLogText(lines, true)).toBe("02:13:45 a\n02:13:46 b");
  expect(renderLogText(lines, false)).toBe("a\nb");
});

test("本地终端的命令回显不会被当成日志行", () => {
  const lines = parseLogLines(
    "$ docker logs --timestamps --since '2026-11-30T02:13:45Z' 'abc' 2>&1\n2026-11-30T02:13:46.000000001Z real line\n",
  );
  expect(lines.length).toBe(2);
  expect(isCommandEcho(lines[0])).toBe(true);
  expect(isCommandEcho(lines[1])).toBe(false);
});

test("kubectl 命令带命名空间与 tail", () => {
  expect(kubectlPodsCommand("")).toBe("kubectl get pods --all-namespaces -o json");
  expect(kubectlPodsCommand("kube-system")).toBe("kubectl get pods -n 'kube-system' -o json");
  expect(kubectlLogsCommand("default", "web-1")).toBe(
    "kubectl logs -n 'default' 'web-1' --tail=200 2>&1",
  );
});

test("进程列表解析 PID、用户、CPU 与完整命令", () => {
  const rows = parseProcesses("  123 root  12.5  3.4  2-01:02:03 /usr/bin/java -Xmx4g\ninvalid\n");
  expect(rows.length).toBe(1);
  expect(rows[0].id).toBe("123");
  expect(rows[0].subtitle).toContain("CPU 12.5%");
  expect(rows[0].subtitle).toContain("/usr/bin/java -Xmx4g");
});

test("镜像、卷、网络和 Compose 输出解析", () => {
  expect(parseResources("images", '{"Repository":"nginx","Tag":"latest","ID":"abc","CreatedSince":"2 days ago","Size":"200MB"}')).toEqual([
    { id: "abc", title: "nginx:latest", subtitle: "abc · 2 days ago", status: "200MB" },
  ]);
  expect(parseResources("volumes", '{"Name":"data","Driver":"local","Mountpoint":"/var/lib/docker/volumes/data"}')[0].title).toBe("data");
  expect(parseResources("networks", '{"Name":"bridge","ID":"n1","Driver":"bridge","Scope":"local"}')[0].status).toBe("bridge · local");
  expect(parseResources("compose", '[{"Name":"shop","Status":"running(2)","ConfigFiles":"/srv/shop/compose.yml"}]')[0]).toEqual({
    id: "shop",
    title: "shop",
    subtitle: "/srv/shop/compose.yml",
    status: "running(2)",
  });
  expect(resourceCommand("processes")).toContain("--sort=-pcpu");
});

test("kubectl JSON 被解析成 Pod 行（ready / 重启 / 年龄）", () => {
  const pods = parsePods(
    JSON.stringify({
      items: [
        {
          metadata: {
            name: "web-1",
            namespace: "default",
            creationTimestamp: "2026-01-01T00:00:00Z",
          },
          spec: { nodeName: "node-a" },
          status: {
            phase: "Running",
            containerStatuses: [{ ready: true, restartCount: 2 }, { ready: false, restartCount: 1 }],
          },
        },
      ],
    }),
  );
  expect(pods.length).toBe(1);
  expect(pods[0].ready).toBe("1/2");
  expect(pods[0].restarts).toBe("3");
  expect(pods[0].node).toBe("node-a");
  expect(podPhaseTone(pods[0].phase)).toBe("ok");
  expect(podPhaseTone("Pending")).toBe("warn");
  expect(formatAge("2026-01-01T00:00:00Z", Date.parse("2026-01-02T01:00:00Z"))).toBe("1d");
});

test("面板只绑定宿主给的当前连接，排在前面的本地终端不会抢占", () => {
  const local = { sessionId: "local-1", title: "本地终端", kind: "Local", connected: true, rows: 24, cols: 80 };
  const prod = {
    sessionId: "ssh-7-b",
    connectionId: 7,
    title: "prod",
    host: "10.0.0.7",
    kind: "Ssh",
    connected: true,
    rows: 24,
    cols: 80,
  };
  const offline = { sessionId: "ssh-8", connectionId: 8, title: "staging", kind: "Ssh", connected: false, rows: 24, cols: 80 };
  const sessions = [local, prod, offline];

  // 宿主给的是那台 SSH 终端：即便本地终端排在第一个，也只会用它。
  expect(pickSession(sessions, { sessionId: "ssh-7-b" })?.sessionId).toBe("ssh-7-b");
  // SSH 重连换了会话 id 时按连接 id 找回同一台机器。
  expect(pickSession(sessions, { sessionId: "stale", connectionId: 7 })?.sessionId).toBe("ssh-7-b");
  // 没连上的会话不算当前连接。
  expect(pickSession(sessions, { connectionId: 8 })).toBe(null);
  // tab 入口没有“当前连接”。
  expect(pickSession(sessions, null)).toBe(null);
  expect(toTarget(prod)).toEqual({ sessionId: "ssh-7-b", label: "10.0.0.7", ssh: true });
  expect(toTarget(local).ssh).toBe(false);
});

test("面板没有当前连接时只给提示，没有连接切换入口", async () => {
  const app = await openApp({ ...TEST_PARAMS, surface: "panel", panel: "containers", context: null });
  await app.waitFor("text:当前连接不可用");
  expect(app.shows("label:重试")).toBe(true);
  app.dispose();
});
