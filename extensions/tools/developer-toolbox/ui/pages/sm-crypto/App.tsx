import { Clipboard, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Badge, Button, Empty, Notice, Row, Segmented, Toolbar } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import {
  decryptText, encryptText, generateKeyPair, publicKeyFromPrivateKey, signText, sm3Hex,
  sm4Decrypt, sm4Encrypt, verifyText, type Sm4Mode, type Sm4Padding,
} from "./sm";

type Tab = "sm3" | "sm4" | "sm2";
type Sm4Direction = "encrypt" | "decrypt";

const DEFAULT_SM4_KEY = "0123456789abcdeffedcba9876543210";
const DEFAULT_SM4_IV = "000102030405060708090a0b0c0d0e0f";
const TABS = [
  { value: "sm3", label: "SM3 摘要" },
  { value: "sm4", label: "SM4 加密" },
  { value: "sm2", label: "SM2 签名与加密" },
] as const;

function Field(props: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <View style={{ height: 32, paddingHorizontal: 10, borderRadius: r.control, borderWidth: 1, borderColor: c.field(), backgroundColor: c.bg() }}>
    <Input accessibilityLabel={props.label} testID={props.label} value={props.value} placeholder={props.placeholder}
      autoCapitalize="none" autoCorrect={false}
      onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      style={{ flex: 1, fontSize: 12, paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}

function Editor(props: { label: string; value: string; onChange: (value: string) => void; placeholder: string; height?: number; readonly?: boolean }) {
  return <View style={{ ...(props.height === undefined ? { flex: 1, minHeight: 220 } : { height: props.height }), borderWidth: 1, borderColor: c.field(), borderRadius: r.control, backgroundColor: c.bg(), padding: 12 }}>
    <Input accessibilityLabel={props.label} testID={props.label} value={props.value} placeholder={props.placeholder} multiline readonly={props.readonly === true}
      onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
      style={{ flex: 1, fontSize: 12.5, lineHeight: 20, fontVariant: ["tabular-nums"], paddingHorizontal: 0, borderWidth: 0, backgroundColor: "transparent" }} />
  </View>;
}

function Footer(props: { message: string | null; danger: boolean; children: ReturnType<typeof Row> }) {
  return <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line() }}>
    <Row wrap gap={8} style={{ justifyContent: "space-between" }}>
      <View style={{ flex: 1, minWidth: 240 }}>{<Notice message={props.message ?? ""} tone={props.danger ? "danger" : "neutral"} />}</View>
      {props.children}
    </Row>
  </View>;
}

