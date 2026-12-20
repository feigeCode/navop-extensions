import { Clipboard, signal, Text, View } from "nsh";
import { Badge, Button, Notice, Row, Segmented } from "@navop/extension-kit/ui";
import { c, t } from "@navop/extension-kit/theme";
import { createBackup, parseImport } from "../../lib/collection";
import { readTextFile } from "../../lib/file-import";
import type { SavedRequest } from "../../lib/model";
import { CodeEditor } from "./code-editor";

export function ImportExportPage(props: {
  savedRequests: SavedRequest[];
  onImport: (requests: SavedRequest[]) => Promise<void>;
  onClose: () => void;
}) {
  const mode = signal<"import" | "export">("import");
  const source = signal("");
  const busy = signal(false);
  const message = signal<string | null>(null);
  const error = signal<string | null>(null);
  const warnings = signal<string[]>([]);

  async function chooseFile(): Promise<void> {
    error.set(null);
    try {
      const file = await readTextFile(["json"]);
      if (!file) return;
      source.set(file.text);
      message.set(`已读取 ${file.name}，确认内容后点击导入。`);
    } catch (failure) {
      error.set(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function pasteFromClipboard(): Promise<void> {
    error.set(null);
    try {
      const value = await Clipboard.readText();
      if (!value?.trim()) throw new Error("剪贴板中没有可导入的文本。");
      source.set(value);
      message.set("已读取剪贴板内容，确认后点击导入。");
    } catch (failure) {
      error.set(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function importNow(): Promise<void> {
    if (busy()) return;
    busy.set(true);
    error.set(null);
    warnings.set([]);
    try {
      const parsed = parseImport(source());
      await props.onImport(parsed.requests);
      warnings.set(parsed.warnings);
      message.set(`已导入 ${parsed.requests.length} 个请求${parsed.source === "postman" ? "（Postman Collection）" : "（Navop 备份）"}。`);
    } catch (failure) {
      error.set(failure instanceof Error ? failure.message : String(failure));
    } finally {
      busy.set(false);
    }
  }

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
      <Row style={{ paddingHorizontal: 18, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: c.line() }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ ...t.h1, fontSize: 16 }}>集合导入 / 导出</Text>
          <Text style={t.meta}>Navop 备份 · Postman Collection v2.0 / v2.1</Text>
        </View>
        <Button label="返回工作台" small onPress={props.onClose} />
      </Row>
      <View style={{ padding: 18, gap: 12, flex: 1, minHeight: 0 }}>
        <Row>
          <Segmented options={[{ value: "import", label: "导入集合" }, { value: "export", label: "导出备份" }]} value={mode()} onChange={mode.set} />
          <View style={{ flex: 1 }} />
          <Badge text={`${props.savedRequests.length} 个已保存请求`} tone="info" />
        </Row>
        <If when={mode() === "import"} else={
          <View style={{ flex: 1, minHeight: 0, gap: 9 }}>
            <Text style={t.body}>导出包含完整请求、请求体、变量和鉴权配置；请妥善保管 JSON 内容。</Text>
            <CodeEditor label="导出的集合 JSON" value={createBackup(props.savedRequests)} readOnly language="json" maxHeight={480} />
            <Row>
              <Text style={t.meta}>当前没有系统保存对话框接口，可直接复制到 .json 文件。</Text>
              <View style={{ flex: 1 }} />
              <Button label="复制备份 JSON" tone="primary" onPress={() => {
                void Clipboard.writeText(createBackup(props.savedRequests)).then(
                  () => message.set("备份 JSON 已复制。"),
                  (failure) => error.set(failure instanceof Error ? failure.message : String(failure)),
                );
              }} />
            </Row>
            {error() !== null ? <Notice message={error() ?? ""} tone="danger" /> : null}
            {message() !== null ? <Notice message={message() ?? ""} tone="ok" /> : null}
          </View>
        }>
          <View style={{ flex: 1, minHeight: 0, gap: 9 }}>
            <Row>
              <Text style={t.body}>粘贴 JSON，或选择 Navop / Postman 导出文件。导入不会覆盖同名请求。</Text>
              <View style={{ flex: 1 }} />
              <Button label="选择 JSON 文件" small onPress={() => void chooseFile()} />
              <Button label="剪贴板" small onPress={() => void pasteFromClipboard()} />
            </Row>
            <CodeEditor
              label="集合导入 JSON"
              value={source()}
              language="json"
              placeholder="粘贴 Navop 备份或 Postman Collection JSON"
              maxHeight={480}
              onChange={(value) => { source.set(value); error.set(null); message.set(null); }}
            />
            {error() !== null ? <Notice message={error() ?? ""} tone="danger" /> : null}
            {message() !== null ? <Notice message={message() ?? ""} tone="ok" /> : null}
            {warnings().length > 0 ? <Notice message={warnings().join("；")} tone="warn" /> : null}
            <Row>
              <Text style={t.meta}>鉴权字段会明文保存在本机扩展 Storage 中。</Text>
              <View style={{ flex: 1 }} />
              <Button label={busy() ? "正在导入…" : "导入到已保存请求"} tone="primary" disabled={busy() || !source().trim()} onPress={() => void importNow()} />
            </Row>
          </View>
        </If>
      </View>
    </View>
  );
}
