// 独立 Hosts 工作台：只修改可识别的主机记录，其余行逐字保留。
import { effect, host, Scroll, signal, Text, untracked, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import process from "process";
import { readFile } from "fs/promises";
import { Badge, Button, ConfirmBar, Empty, LoadError, Loading, Notice, Row, SearchField } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { composeHosts, composeLine, hostPath, isValidHostEntry, newEntry, parseHosts, toggleEntry } from "./model";
import type { HostDocument, HostEntry, HostLine } from "./model";
import { saveHosts } from "./io";

let HOSTS_PATH = "/etc/hosts";
try { HOSTS_PATH = hostPath(process.platform); } catch { /* 页面内展示平台错误。 */ }

type Draft = {
  mode: "add" | "edit";
  index: number | null;
  ip: string;
  names: string;
  comment: string;
};

type Message = { text: string; tone: "neutral" | "ok" | "warn" | "danger" | "info" };
type IndexedEntry = { line: HostEntry; index: number };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shortTime(date: Date): string {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onSubmit?: () => void;
}) {
  return (
    <View style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      <Text style={t.label}>{props.label}</Text>
      <View style={{
        height: 32,
        paddingHorizontal: 10,
        borderRadius: r.control,
        borderWidth: 1,
        borderColor: c.field(),
        backgroundColor: c.bg(),
        justifyContent: "center",
      }}>
        <Input
          testID={props.label}
          accessibilityLabel={props.label}
          value={props.value}
          placeholder={props.placeholder ?? ""}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
          onSubmit={() => props.onSubmit?.()}
          style={{ flex: 1, fontSize: 12, paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }}
        />
      </View>
    </View>
  );
}

function nearestEntry(lines: HostLine[], preferred: number): number | null {
  if (lines.length === 0) return null;
  const start = Math.max(0, Math.min(preferred, lines.length - 1));
  for (let index = start; index < lines.length; index += 1) {
    if (lines[index].kind === "entry") return index;
  }
  for (let index = start - 1; index >= 0; index -= 1) {
    if (lines[index].kind === "entry") return index;
  }
  return null;
}

