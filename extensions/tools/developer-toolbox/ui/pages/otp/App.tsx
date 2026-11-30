// 独立 OTP 工作台：密钥只参与本机即时计算，不写入存储，也不发送到网络。
import { batch, cleanup, Clipboard, effect, Scroll, signal, untracked } from "nsh";
import { Input } from "nsh/base";
import { errorMessage } from "@navop/extension-kit/format";
import { Badge, Button, IconButton, Meter, Notice, Row, Section, Segmented, Text, Toolbar, View } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import {
  formatOtp,
  generateHotp,
  generateTotp,
  parseOtpauthUri,
  remainingSeconds,
  totpCounter,
} from "./core";
import type { OtpAlgorithm, OtpDigits, OtpType } from "./core";

type TimeSource = "now" | "explicit";
type Result = {
  code: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
  unixSeconds: number | null;
};

const MODES = [
  { value: "totp" as OtpType, label: "TOTP" },
  { value: "hotp" as OtpType, label: "HOTP" },
];
const ALGORITHMS: { value: OtpAlgorithm; label: string }[] = [
  { value: "SHA1", label: "SHA-1" },
  { value: "SHA256", label: "SHA-256" },
  { value: "SHA512", label: "SHA-512" },
];
const DIGITS = [
  { value: "6", label: "6 位" },
  { value: "8", label: "8 位" },
];
const TIME_SOURCES = [
  { value: "now" as TimeSource, label: "当前时间" },
  { value: "explicit" as TimeSource, label: "指定时间" },
];

const unixNow = () => Math.floor(Date.now() / 1000);
const algorithmLabel = (algorithm: OtpAlgorithm) =>
  ALGORITHMS.find((item) => item.value === algorithm)?.label ?? algorithm;

function Field(props: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  masked?: boolean;
  mono?: boolean;
  flex?: number;
  minWidth?: number;
}) {
  return (
    <View
      style={{
        flex: props.flex,
        minWidth: props.minWidth ?? 140,
        height: 32,
        paddingHorizontal: 10,
        borderRadius: r.control,
        borderWidth: 1,
        borderColor: c.field(),
        backgroundColor: c.bg(),
      }}
    >
      <Input
        value={props.value}
        placeholder={props.placeholder}
        accessibilityLabel={props.label}
        masked={props.masked ?? false}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        onChange={(event: string | { value: string }) =>
          props.onChange(typeof event === "string" ? event : event.value)
        }
        style={{
          flex: 1,
          fontSize: 12.5,
          paddingHorizontal: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
          color: c.text(),
          placeholderColor: c.muted(),
          fontVariant: props.mono === true ? ["tabular-nums"] : undefined,
        }}
      />
    </View>
  );
}

