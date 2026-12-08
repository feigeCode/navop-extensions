// Docker 面板：在当前服务器上执行 `docker ps` / `docker logs` 与生命周期操作。
//
// 与 com.navop.docker 扩展的分工：那个扩展连 Docker 守护进程（socket/TCP），
// 功能完整；这个面板面向「我已经 SSH 到一台服务器，只想快速看容器」，复用
// 现有终端会话，不要求服务器暴露 Docker 端口。
import { cleanup, effect, PanResponder, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  Badge,
  Button,
  ConfirmBar,
  IconButton,
  ListRow,
  LoadError,
  Loading,
  Notice,
  Row,
  Segmented,
} from "../../lib/ui";
import { c, t } from "../../lib/theme";
import { errorMessage } from "../../lib/format";
import {
  commandFailure,
  currentServerTarget,
  hostConnection,
  noConnectionHint,
  nowClock,
  runServerCommand,
  shellQuote,
  type ServerTarget,
} from "../../lib/server";
import { clampLogPanelHeight, createLogTail } from "../../lib/logs";
import { maximizePanel, openApp, params } from "../../lib/navop";
import { LogConsole } from "../../components/log-console";
import { NoTarget, PanelBody, PanelFooter } from "../../lib/panel";

export type DockerContainer = {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
};

const REFRESH_MS = 5000;
/** 日志区高度，点：固定高度让标题行下的 Scroll 有确定的可用空间。 */
const LOG_PANEL_INITIAL_HEIGHT = 240;

/** `docker ps --format '{{json .}}'` 每行一个 JSON 对象；坏行跳过而不是整页失败。 */
export function parseContainers(stdout: string): DockerContainer[] {
  const rows: DockerContainer[] = [];
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const value = JSON.parse(trimmed) as Record<string, unknown>;
      const read = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : "");
      rows.push({
        id: read("ID"),
        name: read("Names") || read("Name") || read("ID"),
        image: read("Image"),
        state: read("State").toLowerCase(),
        status: read("Status"),
        ports: read("Ports"),
      });
    } catch {
      // 单个容器的输出异常不应拖垮整列。
    }
  }
  return rows;
}

export function containerStateTone(state: string): "ok" | "warn" | "danger" | "neutral" {
  if (state === "running") return "ok";
  if (state === "paused" || state === "restarting") return "warn";
  if (state === "exited" || state === "dead") return "danger";
  return "neutral";
}

export function dockerListCommand(all: boolean): string {
  return `docker ps${all ? " -a" : ""} --format '{{json .}}'`;
}

export function dockerActionCommand(action: string, id: string): string {
  return `docker ${action} ${shellQuote(id)}`;
}