export default function HostsEditor() {
  const document = signal<HostDocument>({ lines: [], eol: "\n", trailingNewline: true });
  const snapshot = signal("");
  const ready = signal(false);
  const loading = signal(true);
  const saving = signal(false);
  const error = signal<string | null>(null);
  const message = signal<Message | null>(null);
  const loadedAt = signal("");
  const query = signal("");
  const selectedIndex = signal<number | null>(null);
  const draft = signal<Draft | null>(null);
  const draftError = signal<string | null>(null);
  const pendingDelete = signal<number | null>(null);
  const pendingSave = signal(false);
  const pendingReload = signal(false);
  let loadGeneration = 0;

  const entries = () => document().lines.filter((line): line is HostEntry => line.kind === "entry");
  const visible = (): IndexedEntry[] => {
    const needle = query().trim().toLowerCase();
    return document().lines.flatMap((line, index) => {
      if (line.kind !== "entry") return [];
      if (needle && ![line.ip, ...line.names, line.comment].join(" ").toLowerCase().includes(needle)) return [];
      return [{ line, index }];
    });
  };
  const selected = (): IndexedEntry | null => {
    const index = selectedIndex();
    if (index === null) return null;
    const line = document().lines[index];
    return line?.kind === "entry" ? { line, index } : null;
  };
  const dirty = () => ready() && composeHosts(document()) !== snapshot();
  const preservedCount = () => document().lines.filter((line) => line.kind !== "entry").length;
  const activeCount = () => entries().filter((line) => line.enabled).length;

  function platformError(): string | null {
    try { hostPath(process.platform); return null; } catch (failure) { return errorMessage(failure); }
  }

  function log(level: "info" | "error", text: string): void {
    host.post("navop.log", { level, message: text });
  }

  function clearMessages(): void {
    message.set(null);
    error.set(null);
    draftError.set(null);
  }

  function select(index: number): void {
    if (saving()) return;
    selectedIndex.set(index);
    draft.set(null);
    draftError.set(null);
    pendingDelete.set(null);
    pendingSave.set(false);
  }

  async function load(): Promise<void> {
    if (loading() && ready()) return;
    const unsupported = platformError();
    const generation = ++loadGeneration;
    loading.set(true);
    error.set(null);
    message.set(null);
    pendingSave.set(false);
    pendingReload.set(false);
    pendingDelete.set(null);
    draft.set(null);
    if (unsupported !== null) {
      error.set(unsupported);
      loading.set(false);
      return;
    }
    try {
      const text = String(await readFile(HOSTS_PATH, "utf8"));
      if (generation !== loadGeneration) return;
      const parsed = parseHosts(text);
      document.set(parsed);
      snapshot.set(text);
      selectedIndex.set(nearestEntry(parsed.lines, 0));
      loadedAt.set(shortTime(new Date()));
      ready.set(true);
      message.set({ text: `已读取 ${HOSTS_PATH}，原始快照已更新。`, tone: "ok" });
    } catch (failure) {
      if (generation !== loadGeneration) return;
      const text = `读取 ${HOSTS_PATH} 失败：${errorMessage(failure)}`;
      error.set(text);
      log("error", text);
    } finally {
      if (generation === loadGeneration) loading.set(false);
    }
  }

  function beginAdd(): void {
    if (saving()) return;
    clearMessages();
    pendingSave.set(false);
    pendingDelete.set(null);
    draft.set({ mode: "add", index: null, ip: "127.0.0.1", names: "", comment: "" });
  }

  function beginEdit(): void {
    const current = selected();
    if (current === null || saving()) return;
    clearMessages();
    pendingSave.set(false);
    pendingDelete.set(null);
    draft.set({
      mode: "edit",
      index: current.index,
      ip: current.line.ip,
      names: current.line.names.join(" "),
      comment: current.line.comment,
    });
  }

  function updateDraft(patch: Partial<Draft>): void {
    const current = draft();
    if (current === null || saving()) return;
    draft.set({ ...current, ...patch });
    draftError.set(null);
  }

  function applyDraft(): void {
    const current = draft();
    if (current === null || saving()) return;
    const ip = current.ip.trim();
    const names = current.names.trim().split(/\s+/).filter(Boolean);
    const rawComment = current.comment.trim();
    const comment = rawComment.length === 0 ? "" : rawComment.startsWith("#") ? rawComment : `# ${rawComment}`;
    if (!isValidHostEntry(ip, names)) {
      draftError.set("请输入有效 IP，以及至少一个有效主机名；多个主机名用空格分隔。");
      return;
    }
    const lines = [...document().lines];
    let index = current.index;
    if (current.mode === "add") {
      const created = { ...newEntry(ip, names), comment };
      index = lines.length;
      lines.push(created);
      query.set("");
    } else {
      if (index === null || lines[index]?.kind !== "entry") {
        draftError.set("原条目已变化，请重新选择后再编辑。");
        return;
      }
      const original = lines[index] as HostEntry;
      lines[index] = { ...original, ip, names, comment, touched: true };
    }
    document.set({ ...document(), lines });
    selectedIndex.set(index);
    draft.set(null);
    draftError.set(null);
    pendingSave.set(false);
    message.set({ text: current.mode === "add" ? "条目已加入，尚未写入文件。" : "修改已应用，尚未写入文件。", tone: "info" });
  }

  function toggle(index: number): void {
    if (saving()) return;
    const lines = [...document().lines];
    const target = lines[index];
    if (target?.kind !== "entry") return;
    lines[index] = toggleEntry(target);
    document.set({ ...document(), lines });
    selectedIndex.set(index);
    draft.set(null);
    pendingDelete.set(null);
    pendingSave.set(false);
    clearMessages();
  }

  function remove(index: number): void {
    if (saving() || pendingDelete() !== index) return;
    const target = document().lines[index];
    if (target?.kind !== "entry") return;
    const lines = document().lines.filter((_, lineIndex) => lineIndex !== index);
    document.set({ ...document(), lines });
    selectedIndex.set(nearestEntry(lines, index));
    draft.set(null);
    pendingDelete.set(null);
    pendingSave.set(false);
    message.set({ text: `已移除 ${target.ip} ${target.names.join(" ")}，保存后生效。`, tone: "warn" });
  }

  async function save(): Promise<void> {
    if (saving() || !dirty() || !pendingSave()) return;
    const next = { ...document(), lines: [...document().lines] };
    const expected = snapshot();
    const output = composeHosts(next);
    saving.set(true);
    clearMessages();
    try {
      await saveHosts(HOSTS_PATH, expected, next);
      const saved = parseHosts(output);
      document.set(saved);
      snapshot.set(output);
      loadedAt.set(shortTime(new Date()));
      pendingSave.set(false);
      message.set({ text: `已原子保存 ${HOSTS_PATH}（${entries().length} 条记录）。`, tone: "ok" });
      log("info", "hosts saved");
    } catch (failure) {
      const text = `写入 ${HOSTS_PATH} 失败：${errorMessage(failure)}`;
      pendingSave.set(false);
      message.set({ text, tone: "danger" });
      log("error", text);
    } finally {
      saving.set(false);
    }
  }

  function requestReload(): void {
    if (loading() || saving()) return;
    if (dirty()) pendingReload.set(true);
    else void load();
  }

  function entryRow(item: IndexedEntry): JSX.Element {
    const { line, index } = item;
    return (
      <View style={{
        minHeight: 50,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderBottomWidth: 1,
        borderBottomColor: c.line(),
        backgroundColor: selectedIndex() === index ? c.hover() : "transparent",
      }}>
        <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: line.enabled ? c.chart(1) : c.muted() }} />
        <View
          role="button"
          accessibilityLabel={`选择 ${line.names.join(" ")}`}
          accessibilityState={{ selected: selectedIndex() === index }}
          onPress={() => select(index)}
          hoverStyle={{ backgroundColor: c.hover() }}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, cursor: "default" }}
        >
          <View style={{ width: 112, flexShrink: 0, gap: 2 }}>
            <Text style={{ ...t.mono, numberOfLines: 1 }}>{line.ip}</Text>
            <Text style={{ ...t.meta, fontSize: 10, numberOfLines: 1 }}>{`第 ${index + 1} 行 · ${line.enabled ? "已启用" : "已禁用"}`}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ ...t.row, fontSize: 12, numberOfLines: 1, color: line.enabled ? c.text() : c.muted() }}>{line.names.join(" ")}</Text>
            <Text style={{ ...t.meta, numberOfLines: 1 }}>{line.comment || "无行内注释"}</Text>
          </View>
        </View>
        <Button
          label={line.enabled ? "禁用" : "启用"}
          small
          disabled={saving()}
          onPress={() => toggle(index)}
        />
      </View>
    );
  }

  function editForm(current: Draft): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0, padding: 16, gap: 14 }}>
        <Row style={{ justifyContent: "space-between" }}>
          <Text style={t.h1}>{current.mode === "add" ? "新增条目" : "编辑条目"}</Text>
          <Button label="取消" small onPress={() => { draft.set(null); draftError.set(null); }} />
        </Row>
        <Field label="IP 地址" value={current.ip} placeholder="127.0.0.1 或 ::1" onChange={(ip) => updateDraft({ ip })} />
        <Field label="主机名" value={current.names} placeholder="localhost api.local" onChange={(names) => updateDraft({ names })} onSubmit={applyDraft} />
        <Field label="行内注释" value={current.comment} placeholder="# 可选说明" onChange={(comment) => updateDraft({ comment })} onSubmit={applyDraft} />
        {() => draftError() === null ? null : <Notice message={draftError() ?? ""} tone="danger" />}
        <View style={{ flex: 1 }} />
        <Button label={current.mode === "add" ? "添加到列表" : "应用修改"} tone="primary" onPress={applyDraft} />
      </View>
    );
  }

  function detail(): JSX.Element {
    const currentDraft = draft();
    if (currentDraft !== null) return editForm(currentDraft);
    const current = selected();
    if (current === null) {
      return <Empty title="选择一条主机记录" hint="在左侧选择后可编辑 IP、主机名与行内注释；也可直接新增。" />;
    }
    const { line, index } = current;
    return (
      <View style={{ flex: 1, minHeight: 0 }}>
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ padding: 16, gap: 16 }}>
            <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Row gap={7}>
                  <Text style={t.h1}>{`条目 · 第 ${index + 1} 行`}</Text>
                  <Badge text={line.enabled ? "已启用" : "已禁用"} tone={line.enabled ? "ok" : "neutral"} />
                </Row>
                <Text style={{ ...t.mono, fontSize: 13, userSelect: "text" }}>{line.ip}</Text>
                <Text style={{ ...t.body, userSelect: "text" }}>{line.names.join(" ")}</Text>
              </View>
              <Row gap={6}>
                <Button label="编辑" small tone="primary" onPress={beginEdit} />
                <Button label="删除" small tone="danger" onPress={() => { pendingDelete.set(index); pendingSave.set(false); }} />
              </Row>
            </Row>
            {() => pendingDelete() !== index ? null : (
              <ConfirmBar
                message={`从待保存列表删除 ${line.ip} ${line.names.join(" ")}？`}
                confirmLabel="删除条目"
                onConfirm={() => remove(index)}
                onCancel={() => pendingDelete.set(null)}
              />
            )}
            <View style={{ height: 1, backgroundColor: c.line() }} />
            <View style={{ gap: 6 }}>
              <Text style={t.label}>行内注释</Text>
              <Text style={{ ...t.body, color: line.comment ? c.text() : c.muted(), userSelect: "text" }}>{line.comment || "无"}</Text>
            </View>
            <View style={{ gap: 6 }}>
              <Text style={t.label}>原始行</Text>
              <View style={{ padding: 10, borderRadius: r.control, backgroundColor: c.hover() }}>
                <Text style={{ ...t.mono, userSelect: "text" }}>{line.raw}</Text>
              </View>
              <Text style={t.meta}>未编辑的记录保持原始空白与注释；修改后会规范化这一条目。</Text>
            </View>
          </View>
        </Scroll>
      </View>
    );
  }

  function body(): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <View style={{ width: "56%", minWidth: 0, minHeight: 0, borderRightWidth: 1, borderRightColor: c.line(), flexDirection: "column" }}>
          <Row style={{ paddingHorizontal: 12, paddingVertical: 8, justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: c.line() }}>
            <Text style={t.label}>主机记录</Text>
            <Text style={{ ...t.meta, numberOfLines: 1 }}>{`${visible().length} / ${entries().length} 条`}</Text>
          </Row>
          {() => visible().length === 0 ? (
            <Empty title={query().trim() ? "没有匹配的记录" : "暂无主机记录"} hint={query().trim() ? "试试其他 IP、主机名或注释关键字。" : "点击「新增」创建第一条记录。"} />
          ) : (
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ flexDirection: "column" }}>{visible().map(entryRow)}</View>
            </Scroll>
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.panel(), flexDirection: "column" }}>
          {() => detail()}
        </View>
      </View>
    );
  }

  effect(() => {
    void untracked(() => load());
    return () => { loadGeneration += 1; };
  });

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column", backgroundColor: c.bg() }}>
      <View style={{ flexShrink: 0, paddingHorizontal: 14, paddingVertical: 10, gap: 9, borderBottomWidth: 1, borderBottomColor: c.line() }}>
        <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
          <Row wrap gap={8}>
            <Text style={t.h1}>Hosts 编辑器</Text>
            <Text style={{ ...t.monoDim, userSelect: "text" }}>{HOSTS_PATH}</Text>
            {() => error() !== null && !ready()
              ? <Badge text="读取失败" tone="danger" />
              : ready() ? <Badge text="读取正常" tone="ok" dot /> : <Badge text="正在检查" />}
            <Badge text="写入权限在保存时校验" />
          </Row>
          <Row gap={7}>
            <SearchField value={query()} onChange={query.set} placeholder="搜索 IP / 主机名 / 注释" width={250} />
            <Button label="新增" small tone="primary" disabled={!ready() || loading() || saving()} onPress={beginAdd} />
          </Row>
        </Row>
        <Row gap={8}>
          <Text style={t.meta}>{loadedAt() ? `读取于 ${loadedAt()}` : "尚未读取"}</Text>
          <Text style={t.meta}>·</Text>
          <Text style={t.meta}>{`${preservedCount()} 行注释、空行或无法识别内容原样保留`}</Text>
        </Row>
      </View>

      {() => message() === null ? null : (
        <View style={{ flexShrink: 0, paddingHorizontal: 14, paddingTop: 8 }}>
          <Notice message={message()?.text ?? ""} tone={message()?.tone ?? "neutral"} />
        </View>
      )}
      {() => error() !== null && ready() ? (
        <View style={{ flexShrink: 0, paddingHorizontal: 14, paddingTop: 8 }}><Notice message={error() ?? ""} tone="danger" /></View>
      ) : null}

      {() => loading() && !ready() ? <Loading label={`正在读取 ${HOSTS_PATH}…`} /> : null}
      {() => !loading() && !ready() ? <LoadError message={error() ?? "无法打开 Hosts 文件。"} onRetry={() => void load()} /> : null}
      {() => ready() ? body() : null}

      <View style={{ flexShrink: 0, borderTopWidth: 1, borderTopColor: c.line(), backgroundColor: c.panel() }}>
        {() => pendingReload() ? (
          <View style={{ padding: 10 }}>
            <ConfirmBar
              message="重新读取会丢弃全部未保存修改，且不能恢复。继续？"
              confirmLabel="丢弃并重读"
              busy={loading()}
              onConfirm={() => void load()}
              onCancel={() => pendingReload.set(false)}
            />
          </View>
        ) : pendingSave() ? (
          <View style={{ padding: 10 }}>
            <ConfirmBar
              message={`将 ${entries().length} 条记录写入 ${HOSTS_PATH}？保存前会复核外部变更；写错可能影响域名解析。`}
              confirmLabel="确认写入"
              busy={saving()}
              onConfirm={() => void save()}
              onCancel={() => pendingSave.set(false)}
            />
          </View>
        ) : null}
        <Row wrap gap={10} style={{ paddingHorizontal: 14, paddingVertical: 10, justifyContent: "space-between" }}>
          <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
            <Text style={{ ...t.body, fontSize: 12, color: dirty() ? c.chart(4) : c.muted() }}>
              {dirty() ? "有未保存修改" : ready() ? "已与磁盘同步" : "尚未载入文件"}
            </Text>
            <Text style={{ ...t.meta, numberOfLines: 1 }}>
              {`${entries().length} 条 · ${activeCount()} 启用 / ${entries().length - activeCount()} 禁用 · ${document().eol === "\r\n" ? "CRLF" : "LF"}`}
            </Text>
          </View>
          <Row gap={7}>
            <Button label={loading() ? "读取中…" : "重新读取"} small disabled={!ready() || loading() || saving()} onPress={requestReload} />
            <Button
              label={saving() ? "保存中…" : "保存更改"}
              small
              tone="primary"
              disabled={!dirty() || saving() || loading()}
              onPress={() => { if (dirty() && !saving()) { pendingSave.set(true); pendingReload.set(false); } }}
            />
          </Row>
        </Row>
      </View>
    </View>
  );
}
