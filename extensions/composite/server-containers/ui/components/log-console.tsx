// 日志正文 + 工具条：侧栏面板（compact）与全宽页签共用同一套跟随/暂停逻辑。
//
// 侧栏面板给的是「瞄一眼」的空间（一行工具条 + 固定高度），页签给的是全宽
// 工作台（搜索、时间戳开关、回到最新），两者都直接吃 `createLogTail()` 的状态。
//
// 搜索高亮交给宿主编辑器自带的 find（`search` + `findNext`/`findPrevious`）：
// 命中高亮、命中计数、上下跳转都由编辑器负责，扩展只负责把查询交给它——
// 虚拟滚动下的整篇高亮不是扩展该自己算的东西。
import { effect, signal, Text, View } from "nsh";
import { Editor, Input, type EditorRef } from "nsh/base";
import {
  filterLogLines,
  LOG_BUFFER_LIMIT,
  normalizeRangeInput,
  renderLogText,
  type LogLine,
  type LogTail,
} from "../lib/logs";
import { Button, IconButton, MaximizeGlyph, MinimizeGlyph, Row, SearchField } from "../lib/ui";
import { c, r, t } from "../lib/theme";

export { shortTime } from "../lib/logs";

export type LogConsoleProps = {
  tail: LogTail;
  /** 重新拉取用（刷新按钮 / 恢复跟随）。 */
  onPull: () => void;
  /** 时间段查询：两端都可能为空串（表示该端不设边界）。 */
  onLoadRange?: (since: string, until: string) => void;
  /** 从时间段视图回到实时跟随。 */
  onBackToLive?: () => void;
  /** 关掉日志区；页签里不传。 */
  onClose?: () => void;
  /** 「放大」到全宽页签；页签里不传。 */
  onExpand?: () => void;
  /** 放大按钮的长按提示；面板里是“原地放大”，页签里是“在页签中打开”。 */
  expandLabel?: string;
  /** 当前是否已经原地放大：决定图标是「展开」还是「还原」的箭头方向。 */
  expanded?: boolean;
  /** 侧栏面板：紧凑工具条，不渲染搜索框。 */
  compact?: boolean;
  /** 标题，例如「容器日志」。 */
  title?: string;
  /** 页签里给容器名留个位置。 */
  subtitle?: string;
};

const TIME_PLACEHOLDER = "2026-12-08 10:00:00";

