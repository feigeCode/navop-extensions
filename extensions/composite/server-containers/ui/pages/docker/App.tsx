// Docker 面板：在当前服务器上执行 `docker ps` / `docker logs` 与生命周期操作。
//
// 与 com.navop.docker 扩展的分工：那个扩展连 Docker 守护进程（socket/TCP），
// 功能完整；这个面板面向「我已经 SSH 到一台服务器，只想快速看容器」，复用
// 现有终端会话，不要求服务器暴露 Docker 端口。
import { cleanup, effect, Scroll, signal, Text, View } from "nsh";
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
  noConnectionHint,
  nowClock,
  runServerCommand,
  shellQuote,
  type ServerTarget,
} from "../../lib/server";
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
const LOG_TAIL = 200;
/** 日志区高度，点：固定高度让标题行下的 Scroll 有确定的可用空间。 */
const LOG_PANEL_HEIGHT = 180;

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

export function dockerLogsCommand(id: string): string {
  return `docker logs --tail ${LOG_TAIL} ${shellQuote(id)} 2>&1`;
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
  const logs = signal("");
  const logsLoading = signal(false);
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

  // 读一次日志正文。打开与刷新共用：刷新时保留上一次的正文，
  // 正文区域不会闪成空屏，失败也只在正文里替换成错误信息。
  async function loadLogs(containerId: string) {
    const server = current();
    if (!server) return;
    logsLoading.set(true);
    try {
      const result = await runServerCommand(server, dockerLogsCommand(containerId));
      logs.set(result.stdout || result.stderr || "（这个容器还没有日志输出）");
    } catch (failure) {
      logs.set(errorMessage(failure));
    } finally {
      logsLoading.set(false);
    }
  }

  async function openLogs(row: DockerContainer) {
    selectedId.set(row.id);
    logs.set("");
    await loadLogs(row.id);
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
            height: LOG_PANEL_HEIGHT,
            borderTopWidth: 1,
            borderTopColor: c.line(),
            flexDirection: "column",
          }}
        >
          <Row style={{ paddingHorizontal: 12, paddingTop: 6, justifyContent: "space-between" }}>
            <Text style={{ ...t.label, flex: 1 }}>
              {`容器日志（末尾 ${LOG_TAIL} 行${logsLoading() ? " · 刷新中…" : ""}）`}
            </Text>
            <Row gap={4}>
              <IconButton
                glyph="⟳"
                label="刷新日志"
                onPress={() => {
                  const id = selectedId();
                  if (id !== null) void loadLogs(id);
                }}
                disabled={logsLoading()}
              />
              <IconButton glyph="×" label="关闭日志" onPress={() => selectedId.set(null)} />
            </Row>
          </Row>
          {logsLoading() && logs().length === 0 ? (
            <Loading label="正在读取容器日志…" />
          ) : (
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <Text style={{ ...t.mono, fontSize: 11, color: c.text(), paddingHorizontal: 12 }}>
                {logs()}
              </Text>
            </Scroll>
          )}
        </View>
      ) : null}

      <PanelFooter
        left={`${visibleRows().length} / ${rows().length} 个容器`}
        right={updatedAt() ? `更新于 ${updatedAt()}` : ""}
      />
    </PanelBody>
  );
}
