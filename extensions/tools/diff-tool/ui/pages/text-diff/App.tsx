// 独立文本对比工作台：输入与结果分屏，所有计算均在本地完成。
import { Clipboard, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { errorMessage } from "@navop/extension-kit/format";
import { c, r, t } from "@navop/extension-kit/theme";
import { Badge, Button, Empty, Notice, Row, Segmented, Stack } from "@navop/extension-kit/ui";
import {
  createUnifiedPatch,
  diffTexts,
  MAX_DIFF_CELLS,
  MAX_TOTAL_LINES,
  highlightLinePair,
  toSideBySideRows,
  type DiffOptions,
  type DiffResult,
  type DiffRow,
  type SideBySideRow,
  type TextRange,
} from "./diff";

type Screen = "edit" | "result";
type ViewMode = "split" | "unified";
type Cell = { kind: "same" | "delete" | "add"; text: string; number: number } | null;
type Collapsed<T> = { type: "row"; row: T } | { type: "gap"; count: number };

function lineCount(text: string): number {
  return text.length === 0 ? 0 : text.split(/\r\n?|\n/).length;
}

/** 仅影响展示：相同行折叠成分隔条，不改变统计和复制的 Patch。 */
function collapseUnchanged<T>(rows: T[], isSame: (row: T) => boolean, changesOnly: boolean): Collapsed<T>[] {
  if (!changesOnly) return rows.map((row) => ({ type: "row", row }));
  const output: Collapsed<T>[] = [];
  let hidden = 0;
  for (const row of rows) {
    if (isSame(row)) {
      hidden += 1;
      continue;
    }
    if (hidden > 0) output.push({ type: "gap", count: hidden });
    hidden = 0;
    output.push({ type: "row", row });
  }
  if (hidden > 0) output.push({ type: "gap", count: hidden });
  return output;
}

function Toggle(props: {
  label: string;
  value: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <View
      role="switch"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.value, disabled: props.disabled === true }}
      onPress={props.disabled === true ? undefined : props.onChange}
      hoverStyle={{ backgroundColor: props.disabled === true ? "transparent" : c.hover() }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: r.control,
        opacity: props.disabled === true ? 0.45 : 1,
      }}
    >
      <View
        style={{
          width: 28,
          height: 16,
          padding: 2,
          borderRadius: r.pill,
          backgroundColor: props.value ? c.accent() : c.hover(),
          borderWidth: props.value ? 0 : 1,
          borderColor: c.line(),
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: r.pill,
            alignSelf: props.value ? "flex-end" : "flex-start",
            backgroundColor: props.value ? c.accentText() : c.muted(),
          }}
        />
      </View>
      <Text style={{ fontSize: 11.5, color: props.value ? c.text() : c.muted(), numberOfLines: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

function SourceEditor(props: {
  title: string;
  placeholder: string;
  testID: string;
  read: () => string;
  write: (value: string) => void;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexBasis: 320,
        minWidth: 280,
        minHeight: 320,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <Row gap={8} style={{ minHeight: 22 }}>
        <Text style={{ ...t.h2, numberOfLines: 1 }}>{props.title}</Text>
        <Text style={{ ...t.meta, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
          {`${lineCount(props.read())} 行 · ${props.read().length} 字符`}
        </Text>
      </Row>
      <View
        style={{
          flex: 1,
          minHeight: 300,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: r.control,
          borderWidth: 1,
          borderColor: c.field(),
          backgroundColor: c.panel(),
        }}
      >
        <Input
          testID={props.testID}
          accessibilityLabel={`${props.title}输入`}
          value={props.read()}
          placeholder={props.placeholder}
          multiline
          onChange={(event: string | { value: string }) =>
            props.write(typeof event === "string" ? event : event.value)
          }
          style={{
            flex: 1,
            minHeight: 278,
            fontSize: 12.5,
            lineHeight: 20,
            paddingHorizontal: 0,
            borderWidth: 0,
            backgroundColor: "transparent",
          }}
        />
      </View>
    </View>
  );
}

type DiffKind = "same" | "delete" | "add" | "hunk";

function changeColor(kind: "same" | "delete" | "add"): string {
  return kind === "delete" ? c.danger() : kind === "add" ? c.chart(1) : c.muted();
}

function CodeText(props: { text: string; kind: DiffKind; ranges?: TextRange[]; testID?: string }) {
  const emphasized = props.kind === "add" || props.kind === "delete";
  const strong = props.kind === "add" ? "rgba(46, 160, 67, 0.38)" : "rgba(248, 81, 73, 0.38)";
  const ranges = [...(props.ranges ?? [])].sort((left, right) => left.start - right.start);
  const segments: Array<{ text: string; changed: boolean }> = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(props.text.length, range.start));
    const end = Math.max(start, Math.min(props.text.length, range.end));
    if (start > cursor) segments.push({ text: props.text.slice(cursor, start), changed: false });
    if (end > start) segments.push({ text: props.text.slice(start, end), changed: true });
    cursor = end;
  }
  if (cursor < props.text.length || segments.length === 0) segments.push({ text: props.text.slice(cursor), changed: false });
  return (
    <Text testID={props.testID} style={{ ...t.mono, flex: 1, minWidth: 0, lineHeight: 22, userSelect: "text", color: c.text() }}>
      {segments.map((segment) => <Text style={{
        color: props.kind === "hunk" ? c.accent() : emphasized ? changeColor(props.kind) : c.text(),
        backgroundColor: segment.changed ? strong : undefined,
        borderRadius: segment.changed ? 2 : 0,
      }}>{segment.text || "（空行）"}</Text>)}
    </Text>
  );
}

function SplitCell(props: { cell: Cell; ranges?: TextRange[]; side: "left" | "right" }) {
  return (
    <Row
      gap={5}
      align="flex-start"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 28,
        paddingVertical: 4,
        paddingHorizontal: 7,
        borderLeftWidth: 0,
        borderLeftColor: "transparent",
        backgroundColor: props.cell === null || props.cell.kind === "same" ? "transparent" : props.cell.kind === "delete" ? "rgba(248, 81, 73, 0.14)" : "rgba(46, 160, 67, 0.14)",
      }}
    >
      <Text
        style={{
          ...t.monoDim,
          width: 34,
          flexShrink: 0,
          textAlign: "right",
          lineHeight: 19,
          color: props.cell === null ? c.muted() : changeColor(props.cell.kind),
          numberOfLines: 1,
        }}
      >
        {props.cell === null ? "" : String(props.cell.number)}
      </Text>
      <Text
        style={{
          ...t.mono,
          width: 12,
          flexShrink: 0,
          lineHeight: 19,
          color: props.cell === null ? c.muted() : changeColor(props.cell.kind),
          numberOfLines: 1,
        }}
      >
        {props.cell?.kind === "delete" ? "−" : props.cell?.kind === "add" ? "+" : " "}
      </Text>
      <Text style={{ ...t.mono, width: 12, flexShrink: 0, color: props.cell === null ? "transparent" : changeColor(props.cell.kind), fontWeight: "600" }}>
        {props.cell?.kind === "delete" ? "-" : props.cell?.kind === "add" ? "+" : " "}
      </Text>
      {props.cell === null ? <View style={{ flex: 1 }} /> : <CodeText text={props.cell.text} kind={props.cell.kind} ranges={props.ranges} testID={`diff-${props.side}-${props.cell.number}`} />}
    </Row>
  );
}