export function LogConsole(props: LogConsoleProps) {
  const query = signal("");
  const caseSensitive = signal(false);
  const regex = signal(false);
  const showTimestamps = signal(!props.compact);
  const sinceInput = signal("");
  const untilInput = signal("");
  const rangeError = signal("");
  const matchCount = signal(0);
  const matchCurrent = signal<number | null>(null);
  const searchError = signal<string | null>(null);
  let editor: EditorRef | undefined;

  const visible = (): LogLine[] =>
    filterLogLines(props.tail.lines(), query(), {
      regex: regex(),
      caseSensitive: caseSensitive(),
    });

  const pinBottom = () => {
    if (!props.tail.following()) return;
    const count = visible().length;
    if (count > 0) editor?.scrollToLine(count - 1);
  };

  // 新行进来时把视口钉在底部；暂停跟随（用户在看历史）就不动它。
  effect(() => {
    props.tail.lines();
    pinBottom();
  });

  function submitRange() {
    const since = normalizeRangeInput(sinceInput());
    const until = normalizeRangeInput(untilInput());
    if (since === null || until === null) {
      rangeError.set("时间格式应为 2026-12-08 10:00 或 2026-12-08 10:00:00");
      return;
    }
    rangeError.set("");
    if (since.length === 0 && until.length === 0) {
      props.onBackToLive?.();
      return;
    }
    if (since.length > 0 && until.length > 0 && since > until) {
      rangeError.set("起始时间不能晚于结束时间");
      return;
    }
    props.onLoadRange?.(since, until);
  }

  const header = () => (
    <Row
      gap={6}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        flexShrink: 0,
        alignItems: "center",
        borderBottomWidth: 1,
        borderBottomColor: c.line(),
      }}
    >
      <Text style={{ ...t.label, flex: 1 }}>
        {props.title ?? "容器日志"}
      </Text>
      <Text style={t.meta}>{props.tail.streaming() ? "实时流式" : "轮询兜底"}</Text>
      {props.tail.pending() > 0 ? (
        <Button
          label={`${props.tail.pending()} 条新日志`}
          small
          tone="primary"
          onPress={() => {
            props.tail.setFollowing(true);
            pinBottom();
            props.onPull();
          }}
        />
      ) : null}
      <Button
        label={props.tail.following() ? "暂停" : "继续"}
        small
        tone={props.tail.following() ? "ghost" : "primary"}
        onPress={() => {
          props.tail.setFollowing(!props.tail.following());
          if (props.tail.following()) pinBottom();
          props.onPull();
        }}
      />
      <Button
        label="清空"
        small
        tone="ghost"
        onPress={() => {
          props.tail.clear();
          matchCount.set(0);
          matchCurrent.set(null);
        }}
      />
      {props.compact ? null : (
        <Button
          label={showTimestamps() ? "时间戳开" : "时间戳关"}
          small
          tone="ghost"
          onPress={() => showTimestamps.set(!showTimestamps())}
        />
      )}
      <IconButton glyph="⟳" label="刷新日志" onPress={props.onPull} disabled={props.tail.loading()} />
      {props.onExpand ? (
        <IconButton
          label={props.expanded ? "还原面板" : (props.expandLabel ?? "在页签中打开")}
          onPress={props.onExpand}
        >
          {props.expanded ? <MinimizeGlyph /> : <MaximizeGlyph />}
        </IconButton>
      ) : null}
      {props.onClose ? <IconButton glyph="×" label="关闭日志" onPress={props.onClose} /> : null}
    </Row>
  );

  const timeField = (value: typeof sinceInput, placeholder: string) => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        height: 24,
        width: 148,
        paddingHorizontal: 7,
        borderRadius: r.control,
        backgroundColor: c.hover(),
      }}
    >
      <Input
        value={value()}
        placeholder={placeholder}
        onChange={(event: string | { value: string }) =>
          value.set(typeof event === "string" ? event : event.value)
        }
        style={{
          flex: 1,
          fontSize: 11,
          color: c.text(),
          placeholderColor: c.muted(),
          caretColor: c.text(),
          paddingHorizontal: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
        }}
      />
    </View>
  );

  const rangeBar = () => (
    <Row
      gap={6}
      wrap
      style={{ paddingHorizontal: 12, paddingVertical: 5, flexShrink: 0, alignItems: "center" }}
    >
      <Text style={t.meta}>从</Text>
      {timeField(sinceInput, TIME_PLACEHOLDER)}
      <Text style={t.meta}>到</Text>
      {timeField(untilInput, TIME_PLACEHOLDER)}
      <Button label="查询时间段" small tone="ghost" onPress={submitRange} />
      {props.tail.range() !== null ? (
        <Button
          label="回到实时"
          small
          tone="primary"
          onPress={() => props.onBackToLive?.()}
        />
      ) : null}
      {rangeError().length > 0 ? (
        <Text style={{ ...t.meta, color: c.danger() }}>{rangeError()}</Text>
      ) : null}
      {props.tail.range() !== null ? (
        <Text style={{ ...t.meta, color: c.muted() }}>
          {`时间段视图：${props.tail.range()?.since || "最早"} → ${props.tail.range()?.until || "最新"}`}
        </Text>
      ) : null}
      {props.subtitle ? <Text style={t.meta}>{props.subtitle}</Text> : null}
    </Row>
  );

  const toolbar = () => (
    <Row
      gap={8}
      style={{ paddingHorizontal: 12, paddingVertical: 6, flexShrink: 0, alignItems: "center" }}
    >
      <SearchField value={query()} onChange={(value) => query.set(value)} placeholder="过滤日志行（支持正则）…" />
      <Button
        label="Aa"
        small
        tone={caseSensitive() ? "primary" : "ghost"}
        onPress={() => caseSensitive.set(!caseSensitive())}
      />
      <Button
        label=".*"
        small
        tone={regex() ? "primary" : "ghost"}
        onPress={() => regex.set(!regex())}
      />
      {query().trim().length > 0 ? (
        <Row gap={6} style={{ alignItems: "center", flexShrink: 0 }}>
          <Text style={t.meta}>
            {searchError() !== null
              ? `正则无效：${searchError() ?? ""}`
              : `${matchCount()} 处命中${matchCurrent() === null ? "" : `（第 ${(matchCurrent() ?? 0) + 1} 处）`}`}
          </Text>
          <IconButton
            glyph="↑"
            label="上一个命中"
            size={22}
            onPress={() => editor?.run("findPrevious")}
            disabled={matchCount() === 0}
          />
          <IconButton
            glyph="↓"
            label="下一个命中"
            size={22}
            onPress={() => editor?.run("findNext")}
            disabled={matchCount() === 0}
          />
        </Row>
      ) : null}
      <Text style={t.meta}>
        {query().trim().length > 0
          ? `${visible().length} / ${props.tail.lines().length} 行`
          : `${props.tail.lines().length} 行（最多保留 ${LOG_BUFFER_LIMIT} 行）`}
      </Text>
    </Row>
  );

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
      {header()}
      {rangeBar()}
      {toolbar()}
      {props.tail.error() !== null ? (
        <Row gap={8} style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
          <Text style={{ ...t.meta, color: c.danger(), flex: 1 }}>{props.tail.error() ?? ""}</Text>
          <Button label="重试" small tone="ghost" onPress={props.onPull} />
        </Row>
      ) : null}
      {props.tail.loading() && props.tail.lines().length === 0 ? (
        <Text style={{ ...t.meta, padding: 12 }}>正在读取容器日志…</Text>
      ) : props.tail.lines().length === 0 ? (
        <Text style={{ ...t.meta, padding: 12 }}>这个容器还没有日志输出（或时间段内没有日志）。</Text>
      ) : (
        <Editor
          style={{ flex: 1, minHeight: 0 }}
          ref={(ref) => (editor = ref)}
          value={renderLogText(visible(), showTimestamps())}
          readOnly
          lineNumbers
          softWrap={false}
          folding={false}
          activeLine={false}
          completion={false}
          highlighting={false}
          fontSize={11}
          lineHeight={17}
          scrollBeyondLastLine={false}
          search={
            query().trim().length > 0
              ? {
                  query: query(),
                  caseSensitive: caseSensitive(),
                  regex: regex(),
                }
              : null
          }
          onSearchChange={({ result }) => {
            matchCount.set(result.count);
            matchCurrent.set(result.current ?? null);
            searchError.set(result.error ?? null);
          }}
          accessibilityLabel="容器日志正文编辑器"
          styles={{
            content: { backgroundColor: c.bg(), padding: 6 },
            line: { color: c.text() },
            gutter: { backgroundColor: c.bg(), paddingRight: 6 },
            lineNumber: { color: c.muted(), fontSize: 10 },
          }}
        />
      )}
    </View>
  );
}
