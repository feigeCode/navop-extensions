import { sm2 as libSm2, sm3 as libSm3, sm4 as libSm4 } from "sm-crypto-v2";

/** GM/T 0003 默认用户标识。 */
export const DEFAULT_USER_ID = "1234567812345678";
export type Sm4Mode = "ecb" | "cbc";
export type Sm4Padding = "pkcs7" | "none";

const HEX = /^[0-9a-fA-F]*$/;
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

export function normalizeSm4Key(value: string): string {
  return requireBytes(value, 16, "SM4 密钥");
}

export function normalizeSm4Iv(value: string): string {
  return requireBytes(value, 16, "SM4 IV");
}

function sm4Padding(padding: Sm4Padding): "pkcs#7" | "none" {
  return padding === "none" ? "none" : "pkcs#7";
}

/** SM4 加密；明文按 UTF-8 编码，输出小写 hex。 */
export function sm4Encrypt(plain: string, keyHex: string, options: { mode: Sm4Mode; iv?: string; padding: Sm4Padding }): string {
  const key = normalizeSm4Key(keyHex);
  const iv = options.mode === "cbc" ? normalizeSm4Iv(options.iv ?? "") : undefined;
  const padding = sm4Padding(options.padding);
  if (padding === "none" && encoder.encode(plain).length % 16 !== 0) throw new Error("无填充模式要求 UTF-8 明文字节数是 16 的倍数。");
  try {
    const output = libSm4.encrypt(plain, key, { mode: options.mode, iv, padding });
    return typeof output === "string" ? output.toLowerCase() : "";
  } catch {
    throw new Error("SM4 加密失败，请检查密钥与 IV。");
  }
}

/** SM4 解密；密文为 hex，按 UTF-8 输出文本。 */
export function sm4Decrypt(cipherHex: string, keyHex: string, options: { mode: Sm4Mode; iv?: string; padding: Sm4Padding }): string {
  const key = normalizeSm4Key(keyHex);
  const iv = options.mode === "cbc" ? normalizeSm4Iv(options.iv ?? "") : undefined;
  const hex = requireHex(cipherHex, "SM4 密文");
  if (hex.length % 32 !== 0) throw new Error("SM4 密文长度必须是 16 字节的整数倍。");
  const padding = sm4Padding(options.padding);
  if (padding === "none" && hex.length === 0) throw new Error("无填充模式需要至少一个分组的密文。");
  try {
    const output = libSm4.decrypt(hex, key, { mode: options.mode, iv, padding });
    return typeof output === "string" ? output : "";
  } catch {
    throw new Error("解密失败：密钥、IV 不匹配或密文已损坏。");
  }
}
