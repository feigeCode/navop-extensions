import { cleanup, Clipboard, effect, Picker, Scroll, Storage, Text, View, signal, type JSX } from "nsh";
import { AlertDialog } from "nsh/base";
import {
  Badge,
  Button,
  Empty,
  LoadError,
  Loading,
  Notice,
  Row,
  SearchField,
  Segmented,
} from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import {
  HTTP_METHODS,
  RAW_LANGUAGES,
  createDraft,
  createId,
  type HistoryEntry,
  type HttpMethod,
  type KeyValue,
  type RawLanguage,
  type RequestDraft,
  type ResponseSnapshot,
  type SavedRequest,
} from "../../lib/model";
import {
  executeRequest,
  isKnownAuthType,
  isKnownBodyType,
  isKnownRawLanguage,
} from "../../lib/request";
import {
  HISTORY_KEY,
  MAX_SAVED_REQUESTS,
  SAVED_REQUESTS_KEY,
  draftFromHistory,
  errorMessage,
  historyEntry,
  parseHistory,
  parseSavedRequests,
  prependHistory,
  requestDisplayName,
  serialize,
  normalizeDraft,
} from "../../lib/storage";
import { Field, KeyValueEditor, SelectField } from "./controls";
import { CodeEditor } from "./code-editor";
import { ImportExportPage } from "./import-export";
import { SwaggerImportPage } from "./swagger-import";

type WorkspacePage = "workspace" | "import-export" | "swagger";

type SidebarTab = "saved" | "history";
type RequestTab = "params" | "headers" | "body" | "auth" | "variables";
type ResponseTab = "body" | "headers" | "cookies";
type BodyMode = "pretty" | "raw";
type NoticeTone = "neutral" | "ok" | "warn" | "danger";

const METHOD_OPTIONS = HTTP_METHODS.map((value) => ({ value, title: value }));
const LANGUAGE_OPTIONS = RAW_LANGUAGES.map((value) => ({ value, title: value === "javascript" ? "JavaScript" : value.toUpperCase() }));
const AUTH_OPTIONS = [
  { value: "none", title: "无鉴权" },
  { value: "bearer", title: "Bearer Token" },
  { value: "basic", title: "Basic Auth" },
  { value: "api-key", title: "API Key" },
];
const REQUEST_TAB_OPTIONS: Array<{ value: RequestTab; label: string; testLabel: string }> = [
  { value: "params", label: "Params", testLabel: "请求参数页签" },
  { value: "headers", label: "Headers", testLabel: "请求头页签" },
  { value: "body", label: "Body", testLabel: "请求体页签" },
  { value: "auth", label: "Auth", testLabel: "鉴权页签" },
  { value: "variables", label: "变量", testLabel: "变量页签" },
];
const BODY_TYPE_OPTIONS = [
  { value: "none", label: "None", testLabel: "无请求体" },
  { value: "raw", label: "Raw", testLabel: "Raw 请求体" },
  { value: "urlencoded", label: "URL encoded", testLabel: "URL encoded 请求体" },
  { value: "form-data", label: "Form data", testLabel: "Form data 请求体" },
];
const RESPONSE_TAB_OPTIONS: Array<{ value: ResponseTab; label: string }> = [
  { value: "body", label: "正文" },
  { value: "headers", label: "响应头" },
  { value: "cookies", label: "Cookies" },
];

function cloneDraft(value: RequestDraft): RequestDraft {
  return {
    ...value,
    params: value.params.map((row) => ({ ...row })),
    headers: value.headers.map((row) => ({ ...row })),
    bodyRows: value.bodyRows.map((row) => ({ ...row })),
    variables: value.variables.map((row) => ({ ...row })),
    auth: { ...value.auth },
  };
}