export default function DockerPanel() {
  // 面板只跟随打开它的终端：这里存的就是宿主给的当前连接，没有切换入口。
  const current = signal<ServerTarget | null>(null);
  const rows = signal<DockerContainer[]>([]);
  const showAll = signal("all");
  const query = signal("");
  const loading = signal(true);
  const busy = signal(false);
  const error = signal<string | null>(null);
  const updatedAt = signal("");
  const autoRefresh = signal(false);
  const selectedId = signal<string | null>(null);
  const selectedName = signal("");
  // 日志跟随：面板常驻轮询新行，切容器/关日志时 reset。
  const tail = createLogTail();
  // 日志面板的高度跟着分隔条拖拽走：往上抬看更多行，往下压把列表露出来。
  const logHeight = signal(LOG_PANEL_INITIAL_HEIGHT);
  /** 面板里的日志是否已经原地放大（决定放大按钮的箭头方向）。 */
  const logExpanded = signal(false);
  const logDragOrigin = { current: LOG_PANEL_INITIAL_HEIGHT };
  const logResize = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      logDragOrigin.current = logHeight();
    },
    onPanResponderMove: (_event, gesture) => {
      logHeight.set(clampLogPanelHeight(logDragOrigin.current - gesture.dy));
    },
  });
  const pendingAction = signal<{ action: string; id: string; name: string } | null>(null);
  const actionBusy = signal(false);
  let seq = 0;

  function visibleRows(): DockerContainer[] {
    const needle = query().trim().toLowerCase();
    if (needle.length === 0) return rows();
    return rows().filter((row) =>
      `${row.name} ${row.image} ${row.id}`.toLowerCase().includes(needle),
    );
  }

  async function load(force = false) {
    const server = current();
    if (!server) return;
    if (busy() && !force) return;
    const mine = ++seq;
    busy.set(true);
    if (rows().length === 0) loading.set(true);
    try {
      const result = await runServerCommand(server, dockerListCommand(showAll() === "all"));
      if (mine !== seq) return;
      const failure = commandFailure(result, "docker ps 失败");
      if (failure !== null) {
        error.set(failure);
      } else {
        rows.set(parseContainers(result.stdout));
        error.set(null);
        updatedAt.set(nowClock());
      }
    } catch (failure) {
      if (mine !== seq) return;
      error.set(errorMessage(failure));
    } finally {
      if (mine === seq) {
        busy.set(false);
        loading.set(false);
      }
    }
  }

  async function resolveTarget() {
    loading.set(true);
    try {
      const resolved = await currentServerTarget();
      current.set(resolved);
      if (!resolved) {
        loading.set(false);
        return;
      }
      await load(true);
    } catch (failure) {
      error.set(errorMessage(failure));
      loading.set(false);
    }
  }

  // 打开一个容器的日志：先清空旧正文，再拉首帧；后续增量由下面的 effect 轮询。
  async function openLogs(row: DockerContainer) {
    tail.reset();
    selectedId.set(row.id);
    selectedName.set(row.name);
    await tail.pull(current(), row.id);
  }

  function closeLogs() {
    tail.stop();
    tail.reset();
    selectedId.set(null);
    selectedName.set("");
  }

  /**
   * 放大日志：面板里原地铺满终端内容区（宿主 `App.maximize()`，复用同一份
   * 页面实例，不重连、不新开页签）；没有面板容器时退回全宽页签。
   */
  function expandLogs() {
    const id = selectedId();
    if (id === null) return;
    if (params.surface === "panel") {
      void maximizePanel().then((maximized) => logExpanded.set(maximized));
      return;
    }
    void openApp({
      route: `logs:${id}`,
      context: {
        ...(hostConnection() ?? {}),
        containerId: id,
        containerName: selectedName(),
      },
    });
  }

  async function runAction() {
    const pending = pendingAction();
    const server = current();
    if (!pending || !server) return;
    actionBusy.set(true);
    try {
      const result = await runServerCommand(server, dockerActionCommand(pending.action, pending.id));
      const failure = commandFailure(result, `docker ${pending.action} 失败`);
      if (failure !== null) {
        error.set(failure);
      } else {
        error.set(null);
        pendingAction.set(null);
      }
      await load(true);
    } catch (failure) {
      error.set(errorMessage(failure));
    } finally {
      actionBusy.set(false);
    }
  }

  effect(() => {
    if (selectedId() === null) return;
    tail.start(() => ({ server: current(), containerId: selectedId() }));
    cleanup(() => tail.stop());
  });

  effect(() => {
    if (!autoRefresh()) return;
    const timer = setInterval(() => void load(), REFRESH_MS);
    cleanup(() => clearInterval(timer));
  });

  void resolveTarget();

  return (
    <PanelBody>
      <Row
        gap={8}
        style={{
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: c.line(),
          flexShrink: 0,
        }}
      >
        <Text style={{ ...t.h2, flex: 1 }}>
          {`服务器容器${current() ? ` · ${current()?.label}` : ""}`}
        </Text>
        <Button
          label={autoRefresh() ? "停止刷新" : "自动刷新"}
          small
          tone={autoRefresh() ? "primary" : "ghost"}
          onPress={() => autoRefresh.set(!autoRefresh())}
        />
        <IconButton glyph="⟳" label="刷新容器" onPress={() => void load(true)} disabled={busy()} />
      </Row>

      <Row gap={8} style={{ paddingHorizontal: 12, paddingVertical: 8, flexShrink: 0 }}>
        <Segmented
          options={[
            { value: "running", label: "运行中" },
            { value: "all", label: "全部" },
          ]}
          value={showAll()}
          size="small"
          onChange={(value) => {
            showAll.set(value);
            void load(true);
          }}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: 26,
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: c.hover(),
            justifyContent: "center",
          }}
        >
          <Input
            value={query()}
            placeholder="按名称 / 镜像 / id 过滤"
            accessibilityLabel="过滤容器"
            onChange={(event) => query.set(event.value)}
            style={{
              fontSize: 11.5,
              color: c.text(),
              placeholderColor: c.muted(),
              caretColor: c.text(),
              borderWidth: 0,
              backgroundColor: "transparent",
            }}
          />
        </View>
      </Row>

      {pendingAction() !== null ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
          <ConfirmBar
            message={`确认在 ${current()?.label ?? "当前服务器"} 上 ${pendingAction()?.action} 容器 ${pendingAction()?.name}？`}
            confirmLabel={pendingAction()?.action ?? ""}
            busy={actionBusy()}
            onConfirm={() => void runAction()}
            onCancel={() => pendingAction.set(null)}
          />
        </View>
      ) : null}

      {error() !== null ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>
          <Notice message={error() ?? ""} tone="danger" />
        </View>
      ) : null}

      {current() === null && !loading() ? (
        <NoTarget hint={noConnectionHint()} onRetry={() => void resolveTarget()} />
      ) : loading() && rows().length === 0 ? (
        <Loading label="正在执行 docker ps…" />
      ) : error() !== null && rows().length === 0 ? (
        <LoadError message={error() ?? ""} onRetry={() => void load(true)} />
      ) : (
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ flexDirection: "column", paddingHorizontal: 6, paddingVertical: 4 }}>
            {visibleRows().length === 0 ? (
              <Text style={{ ...t.meta, padding: 12 }}>
                {rows().length === 0 ? "这个服务器上没有匹配的容器。" : "没有匹配过滤条件的容器。"}
              </Text>
            ) : (
              visibleRows().map((row) => (
                <View style={{ borderBottomWidth: 1, borderBottomColor: c.line() }}>
                  <ListRow
                    title={row.name}
                    subtitle={`${row.image} · ${row.status || row.state} · ${row.id}`}
                    leading={<Badge text={row.state || "unknown"} tone={containerStateTone(row.state)} dot />}
                  />
                  {row.ports ? (
                    <Text style={{ ...t.mono, fontSize: 10.5, color: c.muted(), paddingHorizontal: 8, paddingBottom: 4 }}>
                      {`端口  ${row.ports}`}
                    </Text>
                  ) : null}
                  <Row gap={6} style={{ paddingHorizontal: 8, paddingBottom: 6 }} wrap>
                    <Button label="日志" small onPress={() => void openLogs(row)} />
                    {row.state === "running" ? (
                      <Button
                        label="重启"
                        small
                        onPress={() =>
                          pendingAction.set({ action: "restart", id: row.id, name: row.name })
                        }
                      />
                    ) : null}
                    {row.state === "running" ? (
                      <Button
                        label="停止"
                        small
                        tone="danger"
                        onPress={() => pendingAction.set({ action: "stop", id: row.id, name: row.name })}
                      />
                    ) : (
                      <Button
                        label="启动"
                        small
                        onPress={() => pendingAction.set({ action: "start", id: row.id, name: row.name })}
                      />
                    )}
                  </Row>
                </View>
              ))
            )}
          </View>
        </Scroll>
      )}

      {selectedId() !== null ? (
        <View
          style={{
            // 面板再矮也压得住：高度不够时先压日志区，不把列表和页脚挤出面板。
            flexShrink: 1,
            // 日志区必须先有确定高度：里面的 Scroll 是滚动容器，不参与父级的内容测量，
            // 只写 maxHeight 的话这一块会缩成标题行高，日志正文高度为 0（issue #623）。
            height: logHeight(),
            borderTopWidth: 1,
            borderTopColor: c.line(),
            flexDirection: "column",
          }}
        >
          <View
            {...logResize.panHandlers}
            style={{
              flexShrink: 0,
              height: 8,
              cursor: "row-resize",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ width: 36, height: 2, backgroundColor: c.line() }} />
          </View>
          <LogConsole
            compact
            tail={tail}
            title={`容器日志 · ${selectedName() || selectedId() || ""}`}
            onPull={() => void tail.pull(current(), selectedId())}
            onLoadRange={(since, until) => {
              const server = current();
              const id = selectedId();
              if (server && id !== null) void tail.loadRange(server, id, since, until);
            }}
            onBackToLive={() => tail.backToLive(current(), selectedId())}
            onExpand={expandLogs}
            expanded={logExpanded()}
            expandLabel={params.surface === "panel" ? "放大面板" : "在页签中打开"}
            onClose={closeLogs}
          />
        </View>
      ) : null}

      <PanelFooter
        left={`${visibleRows().length} / ${rows().length} 个容器`}
        right={updatedAt() ? `更新于 ${updatedAt()}` : ""}
      />
    </PanelBody>
  );
}
