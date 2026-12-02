import { effect, mount, Scroll, signal, Text, untracked, View } from "nsh";
import process from "process";
import { Badge, Button, LoadError, Loading, Notice, Row } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { ChartCard, ResourceDetails } from "./components/resources";
import ProcessesPage from "./components/processes";
import { collectProcesses, collectSample, errorMessage, terminateProcess } from "./lib/io";
import { appendHistory, formatBytes, formatPercent, formatRate } from "./lib/model";
import type { ProcessInfo, ResourceSample, SamplePoint } from "./lib/model";

const PAGES = [
  { id: "overview", label: "概览" },
  { id: "cpu", label: "CPU" },
  { id: "memory", label: "内存" },
  { id: "disk", label: "磁盘" },
  { id: "network", label: "网络" },
  { id: "processes", label: "进程" },
] as const;
type PageId = typeof PAGES[number]["id"];
const clock = (time: number) => new Date(time).toLocaleTimeString("zh-CN", { hour12: false });

export default function ActivityMonitor() {
  const active = signal<PageId>("overview");
  const autoRefresh = signal(true);
  const refreshing = signal(false);
  const loading = signal(true);
  const sample = signal<ResourceSample | null>(null);
  const history = signal<SamplePoint[]>([]);
  const processes = signal<ProcessInfo[]>([]);
  const error = signal("");
  const selected = signal<number | null>(null);
  const confirming = signal(false);
  const killing = signal(false);
  const actionMessage = signal("");
  let disposed = false;

  async function refresh(): Promise<void> {
    if (refreshing() || disposed) return;
    refreshing.set(true);
    const [resources, list] = await Promise.allSettled([
      collectSample(process.run, untracked(sample)),
      collectProcesses(process.run),
    ]);
    if (disposed) return;
    const failures: string[] = [];
    if (resources.status === "fulfilled") {
      sample.set(resources.value);
      history.update((rows) => appendHistory(rows, resources.value));
    } else {
      failures.push(`资源采样：${errorMessage(resources.reason)}`);
    }
    if (list.status === "fulfilled") processes.set(list.value);
    else failures.push(`进程列表：${errorMessage(list.reason)}`);
    error.set(failures.join("；"));
    loading.set(false);
    refreshing.set(false);
  }

  async function terminate(pid: number): Promise<void> {
    if (killing()) return;
    killing.set(true);
    actionMessage.set("");
    try {
      await terminateProcess(pid, process.run);
      actionMessage.set(`已向 PID ${pid} 发送 SIGTERM`);
      confirming.set(false);
      selected.set(null);
      await refresh();
    } catch (failure) {
      actionMessage.set(`结束失败：${errorMessage(failure)}`);
    } finally {
      if (!disposed) killing.set(false);
    }
  }

  if (process.platform !== "macos") {
    return <View style={{ flex: 1, backgroundColor: c.bg(), padding: 20 }}>
      <Notice message="当前版本仅支持 macOS。" tone="warn" />
    </View>;
  }

  effect(() => {
    void untracked(refresh);
    const timer = setInterval(() => {
      if (untracked(autoRefresh)) void untracked(refresh);
    }, 2500);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  });

  const memoryPercent = () => sample()?.memory.total ? (sample()?.memory.used ?? 0) / (sample()?.memory.total ?? 1) * 100 : 0;
  const sampleTime = () => sample() ? `更新于 ${clock(sample()?.at ?? 0)}` : "正在建立采样基线";

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column", backgroundColor: c.bg() }}>
      <View style={{ flexShrink: 0, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 9, borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: c.panel(), gap: 10 }}>
        <Row wrap style={{ justifyContent: "space-between" }}>
          <Row gap={8}>
            <Text style={{ ...t.h1, fontSize: 16 }}>活动监视器</Text>
            <Badge text="本机 · macOS" tone="info" dot />
          </Row>
          <Row gap={6}>
            <Text style={t.meta}>{sampleTime()}</Text>
            <Button label={autoRefresh() ? "暂停" : "继续"} small onPress={() => autoRefresh.update((value) => !value)} />
            <Button label={refreshing() ? "采样中…" : "立即刷新"} small disabled={refreshing()} onPress={() => void refresh()} />
          </Row>
        </Row>
        <Scroll horizontal style={{ flexShrink: 0 }}>
          <Row gap={4}>
            {PAGES.map((page) => (
              <View
                role="button"
                accessibilityLabel={`监视页 ${page.label}`}
                accessibilityState={{ selected: active() === page.id }}
                onPress={() => active.set(page.id)}
                hoverStyle={{ backgroundColor: c.hover() }}
                style={{
                  height: 28, paddingHorizontal: 12, justifyContent: "center", borderRadius: r.control,
                  backgroundColor: active() === page.id ? c.hover() : "transparent",
                  borderBottomWidth: active() === page.id ? 2 : 0, borderBottomColor: c.accent(),
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: active() === page.id ? "600" : "400", color: active() === page.id ? c.text() : c.muted() }}>{page.label}</Text>
              </View>
            ))}
          </Row>
        </Scroll>
      </View>
      {error() ? <View style={{ paddingHorizontal: 14, paddingTop: 8 }}><LoadError message={error()} onRetry={() => void refresh()} /></View> : null}
      {loading() && active() !== "processes" ? <Loading label="正在采集本机资源，首次采样约需 1 秒…" /> : active() === "processes" ? (
        <ProcessesPage
          rows={processes}
          selected={selected}
          onSelect={(pid) => { selected.set(pid); confirming.set(false); actionMessage.set(""); }}
          confirming={confirming}
          onConfirmChange={confirming.set}
          killing={killing}
          onTerminate={(pid) => void terminate(pid)}
          message={actionMessage}
        />
      ) : (
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ padding: 14, gap: 12, flexDirection: "column" }}>
            {active() === "overview" ? (
              <>
                <Row gap={12} align="stretch">
                  <ChartCard title="CPU" subtitle={() => "总使用率 · 用户 + 系统"} value={() => formatPercent(sample()?.cpu.total ?? 0)} data={history} field="cpu" percent />
                  <ChartCard title="内存" subtitle={() => `${formatBytes(sample()?.memory.used ?? 0)} / ${formatBytes(sample()?.memory.total ?? 0)}`} value={() => formatPercent(memoryPercent())} data={history} field="memory" color={1} percent />
                </Row>
                <Row gap={12} align="stretch">
                  <ChartCard title="磁盘" subtitle={() => "disk0 吞吐量"} value={() => formatRate(sample()?.diskRate ?? 0)} data={history} field="disk" color={3} />
                  <ChartCard title="网络" subtitle={() => "接收速率 · 物理链路口"} value={() => formatRate(sample()?.networkRate.received ?? 0)} data={history} field="received" color={2} />
                </Row>
              </>
            ) : active() === "cpu" ? (
              <>
                <ChartCard large title="CPU 使用率" subtitle={() => "总使用率 · 0—100%"} value={() => formatPercent(sample()?.cpu.total ?? 0)} data={history} field="cpu" percent />
                <ResourceDetails kind="cpu" sample={sample} />
              </>
            ) : active() === "memory" ? (
              <>
                <ChartCard large title="内存压力" subtitle={() => "已用物理内存占比，不等同于系统内存压力"} value={() => formatPercent(memoryPercent())} data={history} field="memory" color={1} percent />
                <ResourceDetails kind="memory" sample={sample} />
              </>
            ) : active() === "disk" ? (
              <>
                <ChartCard large title="磁盘吞吐量" subtitle={() => "disk0 · 读取与写入合计"} value={() => formatRate(sample()?.diskRate ?? 0)} data={history} field="disk" color={3} />
                <ResourceDetails kind="disk" sample={sample} />
              </>
            ) : (
              <>
                <ChartCard large title="网络接收" subtitle={() => "物理链路口合计，不含回环与隧道"} value={() => formatRate(sample()?.networkRate.received ?? 0)} data={history} field="received" color={2} />
                <ChartCard large title="网络发送" subtitle={() => "物理链路口合计，不含回环与隧道"} value={() => formatRate(sample()?.networkRate.sent ?? 0)} data={history} field="sent" color={4} />
                <ResourceDetails kind="network" sample={sample} />
              </>
            )}
            <Text style={t.meta}>每 2.5 秒采样，保留最近 60 点（约 2 分钟）。所有数据只留在本机。</Text>
          </View>
        </Scroll>
      )}
    </View>
  );
}

mount(ActivityMonitor);