function SplitLine(props: { row: SideBySideRow }) {
  return (
    <Row gap={0} align="stretch" style={{ borderBottomWidth: 1, borderBottomColor: c.line() }}>
      <SplitCell cell={props.row.left} side="left" ranges={props.row.highlight?.removed} />
      <View style={{ width: 1, backgroundColor: c.line(), alignSelf: "stretch" }} />
      <SplitCell cell={props.row.right} side="right" ranges={props.row.highlight?.added} />
    </Row>
  );
}

function UnifiedLine(props: { row: DiffRow; paired?: { removed: TextRange[]; added: TextRange[] } }) {
  const kind = props.row.kind;
  const text = kind === "add" ? props.row.right : props.row.left;
  return (
    <Row
      gap={5}
      align="flex-start"
      style={{
        minHeight: 28,
        paddingVertical: 4,
        paddingHorizontal: 8,
        borderLeftWidth: 0,
        borderLeftColor: "transparent",
        borderBottomWidth: 1,
        borderBottomColor: c.line(),
        backgroundColor: kind === "same" ? "transparent" : kind === "delete" ? "rgba(248, 81, 73, 0.14)" : kind === "add" ? "rgba(46, 160, 67, 0.14)" : "rgba(59, 130, 246, 0.12)",
      }}
    >
      <Text style={{ ...t.monoDim, width: 38, flexShrink: 0, textAlign: "right", lineHeight: 19, numberOfLines: 1 }}>
        {props.row.leftNumber === null ? "" : String(props.row.leftNumber)}
      </Text>
      <Text style={{ ...t.monoDim, width: 38, flexShrink: 0, textAlign: "right", lineHeight: 19, numberOfLines: 1 }}>
        {props.row.rightNumber === null ? "" : String(props.row.rightNumber)}
      </Text>
      <Text
        style={{
          ...t.mono,
          width: 14,
          flexShrink: 0,
          lineHeight: 19,
          color: changeColor(kind),
          numberOfLines: 1,
        }}
      >
        {kind === "delete" ? "-" : kind === "add" ? "+" : " "}
      </Text>
      <CodeText text={text ?? ""} kind={kind} ranges={kind === "delete" ? props.paired?.removed : props.paired?.added} />
    </Row>
  );
}

