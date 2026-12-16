import { Buffer } from "buffer";

export type JwtTone = "ok" | "warn" | "danger" | "neutral" | "info";
export type JwtTimeName = "exp" | "nbf" | "iat";

export interface JwtClaim {
  name: JwtTimeName;
  label: string;
  raw: number;
  local: string;
  status: string;
  tone: JwtTone;
}

export interface JwtDecoded {
  token: string;
  headerSegment: string;
  payloadSegment: string;
  signatureSegment: string;
  rawHeader: string;
  rawPayload: string;
  headerText: string;
  payloadText: string;
  headerIsJson: boolean;
  payloadIsJson: boolean;
  alg: string | null;
  typ: string | null;
  claims: JwtClaim[];
  state: { text: string; tone: JwtTone };
  warnings: string[];
}

const decoder = new TextDecoder("utf-8", { fatal: true });
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const MAX_DATE_MS = 8.64e15;
const CLAIM_LABELS: Record<JwtTimeName, string> = { exp: "过期时间", nbf: "生效时间", iat: "签发时间" };

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** 按本地时区格式化时间，附带 UTC 偏移，例如 `2026-12-16 13:54:00 UTC+08:00`。 */
export function formatLocalTime(ms: number): string {
  const date = new Date(ms);
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/** 把毫秒差格式化成可读时长。 */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 1) return "不到 1 秒";
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  if (minutes < 60) return restSeconds ? `${minutes} 分 ${restSeconds} 秒` : `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${days} 天 ${restHours} 小时` : `${days} 天`;
}

/** 解码一段 Base64URL（容忍缺失或多余的 `=` 补位），返回字节。 */
export function base64UrlDecode(segment: string): Uint8Array {
  const compact = segment.trim();
  if (!compact) throw new Error("JWT 段为空。");
  if (!BASE64URL.test(compact)) throw new Error("JWT 段包含 Base64URL 不允许的字符。");
  const normalized = compact.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  if (normalized.length % 4 === 1) throw new Error("Base64URL 长度无效。");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return new Uint8Array(Buffer.from(padded, "base64"));
}

function decodeSegmentText(segment: string, label: string): string {
  const bytes = base64UrlDecode(segment);
  try {
    return decoder.decode(bytes);
  } catch {
    throw new Error(`${label} 不是有效的 UTF-8 文本。`);
  }
}

function stripTokenInput(input: string): string {
  let text = input.trim();
  if (!text) throw new Error("请输入 JWT。");
  // `Bearer "<token>"` 与 `"Bearer <token>"` 两种包裹顺序都接受。
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replace(/^Bearer\s+/i, "").trim();
    if (text.length >= 2) {
      const first = text[0];
      const last = text[text.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) text = text.slice(1, -1).trim();
    }
  }
  return text.replace(/\s+/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): { value: unknown; isJson: boolean } {
  try {
    return { value: JSON.parse(text), isJson: true };
  } catch {
    return { value: null, isJson: false };
  }
}

function prettyText(raw: string, parsed: { value: unknown; isJson: boolean }): string {
  if (!parsed.isJson) return raw;
  return JSON.stringify(parsed.value, null, 2);
}

function claimStatus(name: JwtTimeName, ms: number, now: number): { status: string; tone: JwtTone } {
  if (name === "exp") {
    if (now >= ms) return { status: `已过期 ${formatDuration(now - ms)}`, tone: "danger" };
    return { status: `有效期剩余 ${formatDuration(ms - now)}`, tone: "ok" };
  }
  if (name === "nbf") {
    if (now < ms) return { status: `尚未生效，${formatDuration(ms - now)} 后生效`, tone: "warn" };
    return { status: "已生效", tone: "ok" };
  }
  if (now >= ms) return { status: `已签发 ${formatDuration(now - ms)}`, tone: "neutral" };
  return { status: `签发时间晚于当前时间 ${formatDuration(ms - now)}`, tone: "warn" };
}

