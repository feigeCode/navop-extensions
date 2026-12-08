// 容器日志页签：面板里点「放大」后用 `openApp({ route: "logs:<id>" })` 打开，
// 全宽、可搜索、可暂停跟随。连接事实由面板通过 `openApp({ context })` 带过来
// （页签只在新建时收到 context，所以路由里带容器 id，一个容器一个页签）。
import { cleanup, effect, signal, Text, View } from "nsh";
import { Loading } from "../../lib/ui";
import { c, t } from "../../lib/theme";
import { params } from "../../lib/navop";
import { contextTarget, currentServerTarget, noConnectionHint, type ServerTarget } from "../../lib/server";
import { createLogTail, LOG_FOLLOW_MS } from "../../lib/logs";
import { LogConsole } from "../../components/log-console";
import { NoTarget, PanelBody } from "../../lib/panel";

/** 页签上下文里面板额外塞的字段。 */
type LogsContext = { containerId?: string | null; containerName?: string | null };

/** 页签首帧多拉一些：全宽视图就是用来翻历史的。 */
const PAGE_TAIL_LINES = 1000;

export default function ContainerLogsPage(props: { containerId: string }) {
  const target = signal<ServerTarget | null>(null);
  const loading = signal(true);
  const tail = createLogTail({ tail: PAGE_TAIL_LINES });
  const context = params.context as LogsContext | null | undefined;
  const name = context?.containerName ?? "";

  async function resolve() {
    loading.set(true);
    // 面板带来的上下文优先（页签里没有会话列表也能直接定位到那台机器）；
    // 直接开页签（没有上下文）时退回当前第一个已连接会话。
    const resolved = contextTarget() ?? (await currentServerTarget());
    target.set(resolved);
    loading.set(false);
    if (!resolved) return;
    tail.reset();
    await tail.pull(resolved, props.containerId);
    tail.start(() => ({ server: resolved, containerId: props.containerId }));
  }

  // 页签关闭时停掉轮询，否则 interval 会一直挂在页面外面。
  effect(() => {
    cleanup(() => tail.stop());
  });

  void resolve();

  if (target() === null) {
    return loading() ? (
      <PanelBody>
        <Loading label="正在连接终端…" />
      </PanelBody>
    ) : (
      <PanelBody>
        <NoTarget hint={noConnectionHint()} onRetry={() => void resolve()} />
      </PanelBody>
    );
  }

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        flexDirection: "column",
        backgroundColor: c.bg(),
      }}
    >
      <LogConsole
        tail={tail}
        title={`容器日志 · ${name || props.containerId}`}
        subtitle={target()?.label ? `来源 ${target()?.label}` : ""}
        onPull={() => void tail.pull(target(), props.containerId)}
        onLoadRange={(since, until) => {
          const server = target();
          if (server) void tail.loadRange(server, props.containerId, since, until);
        }}
        onBackToLive={() => tail.backToLive(target(), props.containerId)}
      />
      <View
        style={{
          flexShrink: 0,
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderTopWidth: 1,
          borderTopColor: c.line(),
        }}
      >
        <Text style={t.meta}>
          {`实时跟随（流式优先，轮询兜底 ${LOG_FOLLOW_MS / 1000}s）· 首帧 ${PAGE_TAIL_LINES} 行 · 暂停后不再自动滚动`}
        </Text>
      </View>
    </View>
  );
}
