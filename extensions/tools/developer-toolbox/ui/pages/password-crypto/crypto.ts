import { Buffer } from "buffer";
import { createHmac, randomBytes } from "crypto";
import type { webcrypto as WebCrypto } from "@nsh/llrt-types/crypto";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const PREFIX = "NAVOP1.";
const ITERATIONS = 310_000;
const subtle = crypto.subtle as WebCrypto.SubtleCrypto;
export type DigestAlgorithm = "md5" | "sha1" | "sha256" | "sha512";
export type HmacAlgorithm = "sha256" | "sha512";

function normalizeBase64(source: string, url = false): string | null {
  let compact = source.replace(/\s+/g, "");
  if (compact.length === 0) return "";
  if (url) {
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(compact)) return null;
    compact = compact.replace(/-/g, "+").replace(/_/g, "/");
  } else if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return null;
  }
  // 补位只用于输入展示；Buffer 的解码器接受省略的补位。
  const unpadded = compact.replace(/=+$/, "");
  if (unpadded.length % 4 === 1) return null;
  return `${unpadded}${"=".repeat((4 - (unpadded.length % 4)) % 4)}`;
}

export function encodeBase64(source: string, url = false): string {
  const encoded = Buffer.from(source, "utf8").toString("base64");
  return url ? encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : encoded;
}

export function decodeBase64(source: string, url = false): string | null {
  const compact = normalizeBase64(source, url);
  if (compact === null) return null;
  try {
    const bytes = Buffer.from(compact, "base64");
    const text = decoder.decode(bytes);
    if (encodeBase64(text, url) !== (url ? compact.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_") : compact)) {
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

export function hexEncode(source: string): string {
  return Buffer.from(source, "utf8").toString("hex");
}

export function hexDecode(source: string): string | null {
  const compact = source.replace(/\s+/g, "");
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(compact)) return null;
  try {
    const text = decoder.decode(Buffer.from(compact, "hex"));
    return hexEncode(text) === compact.toLowerCase() ? text : null;
  } catch {
    return null;
  }
}

export function urlEncode(source: string): string {
  return encodeURIComponent(source);
}

export function urlDecode(source: string): string | null {
  try {
    return decodeURIComponent(source);
  } catch {
    return null;
  }
}

export function hmacText(source: string, key: string, algorithm: HmacAlgorithm): string {
  if (key.length === 0) throw new Error("HMAC 需要非空密钥。");
  return createHmac(algorithm, encoder.encode(key)).update(encoder.encode(source)).digest("hex");
}

type Envelope = {
  v: 1;
  alg: "AES-GCM";
  keyLength: 256;
  kdf: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
};

function validBase64(value: unknown, bytes: number, minimumBytes?: number): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  try {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length !== bytes && (minimumBytes === undefined || decoded.length < minimumBytes)) return false;
    return decoded.toString("base64") === value;
  } catch {
    return false;
  }
}

function parseEnvelope(source: string): Envelope {
  const compact = source.replace(/\s+/g, "");
  if (!compact.startsWith(PREFIX)) throw new Error(`密文格式无效：需要 ${PREFIX} 前缀。`);
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(compact.slice(PREFIX.length), "base64").toString("utf8"));
  } catch {
    throw new Error("密文格式无效：无法读取加密参数。");
  }
  if (typeof value !== "object" || value === null) throw new Error("密文格式无效：加密参数不是对象。");
  const candidate = value as Partial<Envelope>;
  if (candidate.v !== 1) throw new Error("不支持的密文版本，仅支持 NAVOP1。");
  if (
    candidate.alg !== "AES-GCM" ||
    candidate.keyLength !== 256 ||
    candidate.kdf !== "PBKDF2" ||
    candidate.hash !== "SHA-256" ||
    candidate.iterations !== ITERATIONS ||
    !validBase64(candidate.salt, 16) ||
    !validBase64(candidate.iv, 12) ||
    !validBase64(candidate.data, 16, 16)
  ) {
    throw new Error("密文格式无效：算法、参数或 Base64 数据不完整。");
  }
  return candidate as Envelope;
}

async function deriveKey(password: string, salt: Uint8Array, usage: "encrypt" | "decrypt"): Promise<WebCrypto.CryptoKey> {
  if (password.length === 0) throw new Error("请输入非空口令。");
  const material = await subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

/** 自描述信封让密文可以跨设备解密；随机盐和 IV 保证同口令同明文不重复。 */
export async function encryptText(plaintext: string, password: string): Promise<string> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(password, salt, "encrypt");
  const encrypted = await subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
  const envelope: Envelope = {
    v: 1,
    alg: "AES-GCM",
    keyLength: 256,
    kdf: "PBKDF2",
    hash: "SHA-256",
    iterations: ITERATIONS,
    salt: Buffer.from(salt).toString("base64"),
    iv: Buffer.from(iv).toString("base64"),
    data: Buffer.from(new Uint8Array(encrypted)).toString("base64"),
  };
  return `${PREFIX}${Buffer.from(JSON.stringify(envelope), "utf8").toString("base64")}`;
}

export async function decryptText(ciphertext: string, password: string): Promise<string> {
  const envelope = parseEnvelope(ciphertext);
  // 先验证口令，避免无效口令也触发昂贵的 PBKDF2 以外的误导性错误。
  if (password.length === 0) throw new Error("请输入非空口令。");
  const key = await deriveKey(password, Buffer.from(envelope.salt, "base64"), "decrypt");
  try {
    const decrypted = await subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(envelope.iv, "base64") },
      key,
      Buffer.from(envelope.data, "base64"),
    );
    return decoder.decode(decrypted);
  } catch {
    throw new Error("解密失败：口令错误，或密文已被篡改。");
  }
}
