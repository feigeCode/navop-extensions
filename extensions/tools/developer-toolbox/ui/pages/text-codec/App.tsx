import { Clipboard, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { createHash, createHmac, randomUUID } from "crypto";
import { Buffer } from "buffer";
import { Button, Empty, Notice, Row, Segmented, Stack, Toolbar } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";

type Codec = "base64" | "base64url" | "hex" | "url";
type Direction = "encode" | "decode";
type Digest = "sha1" | "sha256" | "sha512";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function Field(props: { value: string; onChange: (value: string) => void; placeholder: string; masked?: boolean }) {
  return <View style={{ height: 32, paddingHorizontal: 10, borderRadius: r.control, borderWidth: 1, borderColor: c.field(), backgroundColor: c.bg() }}>
    <Input value={props.value} placeholder={props.placeholder} masked={props.masked} autoCapitalize="none" autoCorrect={false}
      onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      style={{ flex: 1, fontSize: 12, paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}
function Editor(props: { value: string; onChange: (value: string) => void; placeholder: string; label: string; readonly?: boolean }) {
  return <View style={{ flex: 1, minHeight: 220, borderWidth: 1, borderColor: c.field(), borderRadius: r.control, backgroundColor: c.bg(), padding: 12 }}>
    <Input accessibilityLabel={props.label} testID={props.label} value={props.value} placeholder={props.placeholder} multiline readonly={props.readonly === true}
      onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      style={{ flex: 1, fontSize: 12.5, lineHeight: 20, fontVariant: ["tabular-nums"], paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}
function encode(source: string, codec: Codec): string {
  if (codec === "url") return encodeURIComponent(source);
  const bytes = Buffer.from(source, "utf8");
  if (codec === "hex") return bytes.toString("hex");
  const result = bytes.toString("base64");
  return codec === "base64url" ? result.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : result;
}
function decode(source: string, codec: Codec): string {
  if (codec === "url") return decodeURIComponent(source);
  const compact = source.replace(/\s+/g, "");
  if (codec === "hex") {
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(compact)) throw new Error("Hex 必须是偶数长度的十六进制字符。");
    return decoder.decode(Buffer.from(compact, "hex"));
  }
  const url = codec === "base64url";
  if (!(url ? /^[A-Za-z0-9_-]+={0,2}$/ : /^[A-Za-z0-9+/]+={0,2}$/).test(compact)) throw new Error("输入包含此编码不允许的字符或补位。");
  const normalized = (url ? compact.replace(/-/g, "+").replace(/_/g, "/") : compact).replace(/=+$/, "");
  if (normalized.length % 4 === 1) throw new Error("Base64 长度无效。");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const text = decoder.decode(Buffer.from(padded, "base64"));
  if (encode(text, codec) !== (url ? compact.replace(/=+$/, "") : padded)) throw new Error("编码包含非规范内容。");
  return text;
}
function App() {
  const mode = signal<"codec" | "digest">("codec");
  const codec = signal<Codec>("base64");
  const direction = signal<Direction>("encode");
  const input = signal("");
  const output = signal("");
  const algorithm = signal<Digest>("sha256");
  const key = signal("");
  const useHmac = signal(false);
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);
  function transform() {
    try {
      if (mode() === "codec") output.set(direction() === "encode" ? encode(input(), codec()) : decode(input(), codec()));
      else if (useHmac()) {
        if (!key()) throw new Error("HMAC 需要非空密钥。");
        output.set(createHmac(algorithm(), encoder.encode(key())).update(encoder.encode(input())).digest("hex"));
      } else output.set(createHash(algorithm()).update(input(), "utf8").digest("hex"));
      error.set(null); notice.set(null);
    } catch (failure) { output.set(""); error.set(failure instanceof Error ? failure.message : String(failure)); }
  }
  async function copy() { if (!output()) return; await Clipboard.writeText(output()); notice.set("已复制结果。"); }
  function swap() { if (!output()) return; input.set(output()); output.set(""); direction.set(direction() === "encode" ? "decode" : "encode"); error.set(null); }
  const title = () => mode() === "codec" ? ({ base64: "Base64", base64url: "Base64URL", hex: "Hex", url: "URL" } as Record<Codec, string>)[codec()] : `${useHmac() ? "HMAC-" : ""}${algorithm().toUpperCase()}`;
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
    <Toolbar title="文本编码与摘要" hint="UTF-8 · 全程本机处理" right={<Row gap={6}>
      <Button label="清空" small onPress={() => { input.set(""); output.set(""); key.set(""); error.set(null); }} />
      <Button label="复制结果" small disabled={output().length === 0} onPress={() => void copy()} />
    </Row>} />
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line() }}>
      <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
        <Segmented options={[{ value: "codec", label: "文本编码" }, { value: "digest", label: "摘要 / HMAC" }]} value={mode()} onChange={(value) => { mode.set(value); output.set(""); error.set(null); }} />
        {() => mode() === "codec" ? <Row gap={8} wrap>
          <Segmented options={[{ value: "base64", label: "Base64" }, { value: "base64url", label: "Base64URL" }, { value: "hex", label: "Hex" }, { value: "url", label: "URL" }]} value={codec()} onChange={codec.set} />
          <Segmented options={[{ value: "encode", label: "编码" }, { value: "decode", label: "解码" }]} value={direction()} onChange={direction.set} />
        </Row> : <Row gap={8} wrap>
          <Segmented options={[{ value: "sha1", label: "SHA-1" }, { value: "sha256", label: "SHA-256" }, { value: "sha512", label: "SHA-512" }]} value={algorithm()} onChange={algorithm.set} />
          <Button label={useHmac() ? "使用 HMAC" : "普通摘要"} small tone={useHmac() ? "primary" : "ghost"} onPress={() => { useHmac.set(!useHmac()); output.set(""); }} />
        </Row>}
      </Row>
      {() => mode() === "digest" && useHmac() ? <View style={{ paddingTop: 8 }}><Field value={key()} onChange={key.set} placeholder="HMAC 密钥（仅在本机使用，不保存）" masked /></View> : null}
    </View>
    <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
      <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row><Text style={t.h2}>输入</Text><Text style={t.meta}>{`${input().length} 字符`}</Text></Row>
          <Editor label="编码输入" value={input()} onChange={(value) => { input.set(value); error.set(null); }} placeholder="粘贴文本；选择编码或摘要类型后执行" />
        </View>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row><Text style={t.h2}>结果</Text><Text style={t.meta}>{title()}</Text></Row>
          {() => output() ? <View selectable style={{ flex: 1, minHeight: 220 }}><Editor label="编码结果" value={output()} onChange={() => {}} placeholder="" readonly /></View> : <Empty title="等待处理" hint="输入内容后点击执行，结果可编辑回填或复制。" />}
        </View>
      </Row>
    </View>
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line() }}>
      <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
        <View style={{ flex: 1, minWidth: 240 }}>{() => error() ? <Notice message={error() ?? ""} tone="danger" /> : <Notice message={notice() ?? (mode() === "digest" ? "MD5/SHA-1 不应用于安全校验；摘要与编码都不是加密。" : "编码不是加密；解码要求结果为有效 UTF-8 文本。")} />}</View>
        <Row gap={6}>
          <Button label="生成 UUID" small onPress={() => { mode.set("digest"); output.set(randomUUID()); }} />
          <Button label="结果回填并反向" small disabled={mode() !== "codec" || output().length === 0} onPress={swap} />
          <Button label={mode() === "codec" ? (direction() === "encode" ? "执行编码" : "执行解码") : "计算摘要"} tone="primary" onPress={transform} />
        </Row>
      </Row>
    </View>
  </View>;
}
export default App;
