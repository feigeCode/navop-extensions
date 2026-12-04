import { Buffer } from "buffer";
import { randomBytes } from "crypto";
import { sm2 as libSm2, sm3 as libSm3, sm4 as libSm4 } from "sm-crypto-v2";

/** GM/T 0003 默认用户标识。 */
export const DEFAULT_USER_ID = "1234567812345678";
export type Sm4Mode = "ecb" | "cbc" | "ofb" | "cfb" | "ctr";
export type Sm4Padding = "pkcs7" | "none" | "zeros" | "ansix923" | "iso10126";
/** 密钥 / IV 的输入格式：hex 或 UTF-8 文本。 */
export type Sm4TextFormat = "hex" | "text";
/** 密文的输入 / 输出格式。 */
export type Sm4DataFormat = "hex" | "base64";
export interface Sm4Options {
  mode: Sm4Mode;
  padding: Sm4Padding;
  iv?: string;
  keyFormat?: Sm4TextFormat;
  ivFormat?: Sm4TextFormat;
  dataFormat?: Sm4DataFormat;
}

const BLOCK = 16;
const HEX = /^[0-9a-fA-F]*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

function compactHex(value: string): string {
  return value.replace(/\s+/g, "");
}

function requireHex(value: string, label: string): string {
  const hex = compactHex(value).toLowerCase();
  if (hex.length === 0 || !HEX.test(hex) || hex.length % 2 !== 0) throw new Error(`${label}必须是非空的偶数长度十六进制。`);
  return hex;
}

function requireBytes(value: string, bytes: number, label: string): string {
  const hex = requireHex(value, label);
  if (hex.length !== bytes * 2) throw new Error(`${label}必须是 ${bytes} 字节（${bytes * 2} 位十六进制）。`);
  return hex;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

export function normalizePrivateKey(value: string): string {
  return requireBytes(value, 32, "私钥");
}

export function normalizePublicKey(value: string): string {
  const hex = requireHex(value, "公钥");
  const prefixed = hex.length === 128 ? `04${hex}` : hex;
  if (prefixed.length !== 130 || !prefixed.startsWith("04")) throw new Error("公钥应为 128 位（不含 04）或 130 位（以 04 开头）十六进制。");
  let valid = false;
  try { valid = libSm2.verifyPublicKey(prefixed); } catch { valid = false; }
  if (!valid) throw new Error("公钥不是 SM2 曲线上的有效点。");
  return prefixed;
}

export function normalizeSignature(value: string): string {
  return requireBytes(value, 64, "签名（r‖s）");
}

export function generateKeyPair(): { privateKey: string; publicKey: string } {
  const pair = libSm2.generateKeyPairHex();
  return { privateKey: pair.privateKey.toLowerCase(), publicKey: pair.publicKey.toLowerCase() };
}

export function publicKeyFromPrivateKey(privateKey: string): string {
  const key = normalizePrivateKey(privateKey);
  try { return libSm2.getPublicKeyFromPrivateKey(key).toLowerCase(); } catch { throw new Error("无法从该私钥推导公钥，请检查私钥是否有效。"); }
}

/** SM3 摘要，输出小写 hex。 */
export function sm3Hex(text: string): string {
  return libSm3(text).toLowerCase();
}

/** SM3 原语（HMAC 等扩展用途），输出小写 hex。 */
export function sm3HmacHex(text: string, keyHex: string): string {
  const key = requireHex(keyHex, "HMAC 密钥");
  return libSm3(text, { key, mode: "hmac" }).toLowerCase();
}

/** SM2 签名，默认 ZA；输出 r‖s 128 位 hex。 */
export function signText(message: string, privateKey: string, userId = DEFAULT_USER_ID): string {
  const key = normalizePrivateKey(privateKey);
  try { return libSm2.doSignature(message, key, { userId }).toLowerCase(); } catch { throw new Error("签名失败：私钥无效或消息过长。"); }
}

/** SM2 验签；签名格式为 r‖s 128 位 hex（非 DER）。 */
export function verifyText(message: string, publicKey: string, signature: string, userId = DEFAULT_USER_ID): boolean {
  const key = normalizePublicKey(publicKey);
  const sig = normalizeSignature(signature);
  try { return libSm2.doVerifySignature(message, sig, key, { userId }); } catch { return false; }
}

/** SM2 加密，C1‖C3‖C2，C1 不携带 04 前缀。 */
export function encryptText(message: string, publicKey: string): string {
  const key = normalizePublicKey(publicKey);
  try { return libSm2.doEncrypt(message, key).toLowerCase(); } catch { throw new Error("加密失败：公钥无效或消息过长。"); }
}

/** SM2 解密；接受带或不带 04 前缀的 C1‖C3‖C2 密文。 */
export function decryptText(ciphertext: string, privateKey: string): string {
  const key = normalizePrivateKey(privateKey);
  const body = requireHex(ciphertext, "密文");
  const candidates = body.startsWith("04") && body.length > 130 ? [body.slice(2), body] : [body];
  let valid = false;
  for (const candidate of candidates) {
    if (candidate.length < 192 || (candidate.length - 192) % 2 !== 0) continue;
    valid = true;
    try {
      const plain = libSm2.doDecrypt(candidate, key, 1, { output: "array" });
      // 库在私钥不匹配时返回空数组；空消息的密文恰好为 192 位，据此区分失败与空明文。
      if (plain.length > 0 || candidate.length === 192) return decoder.decode(plain);
    } catch {
      // C1 不合法时库会抛错，换另一种前缀格式重试。
    }
  }
  if (!valid) throw new Error("密文格式无效：需要 C1‖C3‖C2 十六进制，C1 可带 04 前缀。");
  throw new Error("解密失败：私钥不匹配或密文已被篡改。");
}

/** 解析 SM4 密钥 / IV：TEXT 按 UTF-8 取 16 字节，HEX 要求 32 位。 */
function parseSecretBytes(value: string, format: Sm4TextFormat, label: string): Uint8Array<ArrayBuffer> {
  if (format === "text") {
    const bytes = new Uint8Array(encoder.encode(value));
    if (bytes.length !== BLOCK) throw new Error(`${label}按 TEXT 输入时必须正好 16 字节（当前 ${bytes.length} 字节）。`);
    return bytes;
  }
  return hexToBytes(requireBytes(value, BLOCK, label));
}

export function normalizeSm4Key(value: string, format: Sm4TextFormat = "hex"): Uint8Array<ArrayBuffer> {
  return parseSecretBytes(value, format, "SM4 密钥");
}

export function normalizeSm4Iv(value: string, format: Sm4TextFormat = "hex"): Uint8Array<ArrayBuffer> {
  return parseSecretBytes(value, format, "SM4 IV");
}

function encodeData(bytes: Uint8Array, format: Sm4DataFormat): string {
  return format === "base64" ? Buffer.from(bytes).toString("base64") : bytesToHex(bytes);
}

function decodeData(value: string, format: Sm4DataFormat, label: string): Uint8Array<ArrayBuffer> {
  if (format === "hex") return hexToBytes(requireHex(value, label));
  const compact = value.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length % 4 !== 0 || !BASE64.test(compact)) throw new Error(`${label}必须是合法的 Base64。`);
  const bytes = new Uint8Array(Buffer.from(compact, "base64"));
  if (bytes.length === 0) throw new Error(`${label}不能为空。`);
  return bytes;
}