function HiddenLines(props: { count: number }) {
  return (
    <Row
      style={{
        minHeight: 26,
        justifyContent: "center",
        paddingVertical: 5,
        borderBottomWidth: 1,
        borderBottomColor: c.line(),
        backgroundColor: c.panel(),
      }}
    >
      <Text style={{ ...t.meta, fontSize: 10.5, numberOfLines: 1 }}>
        {`⋯ 隐藏 ${props.count} 行相同内容 ⋯`}
      </Text>
    </Row>
  );
}

function ResultHeader(props: { mode: ViewMode }) {
  return (
    <Row
      gap={0}
      style={{
        minHeight: 32,
        paddingHorizontal: 8,
        borderBottomWidth: 1,
        borderBottomColor: c.line(),
        backgroundColor: c.hover(),
      }}
    >
      {props.mode === "split" ? (
        <>
          <Text style={{ ...t.label, flex: 1, numberOfLines: 1 }}>原文 · 左侧</Text>
          <Text style={{ ...t.label, flex: 1, numberOfLines: 1 }}>新文本 · 右侧</Text>
        </>
      ) : (
        <Row gap={5} style={{ flex: 1 }}>
          <Text style={{ ...t.label, width: 38, textAlign: "right", numberOfLines: 1 }}>左</Text>
          <Text style={{ ...t.label, width: 38, textAlign: "right", numberOfLines: 1 }}>右</Text>
          <Text style={{ ...t.label, marginLeft: 19, numberOfLines: 1 }}>统一视图</Text>
        </Row>
      )}
    </Row>
  );
}