function App() {
  const tab = signal<Tab>("sm3");
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);

  const sm3Input = signal("");
  const sm3Output = signal("");

  const sm4Direction = signal<Sm4Direction>("encrypt");
  const sm4Mode = signal<Sm4Mode>("cbc");
  const sm4Padding = signal<Sm4Padding>("pkcs7");
  const sm4Key = signal(DEFAULT_SM4_KEY);
  const sm4Iv = signal(DEFAULT_SM4_IV);
  const sm4Input = signal("");
  const sm4Output = signal("");

  const sm2Private = signal("");
  const sm2Public = signal("");
  const sm2Message = signal("");
  const sm2Signature = signal("");
  const sm2Plain = signal("");
  const sm2Cipher = signal("");

  function resetStatus() { error.set(null); notice.set(null); }
  function changeTab(value: Tab) { tab.set(value); resetStatus(); }
  async function copy(value: string) { if (!value) return; await Clipboard.writeText(value); notice.set("已复制结果。"); }

  function runSm3() {
    try { sm3Output.set(sm3Hex(sm3Input())); error.set(null); notice.set(null); }
    catch (failure) { sm3Output.set(""); error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function runSm4() {
    try {
      const options = { mode: sm4Mode(), iv: sm4Iv(), padding: sm4Padding() };
      const output = sm4Direction() === "encrypt" ? sm4Encrypt(sm4Input(), sm4Key(), options) : sm4Decrypt(sm4Input(), sm4Key(), options);
      if (!output) throw new Error(sm4Direction() === "encrypt" ? "明文为空，无法加密。" : "解密结果为空，请检查密文。");
      sm4Output.set(output); error.set(null); notice.set(null);
    } catch (failure) { sm4Output.set(""); error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function swapSm4() {
    if (!sm4Output()) return;
    sm4Input.set(sm4Output()); sm4Output.set(""); sm4Direction.set(sm4Direction() === "encrypt" ? "decrypt" : "encrypt"); resetStatus();
  }

  function makeKeyPair() {
    try { const pair = generateKeyPair(); sm2Private.set(pair.privateKey); sm2Public.set(pair.publicKey); error.set(null); notice.set("已生成新的 SM2 密钥对，仅保存在当前窗口。"); }
    catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function derivePublic() {
    try { sm2Public.set(publicKeyFromPrivateKey(sm2Private())); error.set(null); notice.set("已由私钥导出公钥。"); }
    catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function sign() {
    try { sm2Signature.set(signText(sm2Message(), sm2Private())); error.set(null); notice.set("签名完成，已写入签名字段。"); }
    catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function verify() {
    try {
      const passed = verifyText(sm2Message(), sm2Public(), sm2Signature());
      error.set(passed ? null : "验签失败：签名与当前消息、公钥不匹配。");
      notice.set(passed ? "验签通过。" : null);
    } catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function encryptSm2() {
    try { sm2Cipher.set(encryptText(sm2Plain(), sm2Public())); error.set(null); notice.set("加密完成，密文为 C1‖C3‖C2。"); }
    catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function decryptSm2() {
    try { const plain = decryptText(sm2Cipher(), sm2Private()); sm2Plain.set(plain); error.set(null); notice.set("解密完成，明文已回填。"); }
    catch (failure) { error.set(failure instanceof Error ? failure.message : String(failure)); }
  }

  function clearCurrent() {
    error.set(null); notice.set(null);
    if (tab() === "sm3") { sm3Input.set(""); sm3Output.set(""); }
    else if (tab() === "sm4") { sm4Input.set(""); sm4Output.set(""); }
    else { sm2Message.set(""); sm2Signature.set(""); sm2Plain.set(""); sm2Cipher.set(""); }
  }

  function renderSm3() {
    return <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
        <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
          <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
            <Row><Text style={t.h2}>输入</Text><Text style={t.meta}>{`${sm3Input().length} 字符`}</Text></Row>
            <Editor label="SM3 输入" value={sm3Input()} onChange={(value) => { sm3Input.set(value); error.set(null); }} placeholder="粘贴任意文本，计算 256 位摘要" />
          </View>
          <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
            <Row><Text style={t.h2}>摘要</Text><Text style={t.meta}>SM3 · 64 位十六进制</Text></Row>
            {() => sm3Output() ? <View selectable style={{ flex: 1, minHeight: 220 }}><Editor label="SM3 摘要" value={sm3Output()} onChange={() => {}} placeholder="" readonly /></View> : <Empty title="等待计算" hint="输入内容后点击计算摘要。" />}
          </View>
        </Row>
      </View>
      <Footer message={error() ?? notice() ?? "SM3 输出 256 位摘要，摘要不可逆。"} danger={error() !== null}>
        <Row gap={6}>
          <Button label="复制结果" small disabled={!sm3Output()} onPress={() => void copy(sm3Output())} />
          <Button label="计算摘要" tone="primary" onPress={runSm3} />
        </Row>
      </Footer>
    </View>;
  }

  function renderSm4() {
    const title = sm4Direction() === "encrypt" ? "SM4 明文" : "SM4 密文";
    return <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line(), gap: 8 }}>
        <Row wrap gap={8}>
          <Segmented options={[{ value: "encrypt", label: "加密" }, { value: "decrypt", label: "解密" }]} value={sm4Direction()} onChange={(value) => { sm4Direction.set(value); sm4Input.set(""); sm4Output.set(""); resetStatus(); }} />
          <Segmented options={[{ value: "ecb", label: "ECB" }, { value: "cbc", label: "CBC" }]} value={sm4Mode()} onChange={(value) => { sm4Mode.set(value); sm4Output.set(""); resetStatus(); }} />
          <Segmented options={[{ value: "pkcs7", label: "PKCS#7" }, { value: "none", label: "无填充" }]} value={sm4Padding()} onChange={(value) => { sm4Padding.set(value); sm4Output.set(""); resetStatus(); }} />
        </Row>
        <Row wrap gap={8}>
          <View style={{ flex: 2, flexBasis: 300, minWidth: 260 }}><Field label="SM4 密钥" value={sm4Key()} onChange={(value) => { sm4Key.set(value); error.set(null); }} placeholder="16 字节（32 位 hex）" /></View>
          {() => sm4Mode() === "cbc" ? <View style={{ flex: 2, flexBasis: 300, minWidth: 260 }}><Field label="SM4 IV" value={sm4Iv()} onChange={(value) => { sm4Iv.set(value); error.set(null); }} placeholder="16 字节（32 位 hex）" /></View> : null}
        </Row>
      </View>
      <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
        <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
          <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
            <Row><Text style={t.h2}>{title}</Text><Text style={t.meta}>{`${sm4Input().length} 字符`}</Text></Row>
            <Editor label={title} value={sm4Input()} onChange={(value) => { sm4Input.set(value); error.set(null); }} placeholder={sm4Direction() === "encrypt" ? "输入明文，按 UTF-8 编码" : "粘贴十六进制密文"} />
          </View>
          <View style={{ flex: 1, flexBasis: 300, minWidth: 280, minHeight: 0, gap: 7 }}>
            <Row><Text style={t.h2}>{sm4Direction() === "encrypt" ? "密文" : "明文"}</Text><Text style={t.meta}>{sm4Direction() === "encrypt" ? "hex" : "UTF-8"}</Text></Row>
            {() => sm4Output() ? <View selectable style={{ flex: 1, minHeight: 220 }}><Editor label="SM4 输出" value={sm4Output()} onChange={() => {}} placeholder="" readonly /></View> : <Empty title="等待处理" hint="设置密钥与参数后执行加解密。" />}
          </View>
        </Row>
      </View>
      <Footer message={error() ?? notice() ?? "SM4 是分组密码；无填充时明文字节数必须是 16 的倍数。"} danger={error() !== null}>
        <Row gap={6}>
          <Button label="复制结果" small disabled={!sm4Output()} onPress={() => void copy(sm4Output())} />
          <Button label="交换回填" small disabled={!sm4Output()} onPress={swapSm4} />
          <Button label={sm4Direction() === "encrypt" ? "执行加密" : "执行解密"} tone="primary" onPress={runSm4} />
        </Row>
      </Footer>
    </View>;
  }

  function renderSm2() {
    return <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, padding: 16 }}>
        <Row wrap gap={14} align="stretch" style={{ flex: 1 }}>
          <View style={{ flex: 1, flexBasis: 340, minWidth: 300, gap: 9 }}>
            <Row><Text style={t.h2}>密钥对</Text><Text style={t.meta}>SM2 · 256 位</Text></Row>
            <Field label="SM2 私钥" value={sm2Private()} onChange={(value) => { sm2Private.set(value); error.set(null); }} placeholder="64 位十六进制私钥" />
            <Field label="SM2 公钥" value={sm2Public()} onChange={(value) => { sm2Public.set(value); error.set(null); }} placeholder="128 位（不含 04）或 130 位公钥" />
            <Row gap={6}>
              <Button label="生成密钥对" small onPress={makeKeyPair} />
              <Button label="由私钥导出公钥" small onPress={derivePublic} />
            </Row>
            <Row><Text style={t.h2}>签名 / 验签</Text><Text style={t.meta}>r‖s · ZA 默认</Text></Row>
            <Editor label="SM2 消息" value={sm2Message()} onChange={(value) => { sm2Message.set(value); error.set(null); }} placeholder="输入待签名消息" height={72} />
            <Row gap={6}>
              <View style={{ flex: 1, minWidth: 180 }}><Field label="SM2 签名" value={sm2Signature()} onChange={(value) => { sm2Signature.set(value); error.set(null); }} placeholder="128 位 r‖s 签名" /></View>
              <Button label="签名" small onPress={sign} />
              <Button label="验签" small onPress={verify} />
            </Row>
          </View>
          <View style={{ flex: 1, flexBasis: 340, minWidth: 300, gap: 9 }}>
            <Row><Text style={t.h2}>加密 / 解密</Text><Text style={t.meta}>C1‖C3‖C2</Text></Row>
            <Editor label="SM2 明文" value={sm2Plain()} onChange={(value) => { sm2Plain.set(value); error.set(null); }} placeholder="输入待加密明文" height={88} />
            <Editor label="SM2 密文" value={sm2Cipher()} onChange={(value) => { sm2Cipher.set(value); error.set(null); }} placeholder="粘贴十六进制密文（可带 04 前缀）" height={110} />
            <Row gap={6}>
              <Button label="加密" small onPress={encryptSm2} />
              <Button label="解密" small onPress={decryptSm2} />
              <Button label="复制密文" small disabled={!sm2Cipher()} onPress={() => void copy(sm2Cipher())} />
            </Row>
          </View>
        </Row>
      </View>
      <Footer message={error() ?? notice() ?? "私钥仅在本机内存中使用；签名默认使用 ZA=1234567812345678（SM3 摘要）。"} danger={error() !== null}>
        <Row gap={6}><Button label="生成密钥对" small onPress={makeKeyPair} /></Row>
      </Footer>
    </View>;
  }

  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
    <Toolbar title="国密 SM 工具箱" hint="SM2 签名 · SM3 摘要 · SM4 分组加密 · 本机计算" right={<Row gap={6}>
      <Badge text="GM/T" tone="info" />
      <Button label="清空" small onPress={clearCurrent} />
    </Row>} />
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line() }}>
      <Segmented options={TABS.map((item) => ({ value: item.value, label: item.label }))} value={tab()} onChange={(value) => changeTab(value)} />
    </View>
    {() => tab() === "sm3" ? renderSm3() : tab() === "sm4" ? renderSm4() : renderSm2()}
  </View>;
}

export default App;