/** 按填充方案补足到 16 字节；Zeros 仅在未对齐时补 0，其余方案总补齐一个分组。 */
function padPlain(bytes: Uint8Array, padding: Sm4Padding): Uint8Array {
  if (padding === "none") {
    if (bytes.length % BLOCK !== 0) throw new Error("无填充模式要求 UTF-8 明文字节数是 16 的倍数。");
    return bytes;
  }
  if (padding === "zeros") {
    const rest = bytes.length % BLOCK;
    if (rest === 0) return bytes;
    const out = new Uint8Array(bytes.length + BLOCK - rest);
    out.set(bytes);
    return out;
  }
  const count = BLOCK - (bytes.length % BLOCK);
  const out = new Uint8Array(bytes.length + count);
  out.set(bytes);
  if (padding === "pkcs7") {
    out.fill(count, bytes.length);
  } else if (padding === "iso10126") {
    out.set(new Uint8Array(randomBytes(count - 1)), bytes.length);
    out[out.length - 1] = count;
  } else {
    // ANSI X9.23：前面补 0，最后一个字节是填充长度。
    out[out.length - 1] = count;
  }
  return out;
}

function unpadPlain(bytes: Uint8Array, padding: Sm4Padding): Uint8Array {
  if (padding === "none") return bytes;
  if (padding === "zeros") {
    let end = bytes.length;
    while (end > 0 && bytes[end - 1] === 0) end -= 1;
    return bytes.slice(0, end);
  }
  const count = bytes[bytes.length - 1];
  if (count < 1 || count > BLOCK || count > bytes.length) throw new Error("填充校验失败：密文填充不合法。");
  if (padding === "pkcs7") {
    for (let index = bytes.length - count; index < bytes.length; index += 1) {
      if (bytes[index] !== count) throw new Error("填充校验失败：PKCS#7 填充不匹配。");
    }
  } else if (padding === "ansix923") {
    for (let index = bytes.length - count; index < bytes.length - 1; index += 1) {
      if (bytes[index] !== 0) throw new Error("填充校验失败：ANSI X9.23 填充不匹配。");
    }
  }
  return bytes.slice(0, bytes.length - count);
}

