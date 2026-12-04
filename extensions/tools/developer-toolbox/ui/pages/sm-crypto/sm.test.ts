import { expect, test } from "nsh/test";
import {
  decryptText, encryptText, generateKeyPair, normalizePublicKey, publicKeyFromPrivateKey,
  signText, sm3Hex, sm3HmacHex, sm4Decrypt, sm4Encrypt, verifyText,
} from "./sm";

const KEY = "0123456789abcdeffedcba9876543210";
const IV = "000102030405060708090a0b0c0d0e0f";

test("SM3 摘要与 HMAC-SM3 对齐标准向量", () => {
  expect(sm3Hex("")).toBe("1ab21d8355cfa17f8e61194831e81a8f22bec8c728fefb747ed035eb5082aa2b");
  expect(sm3Hex("abc")).toBe("66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
  expect(sm3Hex("abcd".repeat(16))).toBe("debe9ff92275b8a138604889c18e5a4d6fdb70e5387e5765293dcba39c0c5732");
  expect(sm3HmacHex("abc", "6b6579")).toBe("28e63256e7c5a087b1f073265dc53092163f7b82729735d06f28f10af9d52393");
});

test("SM4 ECB/CBC 与 PKCS#7、无填充结果符合参考实现", () => {
  expect(sm4Encrypt("国密 SM4", KEY, { mode: "ecb", padding: "pkcs7" })).toBe("987e79f98f1c1d8b0fd28006a0646319");
  expect(sm4Encrypt("国密 SM4", KEY, { mode: "cbc", iv: IV, padding: "pkcs7" })).toBe("53a7b90a56304ee1afa7fd6bd4df2619");
  expect(sm4Encrypt("SM4 0123456789ab", KEY, { mode: "ecb", padding: "none" })).toBe("b84e17443c73b1edb4eb2c45fac5277f");
  expect(sm4Decrypt("987e79f98f1c1d8b0fd28006a0646319", KEY, { mode: "ecb", padding: "pkcs7" })).toBe("国密 SM4");
  expect(sm4Decrypt("53a7b90a56304ee1afa7fd6bd4df2619", KEY, { mode: "cbc", iv: IV, padding: "pkcs7" })).toBe("国密 SM4");
  expect(sm4Decrypt("b84e17443c73b1edb4eb2c45fac5277f", KEY, { mode: "ecb", padding: "none" })).toBe("SM4 0123456789ab");
});

test("SM4 拒绝非法密钥、IV 与长度", () => {
  const failures: string[] = [];
  for (const run of [
    () => sm4Encrypt("x", "00", { mode: "ecb", padding: "pkcs7" }),
    () => sm4Encrypt("x", KEY, { mode: "cbc", padding: "pkcs7" }),
    () => sm4Encrypt("x", KEY, { mode: "cbc", iv: "00", padding: "pkcs7" }),
    () => sm4Encrypt("abc", KEY, { mode: "ecb", padding: "none" }),
    () => sm4Decrypt("zz", KEY, { mode: "ecb", padding: "pkcs7" }),
    () => sm4Decrypt("0011", KEY, { mode: "ecb", padding: "pkcs7" }),
  ]) {
    try { run(); } catch (error) { failures.push(String(error)); }
  }
  expect(failures.length).toBe(6);
  expect(failures[0]).toContain("SM4 密钥");
});

test("SM2 私钥推导与标准签名验证", () => {
  const privateKey = "3945208f7b2144b13f36e38ac6d39f95889393692860b51a42fb81ef4df7c5b8";
  const publicKey = "09f9df311e5421a150dd7d161e4bc5c672179fad1833fc076bb08ff356f35020"
    + "ccea490ce26775a52dc6ea718cc1aa600aed05fbf35e084a6632f6072da9ad13";
  const signature = "f5a03b0648d2c4630eeac513e1bb81a15944da3827d5b74143ac7eaceee720b3"
    + "b1b6aa29df212fd8763182bc0d421ca1bb9038fd1f7f42d4840b69c485bbc1aa";
  expect(publicKeyFromPrivateKey(privateKey)).toBe(`04${publicKey}`);
  expect(normalizePublicKey(publicKey)).toBe(`04${publicKey}`);
  expect(verifyText("message digest", publicKey, signature)).toBe(true);
  expect(verifyText("message digesT", publicKey, signature)).toBe(false);
  expect(verifyText("message digest", `04${publicKey}`, signature)).toBe(true);
});

test("SM2 签名、验签与加解密往返", () => {
  const pair = generateKeyPair();
  expect(pair.privateKey.length).toBe(64);
  expect(pair.publicKey.length).toBe(130);

  const message = "Navop 国密工具箱 · SM2";
  const signature = signText(message, pair.privateKey);
  expect(signature.length).toBe(128);
  expect(verifyText(message, pair.publicKey, signature)).toBe(true);
  expect(verifyText(`${message}!`, pair.publicKey, signature)).toBe(false);

  const ciphertext = encryptText(message, pair.publicKey);
  expect(ciphertext.length).toBe(192 + new TextEncoder().encode(message).length * 2);
  expect(decryptText(ciphertext, pair.privateKey)).toBe(message);
  expect(decryptText(`04${ciphertext}`, pair.privateKey)).toBe(message);

  const other = generateKeyPair();
  let failed = false;
  try { decryptText(ciphertext, other.privateKey); } catch { failed = true; }
  expect(failed).toBe(true);

  const tampered = `${ciphertext.slice(0, 140)}${ciphertext[140] === "0" ? "1" : "0"}${ciphertext.slice(141)}`;
  failed = false;
  try { decryptText(tampered, pair.privateKey); } catch { failed = true; }
  expect(failed).toBe(true);
  expect(signText("", pair.privateKey).length).toBe(128);
  expect(decryptText(encryptText("", pair.publicKey), pair.privateKey)).toBe("");
});

test("SM2 拒绝非法密钥、签名与密文", () => {
  const pair = generateKeyPair();
  const failures: string[] = [];
  for (const run of [
    () => publicKeyFromPrivateKey("00"),
    () => verifyText("x", "00".repeat(64), "00".repeat(64)),
    () => verifyText("x", pair.publicKey, "ab"),
    () => decryptText("00", pair.privateKey),
    () => decryptText("zz".repeat(100), pair.privateKey),
  ]) {
    try { run(); } catch (error) { failures.push(String(error)); }
  }
  expect(failures.length).toBe(5);
  expect(failures[1]).toContain("公钥");
});

test("SM4 流模式 OFB/CFB/CTR 与 OpenSSL 参考一致", () => {
  const plain = "国密 SM4 加解密测试";
  const aligned = "0123456789abcdef0123456789abcdef";
  expect(sm4Encrypt(plain, KEY, { mode: "ofb", iv: IV, padding: "none" })).toBe("e3032184922048fe67b9d7676b0811cd500aedca5136d195ceca");
  expect(sm4Encrypt(plain, KEY, { mode: "cfb", iv: IV, padding: "none" })).toBe("e3032184922048fe67b9d7676b0811cdd0507a3deb266ee9c8ab");
  expect(sm4Encrypt(plain, KEY, { mode: "ctr", iv: IV, padding: "none" })).toBe("e3032184922048fe67b9d7676b0811cdcce2a2cda61677e97504");
  expect(sm4Encrypt(aligned, KEY, { mode: "ctr", iv: IV, padding: "none" })).toBe("36a9ae5209935e9a12b496e082cc9c0c5f363f787496ca36e2a87287e264c87c");
  for (const mode of ["ofb", "cfb", "ctr"] as const) {
    const cipher = sm4Encrypt(plain, KEY, { mode, iv: IV, padding: "none" });
    expect(sm4Decrypt(cipher, KEY, { mode, iv: IV, padding: "none" })).toBe(plain);
  }
});

test("SM4 支持 Zeros、ANSI X9.23 与 ISO 10126 填充", () => {
  expect(sm4Encrypt("0123456789abcde", KEY, { mode: "ecb", padding: "zeros" })).toBe("44bb3b289e539ffcf323066d986b8d95");
  expect(sm4Decrypt("44bb3b289e539ffcf323066d986b8d95", KEY, { mode: "ecb", padding: "zeros" })).toBe("0123456789abcde");
  expect(sm4Encrypt("0123456789abcdef", KEY, { mode: "ecb", padding: "zeros" })).toBe("e6887b77dbabb572ffa07fed7548b192");
  expect(sm4Encrypt("hello ansi923", KEY, { mode: "ecb", padding: "ansix923" })).toBe("48d79507ca797738f405e67274ce9fc7");
  expect(sm4Decrypt("48d79507ca797738f405e67274ce9fc7", KEY, { mode: "ecb", padding: "ansix923" })).toBe("hello ansi923");
  const iso = sm4Encrypt("hello iso10126", KEY, { mode: "ecb", padding: "iso10126" });
  expect(iso.length).toBe(32);
  expect(sm4Decrypt(iso, KEY, { mode: "ecb", padding: "iso10126" })).toBe("hello iso10126");
  const cbcIso = sm4Encrypt("国密 SM4", KEY, { mode: "cbc", iv: IV, padding: "iso10126" });
  expect(sm4Decrypt(cbcIso, KEY, { mode: "cbc", iv: IV, padding: "iso10126" })).toBe("国密 SM4");
});

test("SM4 支持 TEXT 密钥 / IV 与 Base64 密文", () => {
  const textKey = "0123456789abcdef";
  expect(sm4Encrypt(textKey, textKey, { mode: "ecb", padding: "none", keyFormat: "text" })).toBe("13278c63b7305e3c131cdbbbe6f59b86");
  expect(sm4Encrypt("国密 SM4", KEY, { mode: "cbc", iv: textKey, padding: "pkcs7", ivFormat: "text" })).toBe("4071599561683ce07ddc9dbe516a9fb7");
  const base64 = sm4Encrypt("国密 SM4", KEY, { mode: "cbc", iv: IV, padding: "pkcs7", dataFormat: "base64" });
  expect(base64).toBe("U6e5ClYwTuGvp/1r1N8mGQ==");
  expect(sm4Decrypt(base64, KEY, { mode: "cbc", iv: IV, padding: "pkcs7", dataFormat: "base64" })).toBe("国密 SM4");
  expect(sm4Encrypt("国密 SM4 加解密测试", KEY, { mode: "ofb", iv: IV, padding: "none", dataFormat: "base64" })).toBe("4wMhhJIgSP5nuddnawgRzVAK7cpRNtGVzso=");
});

test("SM4 拒绝非法 TEXT 密钥、Base64 与缺失 IV", () => {
  const failures: string[] = [];
  for (const run of [
    () => sm4Encrypt("x", "short", { mode: "ecb", padding: "pkcs7", keyFormat: "text" }),
    () => sm4Encrypt("x", KEY, { mode: "ofb", padding: "none" }),
    () => sm4Decrypt("%%", KEY, { mode: "ecb", padding: "pkcs7", dataFormat: "base64" }),
    () => sm4Decrypt("0011", KEY, { mode: "ecb", padding: "pkcs7" }),
  ]) {
    try { run(); } catch (error) { failures.push(String(error)); }
  }
  expect(failures.length).toBe(4);
  expect(failures[0]).toContain("TEXT");
  expect(failures[2]).toContain("Base64");
});