/**
 * 解析 JWT（JWS 紧凑序列化）：只解码 Header / Payload 并换算标准时间声明，
 * 不验证签名。`now` 可注入，便于测试。
 */
export function parseJwt(input: string, now = Date.now()): JwtDecoded {
  const token = stripTokenInput(input);
  const parts = token.split(".");
  if (parts.length === 5) throw new Error("这是 5 段的 JWE 密文，当前只支持 JWT（JWS）三段式解析。");
  if (parts.length !== 3) throw new Error(`JWT 应为 header.payload.signature 三段，当前为 ${parts.length} 段。`);
  const headerSegment = parts[0] ?? "";
  const payloadSegment = parts[1] ?? "";
  const signatureSegment = parts[2] ?? "";
  if (!headerSegment || !payloadSegment) throw new Error("JWT 的 Header 与 Payload 段不能为空。");

  const rawHeader = decodeSegmentText(headerSegment, "Header");
  const rawPayload = decodeSegmentText(payloadSegment, "Payload");
  const header = parseJson(rawHeader);
  const payload = parseJson(rawPayload);
  const headerRecord = isRecord(header.value) ? header.value : null;
  const payloadRecord = isRecord(payload.value) ? payload.value : null;

  const alg = headerRecord && typeof headerRecord.alg === "string" ? headerRecord.alg : null;
  const typ = headerRecord && typeof headerRecord.typ === "string" ? headerRecord.typ : null;

  const warnings: string[] = [];
  if (!header.isJson) warnings.push("Header 不是合法 JSON。");
  if (!payload.isJson) warnings.push("Payload 不是合法 JSON，已按 UTF-8 文本显示。");
  if (signatureSegment === "") warnings.push("未包含签名段（可能是无签名 JWT）。");
  else if (!BASE64URL.test(signatureSegment)) warnings.push("签名段包含非 Base64URL 字符。");
  if (alg === "none") warnings.push("Header 声明 alg=none，表示未签名。");

  const claims: JwtClaim[] = [];
  let millisecondClaim = false;
  for (const name of ["exp", "nbf", "iat"] as const) {
    const raw = payloadRecord?.[name];
    if (raw === undefined) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
      warnings.push(`${name} 不是有效的时间戳（应为非负数字）。`);
      continue;
    }
    const isMilliseconds = raw > 1e12;
    const ms = isMilliseconds ? raw : raw * 1000;
    if (ms > MAX_DATE_MS || !Number.isFinite(ms)) {
      warnings.push(`${name} 超出可表示的时间范围。`);
      continue;
    }
    if (isMilliseconds) millisecondClaim = true;
    const state = claimStatus(name, ms, now);
    claims.push({ name, label: CLAIM_LABELS[name], raw, local: formatLocalTime(ms), status: state.status, tone: state.tone });
  }
  if (millisecondClaim) warnings.push("检测到毫秒级时间戳，已自动按毫秒换算。");

  const expired = claims.find((claim) => claim.name === "exp" && claim.tone === "danger");
  const notYetValid = claims.find((claim) => claim.name === "nbf" && claim.tone === "warn");
  const hasExp = claims.some((claim) => claim.name === "exp");
  const state: JwtDecoded["state"] = expired
    ? { text: "Token 已过期", tone: "danger" }
    : notYetValid
      ? { text: "Token 尚未生效", tone: "warn" }
      : hasExp
        ? { text: "Token 在有效期内", tone: "ok" }
        : { text: "未包含 exp / nbf，无法判断有效期", tone: "neutral" };

  return {
    token,
    headerSegment,
    payloadSegment,
    signatureSegment,
    rawHeader,
    rawPayload,
    headerText: prettyText(rawHeader, header),
    payloadText: prettyText(rawPayload, payload),
    headerIsJson: header.isJson,
    payloadIsJson: payload.isJson,
    alg,
    typ,
    claims,
    state,
    warnings,
  };
}