function cryptBlock(
  bytes: Uint8Array,
  key: Uint8Array,
  mode: "ecb" | "cbc",
  iv: Uint8Array | undefined,
  encrypt: boolean,
): Uint8Array<ArrayBuffer> {
  const options = { mode, padding: "none" as const, output: "array" as const, ...(iv === undefined ? {} : { iv }) };
  return encrypt
    ? new Uint8Array(libSm4.encrypt(bytes, key, options))
    : new Uint8Array(libSm4.decrypt(bytes, key, options));
}

/** 单分组 SM4 加密，流模式用它逐块生成密钥流。 */
function encryptBlock(block: Uint8Array, key: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(libSm4.encrypt(block, key, { padding: "none", output: "array" }));
}

/** OFB / CFB / CTR 遵循 NIST SP 800-38A，分组运算由 sm-crypto-v2 提供。 */
function cryptStream(
  bytes: Uint8Array,
  key: Uint8Array,
  mode: "ofb" | "cfb" | "ctr",
  iv: Uint8Array,
  encrypt: boolean,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.length);
  if (mode === "ctr") {
    const counter = new Uint8Array(iv);
    for (let offset = 0; offset < bytes.length; offset += BLOCK) {
      const stream = encryptBlock(counter, key);
      const size = Math.min(BLOCK, bytes.length - offset);
      for (let index = 0; index < size; index += 1) out[offset + index] = bytes[offset + index] ^ stream[index];
      for (let index = BLOCK - 1; index >= 0; index -= 1) {
        counter[index] = (counter[index] + 1) & 0xff;
        if (counter[index] !== 0) break;
      }
    }
    return out;
  }
  let feedback = new Uint8Array(iv);
  for (let offset = 0; offset < bytes.length; offset += BLOCK) {
    const stream = encryptBlock(feedback, key);
    const size = Math.min(BLOCK, bytes.length - offset);
    if (mode === "ofb") {
      feedback = stream;
      for (let index = 0; index < size; index += 1) out[offset + index] = bytes[offset + index] ^ stream[index];
      continue;
    }
    // CFB128：反馈的是密文分组，解密时取输入密文。
    const next = new Uint8Array(BLOCK);
    for (let index = 0; index < size; index += 1) {
      out[offset + index] = bytes[offset + index] ^ stream[index];
      next[index] = encrypt ? out[offset + index] : bytes[offset + index];
    }
    feedback = next;
  }
  return out;
}

function secretFor(options: Sm4Options): Uint8Array<ArrayBuffer> | undefined {
  return options.mode === "ecb" ? undefined : parseSecretBytes(options.iv ?? "", options.ivFormat ?? "hex", "SM4 IV");
}

/** SM4 加密；明文按 UTF-8 编码，密文按 dataFormat 输出（默认 hex）。 */
export function sm4Encrypt(plain: string, keyInput: string, options: Sm4Options): string {
  const key = parseSecretBytes(keyInput, options.keyFormat ?? "hex", "SM4 密钥");
  const iv = secretFor(options);
  const bytes = encoder.encode(plain);
  let cipher: Uint8Array;
  if (options.mode === "ecb" || options.mode === "cbc") {
    cipher = cryptBlock(padPlain(bytes, options.padding), key, options.mode, iv, true);
  } else {
    if (bytes.length === 0) throw new Error("明文不能为空。");
    cipher = cryptStream(bytes, key, options.mode, iv as Uint8Array, true);
  }
  return encodeData(cipher, options.dataFormat ?? "hex");
}

/** SM4 解密；密文按 dataFormat 解析（默认 hex），明文按 UTF-8 输出。 */
export function sm4Decrypt(cipherInput: string, keyInput: string, options: Sm4Options): string {
  const key = parseSecretBytes(keyInput, options.keyFormat ?? "hex", "SM4 密钥");
  const iv = secretFor(options);
  const cipher = decodeData(cipherInput, options.dataFormat ?? "hex", "SM4 密文");
  let plain: Uint8Array;
  if (options.mode === "ecb" || options.mode === "cbc") {
    if (cipher.length % BLOCK !== 0) throw new Error("SM4 密文长度必须是 16 字节的整数倍。");
    plain = unpadPlain(cryptBlock(cipher, key, options.mode, iv, false), options.padding);
  } else {
    plain = cryptStream(cipher, key, options.mode, iv as Uint8Array, false);
  }
  return decoder.decode(plain);
}
