import { Text, View } from "nsh";
import { Grid, Line, Plot } from "nsh/base/plot";
import { Card, Meter, Row } from "@navop/extension-kit/ui";
import { c, t } from "@navop/extension-kit/theme";
import { formatBytes, formatPercent, formatRate } from "../lib/model";
import type { ResourceSample, SamplePoint } from "../lib/model";

export type NumericField = "cpu" | "user" | "system" | "memory" | "disk" | "received" | "sent";

export function ChartCard(props: {
  title: string;
  subtitle: () => string;
  value: () => string;
  data: () => SamplePoint[];
  field: NumericField;
  color?: number;
  percent?: boolean;
  large?: boolean;
}) {
  return (
    <Card grow title={props.title} hint={props.subtitle()} right={
      <Text style={{ fontSize: 20, fontWeight: "600", color: c.chart(props.color ?? 0), fontVariant: ["tabular-nums"] }}>
        {props.value()}
      </Text>
    }>
      <View style={{ height: props.large ? 230 : 112, minHeight: props.large ? 230 : 112, marginTop: 4 }}>
        <Plot
          data={props.data()}
          x="index"
          y={props.field}
          yScale={props.percent ? { type: "linear", domain: [0, 100] } : {
            type: "linear",
            domain: [0, Math.max(1, ...props.data().map((point) => point[props.field])) * 1.15],
          }}
          interactive={false}
          accessibilityLabel={`${props.title}历史曲线`}
        >
          <Grid ticks={4} style={{ stroke: c.line(), strokeWidth: 1 }} />
          <Line curve="linear" style={{ stroke: c.chart(props.color ?? 0), strokeWidth: 2 }} />
        </Plot>
      </View>
      <Row style={{ justifyContent: "space-between" }}>
        <Text style={t.meta}>较早</Text>
        <Text style={t.meta}>最近 {props.data().length} 个采样点</Text>
      </Row>
    </Card>
  );
}

export function ResourceDetails(props: { sample: () => ResourceSample | null; kind: "cpu" | "memory" | "disk" | "network" }) {
  return (
    <Card title="当前采样">
      {props.kind === "cpu" ? (
        <View style={{ gap: 12 }}>
          <Row wrap gap={24}>
            <Text style={t.body}>{`用户 ${formatPercent(props.sample()?.cpu.user ?? 0)}`}</Text>
            <Text style={t.body}>{`系统 ${formatPercent(props.sample()?.cpu.system ?? 0)}`}</Text>
            <Text style={t.body}>{`空闲 ${formatPercent(100 - (props.sample()?.cpu.total ?? 0))}`}</Text>
          </Row>
          <Meter ratio={(props.sample()?.cpu.total ?? 0) / 100} label="CPU 总负载" tone="info" />
        </View>
      ) : props.kind === "memory" ? (
        <View style={{ gap: 12 }}>
          <Row wrap gap={20}>
            <Text style={t.body}>{`物理内存 ${formatBytes(props.sample()?.memory.total ?? 0)}`}</Text>
            <Text style={t.body}>{`已使用 ${formatBytes(props.sample()?.memory.used ?? 0)}`}</Text>
            <Text style={t.body}>{`空闲 ${formatBytes(props.sample()?.memory.free ?? 0)}`}</Text>
          </Row>
          <Row wrap gap={20}>
            <Text style={t.meta}>{`活跃 ${formatBytes(props.sample()?.memory.active ?? 0)}`}</Text>
            <Text style={t.meta}>{`联动 ${formatBytes(props.sample()?.memory.wired ?? 0)}`}</Text>
            <Text style={t.meta}>{`压缩 ${formatBytes(props.sample()?.memory.compressed ?? 0)}`}</Text>
          </Row>
        </View>
      ) : props.kind === "disk" ? (
        <View style={{ gap: 12 }}>
          <Text style={t.body}>{`挂载点 ${props.sample()?.disk.mount ?? "/"}`}</Text>
          <Meter
            ratio={props.sample()?.disk.total ? (props.sample()?.disk.used ?? 0) / (props.sample()?.disk.total ?? 1) : 0}
            label={`${formatBytes(props.sample()?.disk.used ?? 0)} / ${formatBytes(props.sample()?.disk.total ?? 0)}`}
            caption={`可用 ${formatBytes(props.sample()?.disk.available ?? 0)}`}
            tone="warn"
          />
          <Text style={t.meta}>吞吐量来自 disk0；容量来自根卷。</Text>
        </View>
      ) : (
        <Row wrap gap={24}>
          <Text style={t.body}>{`接收 ${formatRate(props.sample()?.networkRate.received ?? 0)}`}</Text>
          <Text style={t.body}>{`发送 ${formatRate(props.sample()?.networkRate.sent ?? 0)}`}</Text>
          <Text style={t.meta}>{`累计接收 ${formatBytes(props.sample()?.networkTotal.received ?? 0)}`}</Text>
          <Text style={t.meta}>{`累计发送 ${formatBytes(props.sample()?.networkTotal.sent ?? 0)}`}</Text>
        </Row>
      )}
    </Card>
  );
}
