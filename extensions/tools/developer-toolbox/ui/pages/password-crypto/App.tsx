import { Clipboard, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Badge, Button, Notice, Row, Segmented, Toolbar } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { decryptText, encryptText } from "./crypto";

function PasswordField(props: { value: string; onChange: (value: string) => void; masked: boolean }) {
  return <View style={{ height: 34, paddingHorizontal: 10, borderRadius: r.control, borderWidth: 1, borderColor: c.field(), backgroundColor: c.bg() }}>
    <Input testID="加密口令" accessibilityLabel="加密口令" value={props.value} onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      placeholder="输入口令；口令不会写入文件或发送到网络" masked={props.masked} autoCapitalize="none" autoCorrect={false}
      style={{ flex: 1, fontSize: 12.5, paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}
function Editor(props: { value: string; onChange: (value: string) => void; label: string; placeholder: string; readonly?: boolean }) {
  return <View style={{ flex: 1, minHeight: 230, borderRadius: r.control, borderWidth: 1, borderColor: c.field(), backgroundColor: c.bg(), padding: 12 }}>
    <Input accessibilityLabel={props.label} testID={props.label} value={props.value} onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      placeholder={props.placeholder} multiline readonly={props.readonly === true} autoCapitalize="none" autoCorrect={false}
      style={{ flex: 1, fontSize: 12.5, lineHeight: 20, fontVariant: ["tabular-nums"], paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}
function App() {
  const mode = signal<"encrypt" | "decrypt">("encrypt");
  const password = signal("");
  const masked = signal(true);
  const input = signal("");
  const output = signal("");
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const busy = signal(false);
  function changeMode(value: "encrypt" | "decrypt") { mode.set(value); input.set(""); output.set(""); error.set(null); notice.set(null); }
  async function execute() {
    if (busy()) return;
    if (!input()) { error.set("请先输入要处理的内容。"); return; }
    if (!password()) { error.set("请输入非空口令。"); return; }
    busy.set(true); error.set(null); notice.set(null);
    try {
      output.set(mode() === "encrypt" ? await encryptText(input(), password()) : await decryptText(input(), password()));
    } catch (failure) { output.set(""); error.set(failure instanceof Error ? failure.message : String(failure)); }
    finally { busy.set(false); }
  }
  function swap() {
    if (!output()) return;
    const previous = input();
    input.set(output()); output.set(""); mode.set(mode() === "encrypt" ? "decrypt" : "encrypt");
    error.set(null); notice.set(previous.length > 0 ? "已交换输入与输出，可继续验证往返结果。" : null);
  }
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
    <Toolbar title="AES 文本加密" hint="AES-256-GCM · PBKDF2-SHA256 · 本机计算" right={<Row gap={6}>
      <Badge text={mode() === "encrypt" ? "加密模式" : "解密模式"} tone="info" />
      <Button label="清空" small onPress={() => { input.set(""); output.set(""); password.set(""); error.set(null); }} />
    </Row>} />
    <View style={{ padding: 16, borderBottomWidth: 1, borderBottomColor: c.line(), gap: 10 }}>
      <Row wrap gap={10} align="stretch">
        <View style={{ flex: 1, flexBasis: 280, minWidth: 260, gap: 6 }}>
          <Text style={t.label}>1. 选择操作</Text>
          <Segmented options={[{ value: "encrypt", label: "加密文本" }, { value: "decrypt", label: "解密密文" }]} value={mode()} onChange={changeMode} />
        </View>
        <View style={{ flex: 2, flexBasis: 320, minWidth: 300, gap: 6 }}>
          <Text style={t.label}>2. 设置口令</Text>
          <Row gap={6}><View style={{ flex: 1 }}><PasswordField value={password()} onChange={(value) => { password.set(value); error.set(null); }} masked={masked()} /></View><Button label={masked() ? "显示" : "隐藏"} small onPress={() => masked.set(!masked())} /></Row>
        </View>
      </Row>
      <Text style={t.meta}>每次加密生成随机盐和 IV；跨设备解密需保留完整 `NAVOP1.` 密文并使用相同口令。</Text>
    </View>
    <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
      <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row><Text style={t.h2}>{mode() === "encrypt" ? "明文" : "密文"}</Text><Text style={t.meta}>{`${input().length} 字符`}</Text></Row>
          <Editor label={mode() === "encrypt" ? "待加密明文" : "待解密密文"} value={input()} onChange={(value) => { input.set(value); error.set(null); }} placeholder={mode() === "encrypt" ? "输入需要保护的文本、配置或密钥材料" : "粘贴完整的 NAVOP1. 密文"} />
        </View>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row><Text style={t.h2}>{mode() === "encrypt" ? "加密结果" : "解密结果"}</Text><Button label="复制" small disabled={!output()} onPress={() => { void Clipboard.writeText(output()); notice.set("已复制结果。"); }} /></Row>
          <View selectable style={{ flex: 1 }}><Editor label="加密输出" value={output()} onChange={() => {}} placeholder="执行后在这里查看结果" readonly /></View>
        </View>
      </Row>
    </View>
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line() }}>
      <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
        <View style={{ flex: 1, minWidth: 250 }}>{() => <Notice message={error() ?? notice() ?? "口令丢失后无法恢复；密文被篡改或口令错误时，AES-GCM 会拒绝解密。"} tone={error() ? "danger" : "neutral"} />}</View>
        <Row gap={6}><Button label="结果回填并反向" small disabled={!output()} onPress={swap} /><Button label={busy() ? "计算中…" : mode() === "encrypt" ? "加密文本" : "解密密文"} tone="primary" disabled={busy()} onPress={() => void execute()} /></Row>
      </Row>
    </View>
  </View>;
}
export default App;
