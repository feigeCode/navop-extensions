import { Scroll, signal, Text, View } from "nsh";
import type { TextStyle } from "nsh";
import { Button, ConfirmBar, Empty, KeyValue, Notice, Row, SearchField, Segmented } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { filterProcesses, formatBytes, formatPercent, processName, sortProcesses } from "../lib/model";
import type { ProcessInfo, ProcessSort } from "../lib/model";

function ProcessRow(props: { row: ProcessInfo; selected: () => boolean; onSelect: () => void }) {
  const cell: TextStyle = { ...t.mono, textAlign: "right", fontVariant: ["tabular-nums"] };
  return (
    <Row
      gap={10}
      style={{
        minWidth: 810,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: r.control,
        backgroundColor: props.selected() ? c.hover() : "transparent",
        cursor: "default",
      }}
    >
      <View
        role="button"
        accessibilityLabel={`进程 ${props.row.pid} ${processName(props.row.command)}`}
        accessibilityState={{ selected: props.selected() }}
        onPress={props.onSelect}
        hoverStyle={{ backgroundColor: c.hover() }}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", gap: 10, alignItems: "center" }}
      >
        <Text style={{ ...t.row, flex: 1, minWidth: 0 }}>{processName(props.row.command)}</Text>
        <Text style={{ ...t.monoDim, width: 65, textAlign: "right" }}>{props.row.pid}</Text>
        <Text style={{ ...t.meta, width: 100 }}>{props.row.user}</Text>
        <Text style={{ ...cell, width: 68 }}>{formatPercent(props.row.cpu)}</Text>
        <Text style={{ ...cell, width: 68 }}>{formatPercent(props.row.memory)}</Text>
        <Text style={{ ...cell, width: 82 }}>{formatBytes(props.row.rss)}</Text>
        <Text style={{ ...t.monoDim, width: 85, textAlign: "right" }}>{props.row.elapsed}</Text>
      </View>
    </Row>
  );
}

export default function ProcessesPage(props: {
  rows: () => ProcessInfo[];
  selected: () => number | null;
  onSelect: (pid: number | null) => void;
  confirming: () => boolean;
  onConfirmChange: (value: boolean) => void;
  killing: () => boolean;
  onTerminate: (pid: number) => void;
  message: () => string;
}) {
  const query = signal("");
  const sort = signal<ProcessSort>("cpu");
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column", gap: 10, padding: 14 }}>
      <Row wrap style={{ justifyContent: "space-between" }}>
        <SearchField value={query()} onChange={query.set} placeholder="搜索 PID、用户或命令" width={280} />
        <Segmented<ProcessSort>
          value={sort()}
          onChange={sort.set}
          size="small"
          options={[
            { value: "cpu", label: "CPU" },
            { value: "memory", label: "内存" },
            { value: "pid", label: "PID" },
            { value: "command", label: "名称" },
          ]}
        />
      </Row>
      {props.message() ? <Notice message={props.message()} tone={props.message().startsWith("已") ? "ok" : "danger"} /> : null}
      <View style={{ flex: 1, minHeight: 180, borderWidth: 1, borderColor: c.line(), borderRadius: r.card, overflow: "hidden" }}>
        <Scroll horizontal style={{ flex: 1, minHeight: 0 }}>
          <View style={{ minWidth: 830, flex: 1, minHeight: 0, flexDirection: "column" }}>
            <Row gap={10} style={{ minWidth: 810, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: c.panel() }}>
              <Text style={{ ...t.label, flex: 1 }}>进程名称</Text>
              <Text style={{ ...t.label, width: 65, textAlign: "right" }}>PID</Text>
              <Text style={{ ...t.label, width: 100 }}>用户</Text>
              <Text style={{ ...t.label, width: 68, textAlign: "right" }}>CPU</Text>
              <Text style={{ ...t.label, width: 68, textAlign: "right" }}>内存</Text>
              <Text style={{ ...t.label, width: 82, textAlign: "right" }}>RSS</Text>
              <Text style={{ ...t.label, width: 85, textAlign: "right" }}>运行时间</Text>
            </Row>
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ padding: 4 }}>
                {() => {
                  const rows = sortProcesses(filterProcesses(props.rows(), query()), sort());
                  if (rows.length === 0) return <Empty title="没有匹配的进程" hint={query() ? "换一个搜索词试试。" : "等待下一次采样。"} />;
                  return rows.slice(0, 200).map((row) => (
                    <ProcessRow row={row} selected={() => props.selected() === row.pid} onSelect={() => props.onSelect(row.pid)} />
                  ));
                }}
              </View>
            </Scroll>
          </View>
        </Scroll>
      </View>
      {() => {
        const selected = props.rows().find((row) => row.pid === props.selected());
        if (!selected) return <Text style={t.meta}>选择一行查看详情。最多显示排序后的前 200 个进程。</Text>;
        return (
          <View style={{ gap: 8, padding: 12, borderWidth: 1, borderColor: c.line(), borderRadius: r.card, backgroundColor: c.panel() }}>
            <Row style={{ justifyContent: "space-between" }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={t.h2}>{processName(selected.command)}</Text>
                <Text style={t.monoDim}>{selected.command}</Text>
              </View>
              <Button label="结束进程…" tone="danger" small disabled={props.killing()} onPress={() => props.onConfirmChange(true)} />
            </Row>
            <KeyValue columns={2} rows={[
              ["PID / PPID", `${selected.pid} / ${selected.ppid}`],
              ["用户 / 状态", `${selected.user} / ${selected.state}`],
              ["CPU / 内存", `${formatPercent(selected.cpu)} / ${formatPercent(selected.memory)}`],
              ["RSS / 运行时间", `${formatBytes(selected.rss)} / ${selected.elapsed}`],
            ]} />
            {props.confirming() ? (
              <ConfirmBar
                message={`确定向 ${processName(selected.command)}（PID ${selected.pid}）发送 SIGTERM？未保存的数据可能丢失。`}
                confirmLabel="确认结束"
                busy={props.killing()}
                onCancel={() => props.onConfirmChange(false)}
                onConfirm={() => props.onTerminate(selected.pid)}
              />
            ) : null}
          </View>
        );
      }}
    </View>
  );
}
