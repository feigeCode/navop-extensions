import { Clipboard, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Badge, Button, Empty, Notice, Row, Toolbar } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { parseJwt, type JwtDecoded } from "./jwt";

const SAMPLE_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuW8oOS4iSIsImFkbWluIjp0cnVlLCJpYXQiOjE3MzU2ODk2MDAsImV4cCI6MTczNTY5MzIwMH0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

function Editor(props: { label: string; value: string; onChange: (value: string) => void; placeholder: string; height?: number; readonly?: boolean }) {
  return <View style={{ ...(props.height === undefined ? { flex: 1, minHeight: 220 } : { height: props.height }), borderWidth: 1, borderColor: c.field(), borderRadius: r.control, backgroundColor: c.bg(), padding: 12 }}>
    <Input accessibilityLabel={props.label} testID={props.label} value={props.value} placeholder={props.placeholder} multiline readonly={props.readonly === true}
      onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      style={{ flex: 1, fontSize: 12.5, lineHeight: 20, fontVariant: ["tabular-nums"], paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}

function ResultView(props: { result: JwtDecoded; onCopy: (label: string, value: string) => void }) {
  const result = props.result;
  return <View style={{ gap: 12 }}>
    <Row wrap gap={6}>
      <Badge text={result.state.text} tone={result.state.tone} dot />
      {result.alg ? <Text style={t.meta}>{`alg: ${result.alg}`}</Text> : null}
      {result.typ ? <Text style={t.meta}>{`typ: ${result.typ}`}</Text> : null}
      <Text style={t.meta}>{`${result.claims.length} 个时间声明`}</Text>
    </Row>
    {result.warnings.map((warning) => <Notice message={warning} tone="warn" />)}
    <View style={{ gap: 6 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Text style={t.h2}>Header</Text>
        <Button label="复制 Header" small onPress={() => props.onCopy("Header", result.headerText)} />
      </Row>
      <View selectable><Editor label="JWT Header" height={110} value={result.headerText} onChange={() => {}} placeholder="" readonly /></View>
    </View>
    <View style={{ gap: 6 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Text style={t.h2}>Payload</Text>
        <Button label="复制 Payload" small onPress={() => props.onCopy("Payload", result.payloadText)} />
      </Row>
      <View selectable><Editor label="JWT Payload" height={230} value={result.payloadText} onChange={() => {}} placeholder="" readonly /></View>
    </View>
    <View style={{ gap: 6 }}>
      <Text style={t.h2}>时间声明</Text>
      {result.claims.length === 0
        ? <Text style={t.meta}>Payload 里没有 exp / nbf / iat。</Text>
        : result.claims.map((claim) => <Row wrap gap={8}>
          <Badge text={claim.name} tone={claim.tone} />
          <Text style={t.label}>{claim.local}</Text>
          <Notice message={`${claim.label}：${claim.status}`} tone={claim.tone} />
        </Row>)}
    </View>
    <View style={{ gap: 6 }}>
      <Text style={t.h2}>签名</Text>
      <View selectable><Text style={t.monoDim}>{result.signatureSegment || "（空）"}</Text></View>
      <Notice message="仅解码显示，未验证签名，也未检查 alg 是否可信。" />
    </View>
  </View>;
}

function App() {
  const input = signal("");
  const result = signal<JwtDecoded | null>(null);
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);

  function runParse() {
    try {
      const decoded = parseJwt(input());
      result.set(decoded);
      error.set(null);
      notice.set("解析完成；不验证签名。");
    } catch (failure) {
      result.set(null);
      notice.set(null);
      error.set(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function copyText(label: string, value: string) {
    if (!value) return;
    await Clipboard.writeText(value);
    error.set(null);
    notice.set(`已复制 ${label}。`);
  }

  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
    <Toolbar title="JWT 解析器" hint="Base64URL · UTF-8 · 本机解析，不验签" right={<Row gap={6}>
      <Button label="清空" small onPress={() => { input.set(""); result.set(null); error.set(null); notice.set(null); }} />
    </Row>} />
    <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
      <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row>
            <Text style={t.h2}>JWT</Text>
            <Text style={t.meta}>{`${input().length} 字符`}</Text>
          </Row>
          <Editor label="JWT 输入" value={input()} onChange={(value) => { input.set(value); error.set(null); notice.set(null); }} placeholder="粘贴 JWT，可带 Bearer 前缀或换行" />
        </View>
        <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
          <Row>
            <Text style={t.h2}>解析结果</Text>
            <Text style={t.meta}>Header / Payload 按 UTF-8 解码</Text>
          </Row>
          {() => result()
            ? <View style={{ flex: 1, minHeight: 0, borderWidth: 1, borderColor: c.line(), borderRadius: r.control, backgroundColor: c.bg(), overflow: "hidden" }}>
              <Scroll style={{ flex: 1, minHeight: 0 }}>
                <View style={{ padding: 12 }}>
                  <ResultView result={result()!} onCopy={(label, value) => void copyText(label, value)} />
                </View>
              </Scroll>
            </View>
            : error()
              ? <Empty title="无法解析" hint={error() ?? ""} />
              : <Empty title="等待解析" hint="粘贴 JWT 后点击「解析 JWT」，支持 Header / Payload 含中文。"/>}
        </View>
      </Row>
    </View>
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line() }}>
      <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
        <View style={{ flex: 1, minWidth: 240 }}><Notice message={error() ?? notice() ?? "JWT 解析只解码 Header / Payload，不验证签名，也未检查 alg 是否可信。"} tone={error() ? "danger" : "neutral"} /></View>
        <Row gap={6}>
          <Button label="填入示例" small onPress={() => { input.set(SAMPLE_TOKEN); runParse(); }} />
          <Button label="解析 JWT" tone="primary" onPress={runParse} />
        </Row>
      </Row>
    </View>
  </View>;
}
export default App;
