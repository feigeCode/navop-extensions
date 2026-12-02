import { createHmac } from "crypto";
import { Buffer } from "buffer";

export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512";
export type OtpDigits = 6 | 8;
export type OtpType = "hotp" | "totp";

export type OtpOptions = {
  algorithm?: OtpAlgorithm;
  digits?: OtpDigits;
};

export type TotpOptions = OtpOptions & {
  /** 秒。 */
  period?: number;
};

export type OtpauthConfig = {
  type: OtpType;
  label: string;
  issuer: string | null;
  secret: string;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period?: number;
  counter?: number;
};

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const HMAC_ALGORITHMS: Record<OtpAlgorithm, string> = {
  SHA1: "sha1",
  SHA256: "sha256",
  SHA512: "sha512",
};

function fail(message: string): never {
  throw new Error(message);
}

/** 规范化并解码 Base32。分隔符不计入密钥；padding 若给出就必须完整且只在末尾。 */
export function normalizeBase32(source: string): string {
  if (typeof source !== "string") fail("Base32 密钥必须是文本。");
  const compact = source.replace(/[\s-]/g, "").toUpperCase();
  if (compact.length === 0) fail("Base32 密钥不能为空。");

  const firstPadding = compact.indexOf("=");
  const data = firstPadding === -1 ? compact : compact.slice(0, firstPadding);
  const padding = firstPadding === -1 ? "" : compact.slice(firstPadding);
  if (!/^[A-Z2-7]+$/.test(data)) fail("Base32 密钥含非法字符：只允许 A–Z、2–7、空格与连字符。");
  if (!/^={0,6}$/.test(padding)) fail("Base32 padding 不合法。");
  if (firstPadding !== -1 && compact.length % 8 !== 0) fail("Base32 padding 不合法：完整长度必须是 8 的倍数。");

  const remainder = data.length % 8;
  const validRemainder = remainder === 0 || remainder === 2 || remainder === 4 || remainder === 5 || remainder === 7;
  if (!validRemainder) fail("Base32 密钥长度不合法。");
  const expectedPadding = [0, 6, 4, 3, 1][[0, 2, 4, 5, 7].indexOf(remainder)];
  if (firstPadding !== -1 && padding.length !== expectedPadding) fail("Base32 padding 数量不正确。");
  return data;
}

export function decodeBase32(source: string): Buffer {
  const data = normalizeBase32(source);
  const output: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of data) {
    accumulator = accumulator * 32 + BASE32_ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push(Math.floor(accumulator / 2 ** bits) % 256);
      accumulator %= 2 ** bits;
    }
  }
  // 非零的末尾填充位意味着同一字节串有多个表面不同、含义相同的密钥。
  if (accumulator !== 0) fail("Base32 密钥末尾包含非零填充位。");
  return Buffer.from(output);
}

function validateOptions(options: OtpOptions): { algorithm: OtpAlgorithm; digits: OtpDigits } {
  const algorithm = options.algorithm ?? "SHA1";
  const digits = options.digits ?? 6;
  if (!Object.hasOwn(HMAC_ALGORITHMS, algorithm)) fail(`不支持的算法：${String(algorithm)}。`);
  if (digits !== 6 && digits !== 8) fail("OTP 位数只能是 6 或 8。");
  return { algorithm, digits };
}

function validateCounter(counter: number): void {
  if (!Number.isSafeInteger(counter) || counter < 0) {
    fail("counter 必须是 0 到 Number.MAX_SAFE_INTEGER 之间的整数。");
  }
}

function validatePeriod(period: number): void {
  if (!Number.isSafeInteger(period) || period < 1 || period > 86400) {
    fail("period 必须是 1–86400 秒之间的整数。");
  }
}

function validateUnixTime(unixSeconds: number): void {
  if (!Number.isSafeInteger(unixSeconds) || unixSeconds < 0) {
    fail("Unix 时间必须是非负整数秒。");
  }
}

/** RFC 4226 动态截取；counter 按 8 字节大端无符号整数编码。 */
export function generateHotp(secret: string, counter: number, options: OtpOptions = {}): string {
  const { algorithm, digits } = validateOptions(options);
  validateCounter(counter);
  const key = decodeBase32(secret);
  const high = Math.floor(counter / 0x1_0000_0000);
  const low = counter >>> 0;
  const message = Buffer.from([
    Math.floor(high / 0x1_0000_00) % 256,
    Math.floor(high / 0x1_0000) % 256,
    Math.floor(high / 0x100) % 256,
    high % 256,
    Math.floor(low / 0x1_0000_00) % 256,
    Math.floor(low / 0x1_0000) % 256,
    Math.floor(low / 0x100) % 256,
    low % 256,
  ]);
  const digest = createHmac(HMAC_ALGORITHMS[algorithm], key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) * 0x1_0000_00) +
    (digest[offset + 1] * 0x1_0000) +
    (digest[offset + 2] * 0x100) +
    digest[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totpCounter(unixSeconds: number, period = 30): number {
  validateUnixTime(unixSeconds);
  validatePeriod(period);
  return Math.floor(unixSeconds / period);
}

export function generateTotp(secret: string, unixSeconds: number, options: TotpOptions = {}): string {
  const period = options.period ?? 30;
  return generateHotp(secret, totpCounter(unixSeconds, period), options);
}

export function remainingSeconds(unixSeconds: number, period = 30): number {
  validateUnixTime(unixSeconds);
  validatePeriod(period);
  return period - (unixSeconds % period);
}

export function formatOtp(code: string): string {
  const midpoint = Math.ceil(code.length / 2);
  return `${code.slice(0, midpoint)} ${code.slice(midpoint)}`;
}

function parseDigits(value: string | null): OtpDigits {
  const digits = value === null ? 6 : Number(value);
  if (digits !== 6 && digits !== 8) fail("otpauth digits 只能是 6 或 8。");
  return digits;
}

function parsePeriod(value: string | null): number {
  const period = value === null ? 30 : Number(value);
  validatePeriod(period);
  return period;
}

/** 解析常见 otpauth URI，并立即校验密钥，避免把错误留到生成时。 */
export function parseOtpauthUri(source: string): OtpauthConfig {
  const url = new URL(source);
  if (url.protocol !== "otpauth:") fail("URI 必须使用 otpauth://。");
  const type = url.hostname.toLowerCase();
  if (type !== "hotp" && type !== "totp") fail("otpauth 类型只能是 hotp 或 totp。");
  const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const rawSecret = url.searchParams.get("secret");
  if (rawSecret === null) fail("otpauth URI 缺少 secret。");
  const secret = normalizeBase32(rawSecret);
  // 统一返回无 padding 的大写形式，界面与 URI 输入可使用不同分隔格式。
  const algorithm = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase();
  validateOptions({ algorithm: algorithm as OtpAlgorithm });
  const digits = parseDigits(url.searchParams.get("digits"));
  const issuer = url.searchParams.get("issuer");
  const base = { type, label, issuer, secret, algorithm: algorithm as OtpAlgorithm, digits };
  if (type === "totp") return { ...base, type, period: parsePeriod(url.searchParams.get("period")) };
  const rawCounter = url.searchParams.get("counter");
  if (rawCounter === null) fail("otpauth HOTP URI 缺少 counter。");
  const counter = Number(rawCounter);
  validateCounter(counter);
  return { ...base, type, counter };
}
