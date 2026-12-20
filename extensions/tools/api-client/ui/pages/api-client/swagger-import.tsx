import { signal, Text, View, Scroll, Clipboard } from "nsh";
import { Checkbox } from "nsh/base";
import { Badge, Button, Empty, Notice, Row, SearchField } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { draftForOperation, parseOpenApi, type OpenApiDocument } from "../../lib/openapi";
import { readTextFile } from "../../lib/file-import";
import type { RequestDraft } from "../../lib/model";
import { CodeEditor } from "./code-editor";
import { SelectField } from "./controls";

export function SwaggerImportPage(props: {
  onImport: (drafts: RequestDraft[]) => Promise<void>;
  onClose: () => void;
}) {
  const source = signal("");
  const fileName = signal("");
  const parsed = signal<OpenApiDocument | null>(null);
  const server = signal("");
  const selected = signal<string[]>([]);
  const filter = signal("");
  const busy = signal(false);
  const error = signal<string | null>(null);

  async function chooseFile(): Promise<void> {
    error.set(null);
    try {
      const file = await readTextFile(["json", "yaml", "yml"]);
      if (!file) return;
      source.set(file.text);
      fileName.set(file.name);
      parsed.set(null);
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
      fileName.set("剪贴板内容");
      parsed.set(null);
    } catch (failure) {
      error.set(failure instanceof Error ? failure.message : String(failure));
    }
  }

  function parse(): void {
    error.set(null);
    try {
      const document = parseOpenApi(source());
      parsed.set(document);
      server.set(document.servers[0] ?? "");
      selected.set(document.operations.map((operation) => operation.id));
    } catch (failure) {
      error.set(failure instanceof Error ? failure.message : String(failure));
    }
  }

  function visibleOperations() {
    const needle = filter().trim().toLowerCase();
    const operations = parsed()?.operations ?? [];
    if (!needle) return operations;
    return operations.filter((operation) => `${operation.name} ${operation.path} ${operation.tag}`.toLowerCase().includes(needle));
  }

  function toggle(id: string, checked: boolean): void {
    selected.set(checked ? [...selected(), id] : selected().filter((item) => item !== id));
  }

  async function importSelected(): Promise<void> {
    const document = parsed();
    if (!document || busy()) return;
    busy.set(true);
    error.set(null);
    try {
      const drafts = document.operations.filter((operation) => selected().includes(operation.id))
        .map((operation) => draftForOperation(operation, server()));
      if (drafts.length === 0) throw new Error("请至少选择一个接口。 ");
      await props.onImport(drafts);
      props.onClose();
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
          <Text style={{ ...t.h1, fontSize: 16 }}>Swagger / OpenAPI 导入</Text>
          <Text style={t.meta}>Swagger 2.0 · OpenAPI 3.x · JSON / YAML · 本地 $ref</Text>
        </View>
        <Button label="返回工作台" small onPress={props.onClose} />
      </Row>
      <If when={parsed() === null} else={
        <View style={{ flex: 1, minHeight: 0 }}>
          <View style={{ paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.line(), gap: 9 }}>
            <Row wrap gap={8}>
              <Badge text={parsed()?.title ?? ""} tone="info" />
              <Badge text={`${parsed()?.operations.length ?? 0} 个接口`} />
              <Text style={t.meta}>{parsed()?.kind === "openapi3" ? "OpenAPI 3.x" : "Swagger 2.0"}</Text>
              <View style={{ flex: 1 }} />
              <Button label="重新选择文档" small onPress={() => { parsed.set(null); selected.set([]); }} />
            </Row>
            <Row wrap gap={8}>
              <SelectField
                label="导入服务器"
                value={server()}
                options={(parsed()?.servers.length ?? 0) > 0 ? parsed()!.servers.map((value) => ({ value, title: value })) : [{ value: "", title: "未提供 Server" }]}
                onChange={server.set}
                style={{ flex: 1, minWidth: 280 }}
              />
              <SearchField value={filter()} onChange={filter.set} placeholder="筛选路径、名称或分组" width={240} />
            </Row>
            {parsed()?.warnings.length ? <Notice message={parsed()?.warnings.slice(0, 4).join("；") ?? ""} tone="warn" /> : null}
          </View>
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ padding: 12, gap: 4 }}>
              {visibleOperations().map((operation) => (
                <Checkbox
                  checked={selected().includes(operation.id)}
                  accessibilityLabel={`导入 ${operation.name}`}
                  onChange={({ checked }) => toggle(operation.id, checked)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 8, paddingVertical: 7, borderRadius: r.control }}
                  indicator={<Text style={{ color: selected().includes(operation.id) ? c.accent() : c.muted(), fontSize: 13 }}>{selected().includes(operation.id) ? "✓" : "○"}</Text>}
                >
                  <Text style={{ width: 48, flexShrink: 0, fontSize: 10, fontWeight: "600", color: c.chart(0) }}>{operation.method}</Text>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ ...t.body, numberOfLines: 1 }}>{operation.name}</Text>
                    <Text style={{ ...t.meta, numberOfLines: 1 }}>{operation.path}</Text>
                  </View>
                  <Text style={t.meta}>{operation.tag}</Text>
                </Checkbox>
              ))}
              {visibleOperations().length === 0 ? <Empty title="没有匹配的接口" hint="换一个筛选条件，或重新选择文档。" /> : null}
            </View>
          </Scroll>
          <Row style={{ paddingHorizontal: 18, paddingVertical: 11, borderTopWidth: 1, borderTopColor: c.line() }}>
            <Button label="全选" small onPress={() => selected.set(parsed()?.operations.map((operation) => operation.id) ?? [])} />
            <Button label="清空选择" small onPress={() => selected.set([])} />
            <View style={{ flex: 1 }} />
            <Button label={busy() ? "正在导入…" : `导入所选 ${selected().length} 个接口`} tone="primary" disabled={busy() || selected().length === 0} onPress={() => void importSelected()} />
          </Row>
        </View>
      }>
        <View style={{ padding: 18, gap: 10, flex: 1, minHeight: 0 }}>
          <Row>
            <Text style={t.body}>选择或粘贴文档后，先预览全部接口，再决定导入哪些请求。</Text>
            <View style={{ flex: 1 }} />
            <Button label="选择 JSON / YAML 文件" small onPress={() => void chooseFile()} />
            <Button label="剪贴板" small onPress={() => void pasteFromClipboard()} />
          </Row>
          {fileName() ? <Text style={t.meta}>{fileName()}</Text> : null}
          <CodeEditor
            label="Swagger OpenAPI 文档"
            value={source()}
            language="yaml"
            placeholder="粘贴 Swagger 2.0 或 OpenAPI 3.x JSON / YAML"
            maxHeight={480}
            onChange={(value) => { source.set(value); fileName.set(""); error.set(null); }}
          />
          {error() !== null ? <Notice message={error() ?? ""} tone="danger" /> : null}
          <Row>
            <Text style={t.meta}>不会发起网络请求；解析和导入均在本机完成。</Text>
            <View style={{ flex: 1 }} />
            <Button label="解析并预览" tone="primary" disabled={!source().trim()} onPress={parse} />
          </Row>
        </View>
      </If>
    </View>
  );
}
