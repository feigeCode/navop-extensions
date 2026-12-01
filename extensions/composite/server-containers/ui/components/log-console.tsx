// 日志正文 + 工具条：侧栏面板（compact）与全宽页签共用同一套跟随/暂停逻辑。
//
// 侧栏面板给的是「瞄一眼」的空间（一行工具条 + 固定高度），页签给的是全宽
// 工作台（搜索、时间戳开关、回到最新），两者都直接吃 `createLogTail()` 的状态。
import { effect, signal, Text, View } from "nsh";
import { Editor, type EditorRef } from "nsh/base";
import {
  filterLogLines,
  LOG_BUFFER_LIMIT,
  renderLogText,
  type LogLine,
  type LogTail,
} from "../lib/logs";
import { Button, IconButton, MaximizeGlyph, MinimizeGlyph, Row, SearchField } from "../lib/ui";
import { c, t } from "../lib/theme";

export { shortTime } from "../lib/logs";

export type LogConsoleProps = {
  tail: LogTail;
  /** 重新拉取用（刷新按钮 / 恢复跟随）。 */
  onPull: () => void;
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

export function LogConsole(props: LogConsoleProps) {
  const query = signal("");
  const caseSensitive = signal(false);
  const regex = signal(false);
  const showTimestamps = signal(!props.compact);
  let editor: EditorRef | undefined;

  const visible = (): LogLine[] =>
    filterLogLines(props.tail.lines(), query(), {
      regex: regex(),
      caseSensitive: caseSensitive(),
    });

  // 新行进来时把视口钉在底部；暂停跟随（用户在看历史）就不动它。
  effect(() => {
    props.tail.lines();
    if (!props.tail.following()) return;
    const count = visible().length;
    if (count > 0) editor?.scrollToLine(count - 1);
  });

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
      {props.tail.pending() > 0 ? (
        <Button
          label={`${props.tail.pending()} 条新日志`}
          small
          tone="primary"
          onPress={() => {
            props.tail.setFollowing(true);
            const count = visible().length;
            if (count > 0) editor?.scrollToLine(count - 1);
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
          props.onPull();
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

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
      {header()}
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
        {props.compact && query().trim().length === 0 ? null : (
          <Text style={t.meta}>
            {query().trim().length > 0
              ? `${visible().length} / ${props.tail.lines().length} 行`
              : `${props.tail.lines().length} 行（最多保留 ${LOG_BUFFER_LIMIT} 行）`}
          </Text>
        )}
        {props.subtitle ? <Text style={t.meta}>{props.subtitle}</Text> : null}
      </Row>
      {props.tail.error() !== null ? (
        <Text style={{ ...t.meta, color: c.danger(), paddingHorizontal: 12, paddingVertical: 4 }}>
          {props.tail.error() ?? ""}
        </Text>
      ) : null}
      {props.tail.loading() && props.tail.lines().length === 0 ? (
        <Text style={{ ...t.meta, padding: 12 }}>正在读取容器日志…</Text>
      ) : props.tail.lines().length === 0 ? (
        <Text style={{ ...t.meta, padding: 12 }}>这个容器还没有日志输出。</Text>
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