export default function OtpWorkbench() {
  const secret = signal("");
  const showSecret = signal(false);
  const mode = signal<OtpType>("totp");
  const algorithm = signal<OtpAlgorithm>("SHA1");
  const digits = signal<OtpDigits>(6);
  const period = signal("30");
  const counter = signal("0");
  const timeSource = signal<TimeSource>("now");
  const explicitTime = signal("");
  const now = signal(unixNow());
  const result = signal<Result | null>(null);
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const importOpen = signal(false);
  const otpauthUri = signal("");
  const accountLabel = signal("");

  // 空输入保持安静；输入完整参数后即时生成，并在 TOTP 新周期自动换码。
  effect(() => {
    if (mode() !== "totp" || timeSource() !== "now") return;
    const timer = setInterval(() => {
      const current = unixNow();
      now.set(current);
      const existing = untracked(result);
      if (existing !== null && totpCounter(current, existing.period) !== existing.counter) {
        generateAt(current);
      }
    }, 1000);
    cleanup(() => clearInterval(timer));
  });

  effect(() => {
    const secretValue = secret();
    const modeValue = mode();
    const algorithmValue = algorithm();
    const digitsValue = digits();
    const periodValue = period();
    const counterValue = counter();
    const sourceValue = timeSource();
    const explicitValue = explicitTime();
    const timestamp = modeValue === "totp" && sourceValue === "explicit" ? Number(explicitValue) : now();
    untracked(() => {
      if (secretValue.trim().length === 0) {
        result.set(null); error.set(null); return;
      }
      try {
        if (modeValue === "hotp") {
          const value = Number(counterValue);
          result.set({ code: generateHotp(secretValue, value, { algorithm: algorithmValue, digits: digitsValue }), type: "hotp", algorithm: algorithmValue, digits: digitsValue, period: 30, counter: value, unixSeconds: null });
        } else {
          const value = Number(periodValue);
          result.set({ code: generateTotp(secretValue, timestamp, { algorithm: algorithmValue, digits: digitsValue, period: value }), type: "totp", algorithm: algorithmValue, digits: digitsValue, period: value, counter: totpCounter(timestamp, value), unixSeconds: timestamp });
        }
        error.set(null);
      } catch (failure) {
        result.set(null); error.set(errorMessage(failure));
      }
    });
  });

  // 所有输入只驱动内存信号；一个批次更新可避免导入 URI 时短暂混用新旧参数。
  function generateAt(timestamp: number): void {
    try {
      const options = { algorithm: algorithm(), digits: digits() };
      if (mode() === "hotp") {
        const value = Number(counter());
        const code = generateHotp(secret(), value, options);
        result.set({ code, type: "hotp", ...options, period: 30, counter: value, unixSeconds: null });
      } else {
        const value = Number(period());
        const code = generateTotp(secret(), timestamp, { ...options, period: value });
        result.set({
          code,
          type: "totp",
          ...options,
          period: value,
          counter: totpCounter(timestamp, value),
          unixSeconds: timestamp,
        });
      }
      error.set(null);
    } catch (failure) {
      result.set(null);
      error.set(errorMessage(failure));
    }
  }

  function importUri(): void {
    try {
      const parsed = parseOtpauthUri(otpauthUri().trim());
      batch(() => {
        mode.set(parsed.type);
        secret.set(parsed.secret);
        algorithm.set(parsed.algorithm);
        digits.set(parsed.digits);
        period.set(String(parsed.period ?? 30));
        counter.set(String(parsed.counter ?? 0));
        timeSource.set("now");
        accountLabel.set(parsed.label);
        now.set(unixNow());
        importOpen.set(false);
        otpauthUri.set("");
        error.set(null);
        notice.set(`已导入${parsed.issuer ? ` ${parsed.issuer}` : ""}的 ${parsed.type.toUpperCase()} 参数。`);
      });
    } catch (failure) {
      error.set(`otpauth 导入失败：${errorMessage(failure)}`);
    }
  }

  function incrementCounter(): void {
    const current = Number(counter());
    if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
      result.set(null);
      error.set("counter 必须是 0 到 Number.MAX_SAFE_INTEGER 之间的整数，且已到最后可用值。");
      return;
    }
    counter.set(String(current + 1));
  }

  async function copy(): Promise<void> {
    const current = result();
    if (current === null) return;
    try {
      await Clipboard.writeText(current.code);
      notice.set("已复制验证码。");
    } catch (failure) {
      notice.set(`复制失败：${errorMessage(failure)}`);
    }
  }

  function clear(): void {
    batch(() => {
      secret.set("");
      showSecret.set(false);
      mode.set("totp");
      algorithm.set("SHA1");
      digits.set(6);
      period.set("30");
      counter.set("0");
      timeSource.set("now");
      explicitTime.set("");
      accountLabel.set("");
      importOpen.set(false);
      otpauthUri.set("");
      result.set(null);
      error.set(null);
      notice.set(null);
    });
  }

  function settingsPane() {
    return (
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ display: "flex", flexDirection: "column", gap: 20, padding: 16 }}>
          <Section title="01  凭据" hint="Base32 · 不保存">
            <Row gap={6} align="center">
              <Input
                value={secret()}
                placeholder="Base32 密钥，例如 GEZDGNBV…"
                testID="Base32 密钥"
                accessibilityLabel="Base32 密钥"
                masked={!showSecret()}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                onChange={(event: string | { value: string }) => {
                  secret.set(typeof event === "string" ? event : event.value);
                  notice.set(null);
                }}
                style={{
                  flex: 1,
                  fontSize: 12.5,
                  paddingHorizontal: 0,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  color: c.text(),
                  placeholderColor: c.muted(),
                  fontVariant: ["tabular-nums"],
                }}
              />
              <IconButton
                glyph={showSecret() ? "◉" : "○"}
                label={showSecret() ? "隐藏密钥" : "显示密钥"}
                onPress={() => showSecret.set(!showSecret())}
                size={30}
              />
            </Row>
            <Row gap={8} align="center" style={{ justifyContent: "space-between" }}>
              <Text style={{ ...t.meta, flex: 1, minWidth: 0, numberOfLines: 2 }}>
                支持小写、空格、连字符与可省略的 padding。
              </Text>
              <Button
                label={importOpen() ? "取消导入" : "导入 otpauth"}
                small
                onPress={() => { importOpen.set(!importOpen()); error.set(null); }}
              />
            </Row>
            {importOpen() ? (
              <View
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  paddingTop: 10,
                  borderTopWidth: 1,
                  borderTopColor: c.line(),
                }}
              >
                <Text style={t.label}>OTPAUTH URI</Text>
                <Field
                  value={otpauthUri()}
                  onChange={otpauthUri.set}
                  label="otpauth URI"
                  placeholder="otpauth://totp/issuer:account?secret=…"
                  flex={1}
                  minWidth={0}
                />
                <Row gap={8} align="center" style={{ justifyContent: "space-between" }}>
                  <Text style={{ ...t.meta, flex: 1, minWidth: 0, numberOfLines: 2 }}>
                    导入类型、算法、位数及周期或 counter；URI 也不会保存。
                  </Text>
                  <Button label="导入并生成" small tone="primary" onPress={importUri} />
                </Row>
              </View>
            ) : null}
            {accountLabel().length === 0 ? null : (
              <Row gap={6} align="center">
                <Badge text="当前账号" tone="info" />
                <View selectable style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ ...t.body, numberOfLines: 1 }}>{accountLabel()}</Text>
                </View>
              </Row>
            )}
          </Section>

          <View style={{ height: 1, backgroundColor: c.line() }} />

          <Section title="02  生成参数" hint="修改后立即重新计算">
            <View style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <Text style={t.label}>标准</Text>
              <Segmented options={MODES} value={mode()} onChange={mode.set} />
              <Text style={t.meta}>
                {mode() === "totp" ? "RFC 6238 · 按时间周期生成" : "RFC 4226 · 按计数器生成"}
              </Text>
            </View>
            <Row wrap gap={12} align="flex-start">
              <View style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <Text style={t.label}>HMAC 算法</Text>
                <Segmented options={ALGORITHMS} value={algorithm()} onChange={algorithm.set} />
              </View>
              <View style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                <Text style={t.label}>验证码长度</Text>
                <Segmented
                  options={DIGITS}
                  value={String(digits())}
                  onChange={(value) => digits.set(Number(value) as OtpDigits)}
                />
              </View>
            </Row>
          </Section>

          <View style={{ height: 1, backgroundColor: c.line() }} />

          <Section
            title={mode() === "totp" ? "03  时间基准" : "03  计数器"}
            hint={mode() === "totp" ? "Unix 秒" : "与服务端保持同步"}
          >
            {mode() === "totp" ? (
              <View style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <Segmented options={TIME_SOURCES} value={timeSource()} onChange={timeSource.set} />
                <Row wrap gap={8} align="center">
                  <View style={{ flex: 1, minWidth: 110, display: "flex", flexDirection: "column", gap: 5 }}>
                    <Text style={t.label}>周期（秒）</Text>
                    <Field
                      value={period()}
                      onChange={period.set}
                      label="TOTP 周期"
                      placeholder="周期（1–86400 秒）"
                      mono
                      flex={1}
                      minWidth={110}
                    />
                  </View>
                  {timeSource() === "explicit" ? (
                    <View style={{ flex: 1, minWidth: 130, display: "flex", flexDirection: "column", gap: 5 }}>
                      <Text style={t.label}>指定 Unix 时间</Text>
                      <Field
                        value={explicitTime()}
                        onChange={explicitTime.set}
                        label="指定 Unix 时间"
                        placeholder="Unix 秒，例如 59"
                        mono
                        flex={1}
                        minWidth={130}
                      />
                    </View>
                  ) : null}
                </Row>
                <Text style={t.meta}>
                  {timeSource() === "now"
                    ? "使用本机时间，每秒更新倒计时，跨周期自动刷新。"
                    : "固定非负整数 Unix 秒，便于复现 RFC 测试向量。"}
                </Text>
              </View>
            ) : (
              <View style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <Row gap={8} align="center">
                  <Field
                    value={counter()}
                    onChange={counter.set}
                    label="HOTP counter"
                    placeholder="计数器 counter"
                    mono
                    flex={1}
                    minWidth={0}
                  />
                  <Button label="counter +1" small onPress={incrementCounter} />
                </Row>
                <Text style={t.meta}>递增后立即生成新验证码，不会自动改写服务端计数器。</Text>
              </View>
            )}
          </Section>
        </View>
      </Scroll>
    );
  }

  function codePane() {
    const current = result();
    if (current === null) {
      return (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 }}>
          <Badge text="等待有效参数" />
          <Text style={{ ...t.h1, fontSize: 16 }}>输入密钥，即刻生成</Text>
          <Text style={{ ...t.meta, textAlign: "center", maxWidth: 300, numberOfLines: 3 }}>
            可手动填写 Base32 密钥，或导入 otpauth URI。所有计算仅在这台设备上进行。
          </Text>
        </View>
      );
    }
    const timestamp = current.type === "totp" && timeSource() === "now" ? now() : current.unixSeconds;
    const remaining = timestamp === null ? null : remainingSeconds(timestamp, current.period);
    return (
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            flex: 1,
            minHeight: 360,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 28,
            paddingVertical: 32,
            gap: 20,
          }}
        >
          <Row gap={8} align="center">
            <Badge text={current.type.toUpperCase()} tone="ok" dot />
            <Badge text={algorithmLabel(current.algorithm)} tone="info" />
            <Badge text={`${current.digits} 位`} />
            {current.type === "totp"
              ? <Badge text={`${current.period} 秒`} />
              : <Badge text={`counter = ${current.counter}`} />}
          </Row>

          <View selectable testID="OTP 验证码" style={{ paddingVertical: 10 }}>
            <Text
              style={{
                ...t.mono,
                fontSize: current.digits === 8 ? 42 : 48,
                lineHeight: current.digits === 8 ? 54 : 60,
                fontWeight: "600",
                letterSpacing: 3,
                textAlign: "center",
              }}
            >
              {formatOtp(current.code)}
            </Text>
          </View>
          <View selectable><Text style={t.monoDim}>{current.code}</Text></View>

          <Button label="复制验证码" tone="primary" onPress={() => void copy()} />

          {remaining === null ? (
            <View style={{ width: "100%", maxWidth: 360, gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line() }}>
              <Row style={{ justifyContent: "space-between" }}>
                <Text style={t.label}>HOTP COUNTER</Text>
                <Text style={{ ...t.mono, fontSize: 15 }}>{String(current.counter)}</Text>
              </Row>
              <Text style={{ ...t.meta, textAlign: "center" }}>此验证码不随时间变化；递增 counter 可生成下一组。</Text>
            </View>
          ) : (
            <View style={{ width: "100%", maxWidth: 360, display: "flex", flexDirection: "column", gap: 9 }}>
              <Meter
                ratio={() => remaining / current.period}
                label={timeSource() === "now" ? "当前周期" : "指定时间点"}
                caption={`剩余 ${remaining} 秒`}
                tone={() => remaining <= 5 ? "warn" : "info"}
              />
              <Row style={{ justifyContent: "space-between" }}>
                <Text style={t.meta}>{`Unix 时间：${timestamp ?? 0} 秒`}</Text>
                <Text style={t.meta}>{`counter ${current.counter}`}</Text>
              </Row>
              <Text style={{ ...t.meta, textAlign: "center" }}>
                {timeSource() === "now" ? "周期结束将自动刷新；复制内容不含分组空格。" : "指定时间结果保持固定，不会自动换码。"}
              </Text>
            </View>
          )}
        </View>
      </Scroll>
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", backgroundColor: c.bg() }}>
      <Toolbar
        title="OTP 一次性验证码"
        hint="RFC 4226 / RFC 6238"
        right={<Row gap={6} align="center"><Badge text="本地计算 · 不保存密钥" tone="ok" /><Button label="清空" small onPress={clear} /></Row>}
      />

      <View style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "row" }}>
        <View
          style={{
            width: 430,
            flexShrink: 0,
            minHeight: 0,
            borderRightWidth: 1,
            borderRightColor: c.line(),
            backgroundColor: c.panel(),
          }}
        >
          {() => settingsPane()}
        </View>
        <View style={{ flex: 1, minWidth: 360, minHeight: 0, display: "flex", flexDirection: "column", backgroundColor: c.bg() }}>
          {() => codePane()}
        </View>
      </View>

      {() => error() === null && notice() === null ? null : (
        <View
          style={{
            flexShrink: 0,
            paddingHorizontal: 16,
            paddingVertical: 9,
            borderTopWidth: 1,
            borderTopColor: c.line(),
            backgroundColor: c.panel(),
          }}
        >
          {() => error() !== null ? <Notice message={error() ?? ""} tone="danger" /> : <Notice message={notice() ?? ""} tone="ok" />}
        </View>
      )}
      <View style={{ paddingHorizontal: 16, paddingVertical: 7, borderTopWidth: 1, borderTopColor: c.line() }}>
        <Text style={{ ...t.meta, fontSize: 10.5, textAlign: "center", numberOfLines: 1 }}>
          安全提示：密钥仅在本机使用，请勿上传或分享。
        </Text>
      </View>
    </View>
  );
}