function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function elapsed(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function clock(timestamp: number): string {
  if (!timestamp) return "未知时间";
  return new Date(timestamp).toLocaleString();
}

function statusTone(status: number): "ok" | "info" | "warn" | "danger" | "neutral" {
  if (status >= 200 && status < 300) return "ok";
  if (status >= 300 && status < 400) return "info";
  if (status >= 400 && status < 500) return "warn";
  if (status >= 500) return "danger";
  return "neutral";
}

function methodColor(method: string): string {
  switch (method) {
    case "GET": return c.chart(1);
    case "POST": return c.chart(0);
    case "PUT": return c.chart(4);
    case "PATCH": return c.chart(2);
    case "DELETE": return c.danger();
    default: return c.muted();
  }
}

export default function ApiClient() {
  const draft = signal<RequestDraft>(createDraft());
  const savedRequests = signal<SavedRequest[]>([]);
  const history = signal<HistoryEntry[]>([]);
  const selectedSavedId = signal<string | null>(null);
  const selectedHistoryId = signal<string | null>(null);
  const sidebarTab = signal<SidebarTab>("saved");
  const filter = signal("");
  const requestTab = signal<RequestTab>("params");
  const responseTab = signal<ResponseTab>("body");
  const bodyMode = signal<BodyMode>("pretty");
  const timeoutText = signal("30");
  const response = signal<ResponseSnapshot | null>(null);
  const loading = signal(true);
  const loadError = signal<string | null>(null);
  const saving = signal(false);
  const sending = signal(false);
  const requestError = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const noticeTone = signal<NoticeTone>("neutral");
  const page = signal<WorkspacePage>("workspace");
  const attachments = new Map<string, File>();
  let activeRequest: AbortController | null = null;
  let requestSequence = 0;

  function say(message: string, tone: NoticeTone = "ok"): void {
    notice.set(message);
    noticeTone.set(tone);
  }

  function stopForNavigation(): void {
    requestSequence += 1;
    activeRequest?.abort();
    activeRequest = null;
    sending.set(false);
  }

  function loadDraft(next: RequestDraft, savedId: string | null, historyId: string | null): void {
    stopForNavigation();
    attachments.clear();
    draft.set(cloneDraft(next));
    timeoutText.set(String(next.timeoutMs / 1000));
    selectedSavedId.set(savedId);
    selectedHistoryId.set(historyId);
    response.set(null);
    requestError.set(null);
    notice.set(null);
    requestTab.set("params");
    responseTab.set("body");
  }

  async function pickAttachment(row: KeyValue): Promise<void> {
    try {
      const picked = await Picker.pickFiles({ multiple: false });
      const file = picked[0]?.file;
      if (!file) return;
      if (file.size > 100 * 1024 * 1024) {
        say("附件不能超过 100 MB。", "warn");
        return;
      }
      attachments.set(row.id, file);
      updateRows("bodyRows", (rows) => rows.map((item) => item.id === row.id ? { ...item, fileName: file.name, fileSize: file.size } : item));
      say(`已选择附件 ${file.name}。`);
    } catch (failure) {
      say(`选择附件失败：${errorMessage(failure)}`, "danger");
    }
  }

  async function downloadResponse(): Promise<void> {
    const current = response();
    if (!current) return;
    try {
      const data = current.fileData ?? new TextEncoder().encode(current.rawBody);
      const contentType = current.headers.find((header) => header.key.toLowerCase() === "content-type")?.value ?? "";
      const extension = current.isJson ? "json" : contentType.includes("xml") ? "xml" : contentType.includes("html") ? "html" : contentType.includes("pdf") ? "pdf" : contentType.includes("png") ? "png" : "txt";
      const pathName = new URL(current.url).pathname.split("/").filter(Boolean).at(-1) || `response.${extension}`;
      const saved = await Picker.saveFile({
        defaultPath: pathName.includes(".") ? pathName : `${pathName}.${extension}`,
        data,
      });
      if (saved) say(`文件已保存到 ${saved}。`);
    } catch (failure) {
      say(`下载文件失败：${errorMessage(failure)}`, "danger");
    }
  }

  function newRequest(): void {
    loadDraft(createDraft(), null, null);
  }

  function updateDraft(patch: Partial<RequestDraft>): void {
    draft.set({ ...draft(), ...patch });
    selectedHistoryId.set(null);
    requestError.set(null);
    notice.set(null);
  }

  function updateRows(key: "params" | "headers" | "bodyRows" | "variables", update: (rows: KeyValue[]) => KeyValue[]): void {
    const rows = update(draft()[key]);
    updateDraft({ [key]: rows });
  }

  function changeTimeout(value: string): void {
    timeoutText.set(value);
    selectedHistoryId.set(null);
    requestError.set(null);
    notice.set(null);
  }

  function withValidTimeout(): RequestDraft {
    const seconds = Number(timeoutText());
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 120) {
      throw new Error("超时时间必须是 1–120 秒之间的数字。");
    }
    return { ...cloneDraft(draft()), timeoutMs: Math.round(seconds * 1000) };
  }

  function dirty(): boolean {
    const seconds = Number(timeoutText());
    const timeoutMs = Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
    if (timeoutMs !== draft().timeoutMs) return true;
    const id = selectedSavedId();
    if (id === null) return true;
    const saved = savedRequests().find((item) => item.id === id);
    return saved === undefined || serialize(saved.draft) !== serialize(draft());
  }

  async function init(): Promise<void> {
    loading.set(true);
    loadError.set(null);
    try {
      const savedJson = await Storage.getItem(SAVED_REQUESTS_KEY);
      const historyJson = await Storage.getItem(HISTORY_KEY);
      savedRequests.set(parseSavedRequests(savedJson));
      history.set(parseHistory(historyJson));
    } catch (failure) {
      loadError.set(`读取本地请求数据失败：${errorMessage(failure)}`);
    } finally {
      loading.set(false);
    }
  }

  async function saveRequest(): Promise<void> {
    if (saving()) return;
    saving.set(true);
    try {
      const current = withValidTimeout();
      const selected = selectedSavedId();
      const exists = selected !== null && savedRequests().some((item) => item.id === selected);
      if (!exists && savedRequests().length >= MAX_SAVED_REQUESTS) {
        throw new Error(`最多保存 ${MAX_SAVED_REQUESTS} 个请求，请先删除不再需要的请求。`);
      }
      const id = exists && selected !== null ? selected : createId();
      const item: SavedRequest = { id, updatedAt: Date.now(), draft: current };
      const next = (exists
        ? savedRequests().map((saved) => saved.id === id ? item : saved)
        : [item, ...savedRequests()]
      ).sort((left, right) => right.updatedAt - left.updatedAt);
      await Storage.setItem(SAVED_REQUESTS_KEY, serialize(next));
      savedRequests.set(next);
      draft.set(cloneDraft(current));
      selectedSavedId.set(id);
      selectedHistoryId.set(null);
      say(exists ? "请求已保存。" : "请求已保存到左侧列表。");
    } catch (failure) {
      say(`保存失败：${errorMessage(failure)}`, "danger");
    } finally {
      saving.set(false);
    }
  }

  async function importSavedRequests(incoming: SavedRequest[]): Promise<void> {
    if (incoming.length === 0) throw new Error("没有可导入的请求。");
    if (savedRequests().length + incoming.length > MAX_SAVED_REQUESTS) {
      throw new Error(`导入后最多只能有 ${MAX_SAVED_REQUESTS} 个请求，请先删除部分请求。`);
    }
    const usedIds = new Set(savedRequests().map((item) => item.id));
    const imported = incoming.map((item) => {
      const id = usedIds.has(item.id) ? createId() : item.id;
      usedIds.add(id);
      return { id, updatedAt: Date.now(), draft: normalizeDraft(item.draft) };
    });
    const next = [...imported, ...savedRequests()];
    await Storage.setItem(SAVED_REQUESTS_KEY, serialize(next));
    savedRequests.set(next);
    loadDraft(imported[0].draft, imported[0].id, null);
    sidebarTab.set("saved");
  }

  async function importOpenApiDrafts(drafts: RequestDraft[]): Promise<void> {
    await importSavedRequests(drafts.map((draft) => ({ id: createId(), updatedAt: Date.now(), draft })));
  }

  async function deleteSaved(): Promise<void> {
    const id = selectedSavedId();
    const target = savedRequests().find((item) => item.id === id);
    if (!target) return;
    const { action } = await AlertDialog.show({
      title: "删除已保存请求？",
      description: `将删除“${requestDisplayName(target.draft)}”，此操作无法撤销。`,
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "delete", label: "删除", role: "destructive" },
      ],
      closeOnEscape: true,
    });
    if (action !== "delete") return;
    try {
      const next = savedRequests().filter((item) => item.id !== target.id);
      await Storage.setItem(SAVED_REQUESTS_KEY, serialize(next));
      savedRequests.set(next);
      newRequest();
      say("已删除保存的请求。", "neutral");
    } catch (failure) {
      say(`删除失败：${errorMessage(failure)}`, "danger");
    }
  }

  async function clearHistory(): Promise<void> {
    if (history().length === 0) return;
    const { action } = await AlertDialog.show({
      title: "清空请求历史？",
      description: "只会清空历史记录，不会影响已保存请求。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "clear", label: "清空", role: "destructive" },
      ],
      closeOnEscape: true,
    });
    if (action !== "clear") return;
    try {
      await Storage.removeItem(HISTORY_KEY);
      history.set([]);
      selectedHistoryId.set(null);
      say("请求历史已清空。", "neutral");
    } catch (failure) {
      say(`清空历史失败：${errorMessage(failure)}`, "danger");
    }
  }

  async function recordHistory(sent: RequestDraft, result: ResponseSnapshot | null, failure?: string): Promise<void> {
    const next = prependHistory(history(), historyEntry(sent, result, failure));
    history.set(next);
    try {
      await Storage.setItem(HISTORY_KEY, serialize(next));
    } catch (error) {
      say(`历史已保留在当前页面，但写入本机存储失败：${errorMessage(error)}`, "danger");
    }
  }

  async function sendRequest(): Promise<void> {
    if (sending()) return;
    let sent: RequestDraft;
    try {
      sent = withValidTimeout();
      draft.set(cloneDraft(sent));
    } catch (failure) {
      requestError.set(errorMessage(failure));
      return;
    }
    const mine = ++requestSequence;
    const controller = new AbortController();
    activeRequest = controller;
    sending.set(true);
    requestError.set(null);
    response.set(null);
    responseTab.set("body");
    bodyMode.set("pretty");
    notice.set(null);
    try {
      const result = await executeRequest(sent, controller.signal, fetch, attachments);
      if (mine !== requestSequence) return;
      response.set(result);
      await recordHistory(sent, result);
    } catch (failure) {
      if (mine !== requestSequence) return;
      const message = errorMessage(failure);
      requestError.set(message);
      await recordHistory(sent, null, message);
    } finally {
      if (mine === requestSequence) {
        activeRequest = null;
        sending.set(false);
      }
    }
  }

  async function copyText(value: string, label: string): Promise<void> {
    if (!value) return;
    try {
      await Clipboard.writeText(value);
      say(`已复制${label}。`);
    } catch (failure) {
      say(`复制失败：${errorMessage(failure)}`, "danger");
    }
  }

  function responseCopyText(): string {
    const current = response();
    if (!current) return "";
    if (responseTab() === "headers") return current.headers.map((header) => `${header.key}: ${header.value}`).join("\n");
    if (responseTab() === "cookies") return current.cookies.join("\n");
    return bodyMode() === "raw" ? current.rawBody : current.body;
  }

  function filteredSaved(): SavedRequest[] {
    const needle = filter().trim().toLowerCase();
    if (!needle) return savedRequests();
    return savedRequests().filter((item) => [item.draft.name, item.draft.method, item.draft.url].join(" ").toLowerCase().includes(needle));
  }

  function filteredHistory(): HistoryEntry[] {
    const needle = filter().trim().toLowerCase();
    if (!needle) return history();
    return history().filter((entry) => [entry.method, entry.url, entry.status, entry.error ?? ""].join(" ").toLowerCase().includes(needle));
  }

  function sidebarContent(): JSX.Element {
    if (sidebarTab() === "saved") {
      const items = filteredSaved();
      if (items.length === 0) {
        return <Empty title={savedRequests().length === 0 ? "还没有保存的请求" : "没有匹配的请求"} hint="编辑右侧请求后点击保存，下次可继续使用。" />;
      }
      return (
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ padding: 6, gap: 3 }}>
            {items.map((item) => (
              <View
                role="button"
                accessibilityLabel={`打开请求 ${requestDisplayName(item.draft)}`}
                accessibilityState={{ selected: selectedSavedId() === item.id }}
                onPress={() => {
                  const target = savedRequests().find((saved) => saved.id === item.id);
                  if (target) loadDraft(target.draft, target.id, null);
                }}
                hoverStyle={{ backgroundColor: c.sidebarActive() }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 8,
                  borderRadius: r.control,
                  gap: 3,
                  backgroundColor: selectedSavedId() === item.id ? c.hover() : "transparent",
                  cursor: "default",
                }}
              >
                <Row gap={6}>
                  <Text style={{ fontSize: 10, fontWeight: "600", color: methodColor(item.draft.method), width: 45, flexShrink: 0 }}>{item.draft.method}</Text>
                  <Text style={{ ...t.row, numberOfLines: 1, flex: 1, minWidth: 0 }}>{requestDisplayName(item.draft)}</Text>
                </Row>
                <Text style={{ ...t.meta, numberOfLines: 1, paddingLeft: 51 }}>{item.draft.url || "未填写 URL"}</Text>
              </View>
            ))}
          </View>
        </Scroll>
      );
    }
    const items = filteredHistory();
    if (items.length === 0) {
      return <Empty title={history().length === 0 ? "还没有请求历史" : "没有匹配的历史"} hint="发送请求后会记录最近 50 次；历史不保存请求体和鉴权。" />;
    }
    return (
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ padding: 6, gap: 3 }}>
          {items.map((entry) => (
            <View
              role="button"
              accessibilityLabel={`打开历史 ${entry.method} ${entry.url}`}
              accessibilityState={{ selected: selectedHistoryId() === entry.id }}
              onPress={() => loadDraft(draftFromHistory(entry), null, entry.id)}
              hoverStyle={{ backgroundColor: c.sidebarActive() }}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 8,
                borderRadius: r.control,
                gap: 3,
                backgroundColor: selectedHistoryId() === entry.id ? c.hover() : "transparent",
                cursor: "default",
              }}
            >
              <Row gap={6}>
                <Text style={{ fontSize: 10, fontWeight: "600", color: methodColor(entry.method), width: 45, flexShrink: 0 }}>{entry.method}</Text>
                <Text style={{ ...t.body, numberOfLines: 1, flex: 1, minWidth: 0 }}>{entry.url || "未填写 URL"}</Text>
              </Row>
              <Text style={{ ...t.meta, numberOfLines: 1, paddingLeft: 51 }}>
                {entry.error ? `失败 · ${clock(entry.at)}` : `${entry.status} · ${elapsed(entry.timeMs)} · ${humanBytes(entry.size)} · ${clock(entry.at)}`}
              </Text>
            </View>
          ))}
        </View>
      </Scroll>
    );
  }

  function authContent(): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0 }}>
        <If
          when={draft().auth.type === "none"}
          else={
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ padding: 12, gap: 9 }}>
                <If when={draft().auth.type === "bearer"}>
                  <Field testID="auth-token" label="Bearer Token" value={draft().auth.token} masked placeholder="令牌，支持 {{variable}}" onChange={(token) => updateDraft({ auth: { ...draft().auth, token } })} />
                </If>
                <If when={draft().auth.type === "basic"}>
                  <Row gap={8} align="stretch">
                    <Field label="Basic 用户名" value={draft().auth.username} placeholder="用户名" onChange={(username) => updateDraft({ auth: { ...draft().auth, username } })} style={{ flex: 1 }} />
                    <Field label="Basic 密码" value={draft().auth.password} masked placeholder="密码" onChange={(password) => updateDraft({ auth: { ...draft().auth, password } })} style={{ flex: 1 }} />
                  </Row>
                </If>
                <If when={draft().auth.type === "api-key"}>
                  <Row gap={8} align="stretch">
                    <Field label="API Key 名称" value={draft().auth.key} placeholder="例如 X-API-Key" onChange={(key) => updateDraft({ auth: { ...draft().auth, key } })} style={{ flex: 1 }} />
                    <Field label="API Key 值" value={draft().auth.value} masked placeholder="密钥" onChange={(value) => updateDraft({ auth: { ...draft().auth, value } })} style={{ flex: 1 }} />
                    <SelectField
                      label="API Key 位置"
                      value={draft().auth.addTo}
                      options={[{ value: "header", title: "Header" }, { value: "query", title: "Query" }]}
                      onChange={(addTo) => updateDraft({ auth: { ...draft().auth, addTo: addTo === "query" ? "query" : "header" } })}
                      style={{ width: 110, flexShrink: 0 }}
                    />
                  </Row>
                </If>
                <If when={draft().auth.type === "api-key"}>
                  <Text style={t.meta}>API Key 会附加到请求头或 URL 查询参数；手动请求头优先。</Text>
                </If>
                <Text style={t.meta}>保存请求会明文保存鉴权字段，请勿保存生产密钥。</Text>
              </View>
            </Scroll>
          }
        >
          <Empty title="此请求不自动附加鉴权" hint="也可以在 Headers 中手动添加 Authorization。" />
        </If>
      </View>
    );
  }

  function formatRawBody(): void {
    try {
      const formatted = JSON.stringify(JSON.parse(draft().rawBody), null, 2);
      updateDraft({ rawBody: formatted });
      say("JSON 已格式化。");
    } catch (failure) {
      say(`JSON 格式化失败：${errorMessage(failure)}`, "danger");
    }
  }

  function bodyContent(): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={draft().bodyType === "none"}>
          <Empty title="此请求不发送请求体" hint="选择 Raw、URL encoded 或 Form data 添加请求体。" />
        </If>
        <If when={draft().bodyType === "raw"}>
          <View style={{ flex: 1, minHeight: 0, padding: 10, gap: 7 }}>
            <Row style={{ flexShrink: 0 }}>
              <SelectField
                label="Raw 语言"
                value={draft().rawLanguage}
                options={LANGUAGE_OPTIONS}
                onChange={(value) => {
                  if (isKnownRawLanguage(value)) updateDraft({ rawLanguage: value as RawLanguage });
                }}
                style={{ width: 130 }}
              />
              <Text style={t.meta}>{draft().rawLanguage === "json" ? "语法高亮 · 发送前校验 JSON" : "自动补充对应的 Content-Type"}</Text>
              <View style={{ flex: 1 }} />
              {draft().rawLanguage === "json" ? <Button label="格式化 JSON" small disabled={!draft().rawBody.trim()} onPress={formatRawBody} /> : null}
            </Row>
            <CodeEditor
              label="Raw 请求体编辑器"
              value={draft().rawBody}
              language={draft().rawLanguage === "json" ? "json" : draft().rawLanguage === "xml" || draft().rawLanguage === "html" ? "xml" : draft().rawLanguage}
              placeholder={draft().rawLanguage === "json" ? '{\n  "name": "Navop"\n}' : "输入请求体，支持 {{variable}}"}
              onChange={(rawBody) => updateDraft({ rawBody })}
              softWrap
            />
          </View>
        </If>
        <If when={draft().bodyType === "urlencoded" || draft().bodyType === "form-data"}>
          <KeyValueEditor
            noun="表单字段"
            rows={draft().bodyRows}
            onChange={(rows) => updateRows("bodyRows", rows)}
            keyPlaceholder="字段名"
            valuePlaceholder="文本值"
            hint={draft().bodyType === "form-data" ? "文本或文件字段；文件通过系统选择器附加。" : "字段会按 application/x-www-form-urlencoded 编码。"}
        onPickAttachment={(row) => void pickAttachment(row)}
          />
        </If>
      </View>
    );
  }

  function requestTabOptions() {
    const current = draft();
    return REQUEST_TAB_OPTIONS.map((option) => {
      if (option.value === "params") return { ...option, label: current.params.length ? `Params ${current.params.length}` : "Params" };
      if (option.value === "headers") return { ...option, label: current.headers.length ? `Headers ${current.headers.length}` : "Headers" };
      if (option.value === "body") return { ...option, label: current.bodyType === "none" ? "Body" : "Body •" };
      if (option.value === "auth") return { ...option, label: current.auth.type === "none" ? "Auth" : "Auth •" };
      return { ...option, label: current.variables.length ? `变量 ${current.variables.length}` : "变量" };
    });
  }

  function responseContent(): JSX.Element {
    if (sending()) return <Loading label="请求中…" />;
    const current = response();
    if (!current) {
      return (
        <View style={{ flex: 1, minHeight: 0 }}>
          {requestError() !== null ? (
            <View style={{ paddingHorizontal: 14, paddingTop: 10 }}><Notice message={requestError() ?? ""} tone="danger" /></View>
          ) : null}
          <Empty title={requestError() ? "请求未完成" : "发送请求后在这里查看响应"} hint={requestError() ? "修正请求后重新发送；失败记录也会保留在历史中。" : "支持状态、耗时、大小、响应正文、响应头和 Cookies。"} />
        </View>
      );
    }
    if (responseTab() === "headers") {
      if (current.headers.length === 0) return <Empty title="响应没有 Headers" />;
      return (
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ padding: 12, gap: 1 }}>
            {current.headers.map((header, index) => (
              <Row gap={12} align="flex-start" style={{ paddingVertical: 6, borderBottomWidth: index + 1 < current.headers.length ? 1 : 0, borderBottomColor: c.line() }}>
                <Text style={{ ...t.mono, width: 180, flexShrink: 0, userSelect: "text" }}>{header.key}</Text>
                <Text style={{ ...t.body, flex: 1, minWidth: 0, userSelect: "text" }}>{header.value}</Text>
              </Row>
            ))}
          </View>
        </Scroll>
      );
    }
    if (responseTab() === "cookies") {
      if (current.cookies.length === 0) return <Empty title="没有 Set-Cookie" hint="只有响应实际返回的 Set-Cookie 会显示在这里。" />;
      return (
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View selectable style={{ padding: 14, gap: 8 }}>
            {current.cookies.map((cookie) => <Text style={{ ...t.mono, lineHeight: 18 }}>{cookie}</Text>)}
          </View>
        </Scroll>
      );
    }
    if (!current.body && !current.rawBody) return <Empty title="响应正文为空" />;
    return (
      <View style={{ flex: 1, minHeight: 0, padding: 10, gap: 7 }}>
        <Row style={{ flexShrink: 0 }}>
          {current.isJson && !current.truncated ? (
            <Segmented
              options={[{ value: "pretty", label: "Pretty" }, { value: "raw", label: "Raw" }]}
              value={bodyMode()}
              onChange={bodyMode.set}
              size="small"
            />
          ) : null}
          {current.truncated ? <Notice message="正文过大，仅显示前 100 万字符。" tone="warn" /> : null}
          <View style={{ flex: 1 }} />
          <Text style={t.meta}>{`${current.rawBody.length} 字符`}</Text>
        </Row>
        <CodeEditor
          label="响应正文"
          value={bodyMode() === "raw" ? current.rawBody : current.body}
          language={current.isJson ? "json" : "text"}
          readOnly
          softWrap
          onChange={() => {}}
        />
      </View>
    );
  }

  void init();
  effect(() => {
    cleanup(() => {
      requestSequence += 1;
      activeRequest?.abort();
      activeRequest = null;
    });
  });

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: c.bg() }}>
      {loading() ? (
        <Loading label="正在读取已保存请求…" />
      ) : loadError() !== null ? (
        <LoadError message={loadError() ?? ""} onRetry={() => void init()} />
      ) : page() === "import-export" ? (
        <ImportExportPage savedRequests={savedRequests()} onImport={importSavedRequests} onClose={() => page.set("workspace")} />
      ) : page() === "swagger" ? (
        <SwaggerImportPage onImport={importOpenApiDrafts} onClose={() => page.set("workspace")} />
      ) : (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: c.bg(), flexDirection: "row" }}>
      <View style={{ width: 272, flexShrink: 0, backgroundColor: c.sidebar(), borderRightWidth: 1, borderRightColor: c.sidebarLine() }}>
        <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10, gap: 9, flexShrink: 0 }}>
          <Row gap={9}>
            <View style={{ width: 36, height: 36, flexShrink: 0, borderRadius: 10, backgroundColor: c.accent(), alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 11, fontWeight: "700", color: c.accentText() }}>API</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ ...t.h1, fontSize: 16 }}>接口调试</Text>
              <Text style={t.meta}>API Workbench · 本地工作区</Text>
            </View>
            <Button label="新建请求" small tone="primary" onPress={newRequest} />
          </Row>
          <Row gap={6} wrap>
            <Button label="导入 / 导出" small onPress={() => page.set("import-export")} />
            <Button label="Swagger / OpenAPI" small onPress={() => page.set("swagger")} />
          </Row>
          <Row>
            <Segmented
              options={[{ value: "saved", label: `已保存 ${savedRequests().length}` }, { value: "history", label: `历史 ${history().length}` }]}
              value={sidebarTab()}
              onChange={sidebarTab.set}
              size="small"
            />
            <View style={{ flex: 1 }} />
            {sidebarTab() === "history" && history().length > 0 ? <Button label="清空历史" small onPress={() => void clearHistory()} /> : null}
          </Row>
          <SearchField value={filter()} onChange={filter.set} placeholder="筛选请求或历史" width={248} />
        </View>
        {sidebarContent()}
        <View style={{ padding: 10, borderTopWidth: 1, borderTopColor: c.sidebarLine(), flexShrink: 0 }}>
          <Text style={t.meta}>保存请求含鉴权明文；历史不含请求体。</Text>
        </View>
      </View>

      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 11, gap: 8, flexShrink: 0, backgroundColor: c.panel(), borderBottomWidth: 1, borderBottomColor: c.line() }}>
          <Row gap={8}>
            <Field
              label="请求名称"
              testID="request-name"
              value={draft().name}
              placeholder="请求名称（可选）"
              onChange={(name) => updateDraft({ name })}
              style={{ flex: 1 }}
            />
            <Text style={{ ...t.meta, flexShrink: 0 }}>{selectedSavedId() === null ? "未保存" : dirty() ? "有未保存修改" : "已保存"}</Text>
            <Button label={saving() ? "保存中…" : "保存请求"} disabled={saving()} onPress={() => void saveRequest()} />
            {selectedSavedId() !== null ? <Button label="删除" tone="danger" onPress={() => void deleteSaved()} /> : null}
          </Row>
          <Row gap={7} align="stretch">
            <SelectField
              label="请求方法"
              value={draft().method}
              options={METHOD_OPTIONS}
              color={methodColor(draft().method)}
              onChange={(value) => {
                if ((HTTP_METHODS as readonly string[]).includes(value)) updateDraft({ method: value as HttpMethod });
              }}
              style={{ width: 105, flexShrink: 0 }}
            />
            <Field
              label="请求 URL"
              testID="request-url"
              value={draft().url}
              placeholder="https://api.example.com/users"
              onChange={(url) => updateDraft({ url })}
              style={{ flex: 1 }}
            />
            <View style={{ width: 62, flexShrink: 0, gap: 2 }}>
              <Text style={{ ...t.meta, fontSize: 9 }}>超时 / 秒</Text>
              <Field label="超时秒数" testID="request-timeout" value={timeoutText()} onChange={changeTimeout} style={{ height: 30 }} />
            </View>
            <Button
              label={sending() ? "取消请求" : "发送请求"}
              tone={sending() ? "danger" : "primary"}
              onPress={() => sending() ? activeRequest?.abort() : void sendRequest()}
            />
          </Row>
        </View>

        <View style={{ height: 252, flexShrink: 0, borderBottomWidth: 1, borderBottomColor: c.line() }}>
          <View style={{ paddingHorizontal: 12, paddingVertical: 8, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Segmented options={requestTabOptions()} value={requestTab()} onChange={requestTab.set} size="small" />
            <View style={{ flex: 1 }} />
            {requestTab() === "body" ? (
              <Segmented
                options={BODY_TYPE_OPTIONS}
                value={draft().bodyType}
                onChange={(value) => {
                  if (isKnownBodyType(value)) updateDraft({ bodyType: value });
                }}
                size="small"
              />
            ) : null}
            {requestTab() === "auth" ? (
              <SelectField
                label="鉴权方式"
                value={draft().auth.type}
                options={AUTH_OPTIONS}
                onChange={(value) => {
                  if (isKnownAuthType(value)) updateDraft({ auth: { ...draft().auth, type: value } });
                }}
                style={{ width: 130 }}
              />
            ) : null}
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={requestTab() === "params"}>
              <KeyValueEditor noun="参数" rows={draft().params} onChange={(rows) => updateRows("params", rows)} hint="查询参数会编码并追加到 URL，重复字段会保留。" />
            </If>
            <If when={requestTab() === "headers"}>
              <KeyValueEditor noun="请求头" rows={draft().headers} keyPlaceholder="Header" valuePlaceholder="值" onChange={(rows) => updateRows("headers", rows)} hint="例如 Content-Type、X-Trace；值支持变量替换。" />
            </If>
            <If when={requestTab() === "body"}>{bodyContent()}</If>
            <If when={requestTab() === "auth"}>{authContent()}</If>
            <If when={requestTab() === "variables"}>
              <KeyValueEditor noun="变量" rows={draft().variables} keyPlaceholder="变量名" valuePlaceholder="变量值" onChange={(rows) => updateRows("variables", rows)} hint="在 URL、请求头、请求体和鉴权中使用 {{name}}。" />
            </If>
          </View>
        </View>

        {notice() !== null ? (
          <View style={{ minHeight: 25, paddingHorizontal: 14, paddingVertical: 5, flexShrink: 0 }}>
            <Notice message={notice() ?? ""} tone={noticeTone()} />
          </View>
        ) : null}

        <View style={{ flex: 1, minHeight: 180 }}>
          <View style={{ paddingHorizontal: 14, paddingTop: 9, paddingBottom: 7, gap: 6, flexShrink: 0, backgroundColor: c.panel(), borderBottomWidth: 1, borderBottomColor: c.line() }}>
            <Row gap={8}>
              <Text style={t.h2}>响应</Text>
              {response() !== null ? <Badge text={`${response()?.status} ${response()?.statusText ?? ""}`.trim()} tone={statusTone(response()?.status ?? 0)} /> : null}
              {response() !== null ? <Text style={{ ...t.mono, color: c.muted() }}>{elapsed(response()?.timeMs ?? 0)}</Text> : null}
              {response() !== null ? <Badge text={humanBytes(response()?.size ?? 0)} /> : null}
              {sending() ? <Text style={t.meta}>请求中</Text> : null}
              <View style={{ flex: 1 }} />
              <Segmented options={RESPONSE_TAB_OPTIONS} value={responseTab()} onChange={responseTab.set} size="small" />
              <Button label="复制" small disabled={responseCopyText().length === 0} onPress={() => void copyText(responseCopyText(), responseTab() === "body" ? "响应正文" : responseTab() === "headers" ? "响应头" : "Cookies")} />
              <Button label="下载" small disabled={response() === null} onPress={() => void downloadResponse()} />
            </Row>
            {response() !== null ? <Text style={{ ...t.meta, numberOfLines: 1, userSelect: "text" }}>{response()?.url ?? ""}</Text> : null}
          </View>
          {responseContent()}
        </View>
      </View>
    </View>
      )}
    </View>
  );
}