export default function TextDiff() {
  const left = signal("");
  const right = signal("");
  const screen = signal<Screen>("edit");
  const mode = signal<ViewMode>("split");
  const changesOnly = signal(false);
  const ignoreWhitespace = signal(false);
  const ignoreBlankLines = signal(false);
  const ignoreCase = signal(false);
  const result = signal<DiffResult | null>(null);
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);

  function options(): DiffOptions {
    return {
      ignoreWhitespace: ignoreWhitespace(),
      ignoreBlankLines: ignoreBlankLines(),
      ignoreCase: ignoreCase(),
    };
  }

  function clearMessages(): void {
    error.set(null);
    notice.set(null);
  }

  function writeSide(target: (value: string) => void, value: string): void {
    target(value);
    result.set(null);
    clearMessages();
  }

  function compare(): void {
    try {
      result.set(diffTexts(left(), right(), options()));
      changesOnly.set(false);
      error.set(null);
      notice.set(null);
      screen.set("result");
    } catch (failure) {
      result.set(null);
      error.set(`无法对比：${errorMessage(failure)}`);
      notice.set(null);
      screen.set("edit");
    }
  }

  function swap(): void {
    const previousLeft = left();
    left.set(right());
    right.set(previousLeft);
    clearMessages();
    if (screen() === "result") compare();
    else result.set(null);
  }

  function clear(): void {
    left.set("");
    right.set("");
    result.set(null);
    changesOnly.set(false);
    clearMessages();
    screen.set("edit");
  }

  async function copyPatch(): Promise<void> {
    const current = result();
    if (current === null) return;
    try {
      const patch = createUnifiedPatch(current.rows, 3);
      if (patch.length === 0) return;
      await Clipboard.writeText(patch);
      notice.set("已复制 Unified Patch（包含 3 行上下文）。");
      error.set(null);
    } catch (failure) {
      error.set(`复制失败：${errorMessage(failure)}`);
      notice.set(null);
    }
  }

  function splitRows(current: DiffResult): Collapsed<SideBySideRow>[] {
    return collapseUnchanged(
      toSideBySideRows(current.rows),
      (row) => row.left?.kind === "same",
      changesOnly(),
    );
  }

  function unifiedRows(current: DiffResult): Collapsed<DiffRow>[] {
    return collapseUnchanged(current.rows, (row) => row.kind === "same", changesOnly());
  }

  function resultBody(): JSX.Element {
    const current = result();
    if (current === null) {
      return <Empty title="结果已失效" hint="返回编辑后重新对比。" action={<Button label="返回编辑" onPress={() => screen.set("edit")} />} />;
    }
    if (current.stats.added === 0 && current.stats.deleted === 0) {
      return (
        <Empty
          title="两份文本一致"
          hint="当前匹配规则下没有逐行差异。可返回编辑，调整文本或忽略选项后重新对比。"
          action={<Button label="返回编辑" onPress={() => screen.set("edit")} />}
        />
      );
    }
    return (
      <View
        style={{
          flex: 1,
          minHeight: 240,
          borderWidth: 1,
          borderColor: c.line(),
          borderRadius: r.control,
          backgroundColor: c.panel(),
          overflow: "hidden",
        }}
      >
        <ResultHeader mode={mode()} />
        <Stack scroll padding={0} gap={0} style={{ flex: 1, minHeight: 0 }}>
          {mode() === "split"
            ? splitRows(current).map((entry) =>
                entry.type === "gap" ? <HiddenLines count={entry.count} /> : <SplitLine row={entry.row} />,
              )
            : unifiedRows(current).map((entry) =>
                entry.type === "gap" ? <HiddenLines count={entry.count} /> : <UnifiedLine row={entry.row} />,
              )}
        </Stack>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.bg() }}>
      <View
        style={{
          flexShrink: 0,
          paddingHorizontal: 16,
          paddingVertical: 12,
          gap: 10,
          borderBottomWidth: 1,
          borderBottomColor: c.line(),
          backgroundColor: c.panel(),
        }}
      >
        <Row wrap gap={10} style={{ justifyContent: "space-between" }}>
          <Row gap={8} style={{ minHeight: 26 }}>
            <Text style={{ ...t.h1, numberOfLines: 1 }}>文本对比</Text>
            <Badge text="本地计算" tone="ok" />
            {() => {
              const current = result();
              if (screen() !== "result" || current === null) return null;
              const changed = current.stats.added + current.stats.deleted;
              return <Badge text={changed === 0 ? "无差异" : `${changed} 行变更`} tone={changed === 0 ? "ok" : "info"} />;
            }}
          </Row>
          {() => screen() === "edit" ? (
            <Row wrap gap={6}>
              <Button
                label="交换左右"
                disabled={left().length === 0 && right().length === 0}
                onPress={swap}
              />
              <Button label="清空" disabled={left().length === 0 && right().length === 0} onPress={clear} />
              <Button
                label="开始对比"
                tone="primary"
                disabled={left().length === 0 && right().length === 0}
                onPress={compare}
              />
            </Row>
          ) : (
            <Row wrap gap={6}>
              <Button label="← 返回编辑" onPress={() => { screen.set("edit"); clearMessages(); }} />
              <Button label="交换左右" onPress={swap} />
              <Button
                label="复制 Patch"
                tone="primary"
                disabled={result() === null || (result()!.stats.added + result()!.stats.deleted === 0)}
                onPress={() => void copyPatch()}
              />
            </Row>
          )}
        </Row>

        {() => screen() === "edit" ? (
          <Row wrap gap={5} align="center">
            <Text style={{ ...t.label, marginRight: 4, numberOfLines: 1 }}>匹配规则</Text>
            <Toggle
              label="忽略首尾空白"
              value={ignoreWhitespace()}
              onChange={() => { ignoreWhitespace.set(!ignoreWhitespace()); result.set(null); clearMessages(); }}
            />
            <Toggle
              label="忽略空行"
              value={ignoreBlankLines()}
              onChange={() => { ignoreBlankLines.set(!ignoreBlankLines()); result.set(null); clearMessages(); }}
            />
            <Toggle
              label="忽略大小写"
              value={ignoreCase()}
              onChange={() => { ignoreCase.set(!ignoreCase()); result.set(null); clearMessages(); }}
            />
          </Row>
        ) : (
          <Row wrap gap={10} style={{ justifyContent: "space-between" }}>
            <Row wrap gap={8}>
              <Segmented<ViewMode>
                options={[{ value: "split", label: "并排" }, { value: "unified", label: "Unified" }]}
                value={mode()}
                onChange={(value) => mode.set(value)}
              />
              <Toggle
                label="仅显示变更"
                value={changesOnly()}
                disabled={result() === null || (result()!.stats.added + result()!.stats.deleted === 0)}
                onChange={() => changesOnly.set(!changesOnly())}
              />
            </Row>
            {() => {
              const current = result();
              if (current === null) return null;
              return (
                <Row wrap gap={12} style={{ paddingHorizontal: 4 }}>
                  <Text style={{ ...t.meta, color: c.chart(1), fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                    {`+ ${current.stats.added} 新增`}
                  </Text>
                  <Text style={{ ...t.meta, color: c.danger(), fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                    {`− ${current.stats.deleted} 删除`}
                  </Text>
                  <Text style={{ ...t.meta, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                    {`${current.stats.same} 相同`}
                  </Text>
                </Row>
              );
            }}
          </Row>
        )}
      </View>

      {() => error() === null && notice() === null ? null : (
        <View style={{ flexShrink: 0, paddingHorizontal: 16, paddingTop: 8, gap: 3 }}>
          {error() === null ? null : <Notice message={error() ?? ""} tone="danger" />}
          {notice() === null ? null : <Notice message={notice() ?? ""} tone="ok" />}
        </View>
      )}

      {() => screen() === "edit" ? (
        <Stack scroll padding={16} gap={12} style={{ flex: 1, minHeight: 0 }}>
          <Row wrap gap={14} align="stretch" style={{ flex: 1, minHeight: 320 }}>
            <SourceEditor
              title="原文 · 左侧"
              placeholder="粘贴或输入原始文本…"
              testID="left-input"
              read={left}
              write={(value) => writeSide(left.set, value)}
            />
            <SourceEditor
              title="新文本 · 右侧"
              placeholder="粘贴或输入需要对比的新文本…"
              testID="right-input"
              read={right}
              write={(value) => writeSide(right.set, value)}
            />
          </Row>
          <Row wrap gap={6} style={{ justifyContent: "space-between" }}>
            <Text style={{ ...t.meta, numberOfLines: 1 }}>
              逐行 LCS 对比；忽略规则仅影响匹配，结果始终展示原始文本。
            </Text>
            <Text style={{ ...t.meta, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
              {`上限：共 ${MAX_TOTAL_LINES} 行 / ${MAX_DIFF_CELLS / 10_000} 万比较单元`}
            </Text>
          </Row>
        </Stack>
      ) : (
        <View style={{ flex: 1, minHeight: 0, padding: 16, display: "flex", flexDirection: "column" }}>
          {() => resultBody()}
        </View>
      )}
    </View>
  );
}
