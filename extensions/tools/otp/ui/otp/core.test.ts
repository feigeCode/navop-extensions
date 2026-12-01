import { expect, test } from "nsh/test";
import {
  decodeBase32,
  formatOtp,
  generateHotp,
  generateTotp,
  parseOtpauthUri,
  remainingSeconds,
  totpCounter,
} from "./core";

const SHA1_SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SHA256_SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====";
const SHA512_SEED =
  "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=";

test("RFC 4226：标准密钥的 counter 0–9 全部匹配", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => {
    expect(generateHotp(SHA1_SEED, counter)).toBe(code);
  });
  expect(generateHotp(SHA1_SEED, 0, { digits: 8 })).toBe("84755224");
});

test("RFC 6238：T=59 时 SHA-1 / SHA-256 / SHA-512 的 8 位向量匹配", () => {
  expect(generateTotp(SHA1_SEED, 59, { algorithm: "SHA1", digits: 8 })).toBe("94287082");
  expect(generateTotp(SHA256_SEED, 59, { algorithm: "SHA256", digits: 8 })).toBe("46119246");
  expect(generateTotp(SHA512_SEED, 59, { algorithm: "SHA512", digits: 8 })).toBe("90693936");
});

test("RFC 6238：默认 6 位、30 秒 period 与非默认 period", () => {
  expect(generateTotp(SHA1_SEED, 59)).toBe("287082");
  expect(generateTotp(SHA1_SEED, 1_111_111_109, { digits: 8 })).toBe("07081804");
  expect(generateTotp(SHA1_SEED, 1_111_111_111, { digits: 8 })).toBe("14050471");
  expect(generateTotp(SHA1_SEED, 1_234_567_890, { digits: 8 })).toBe("89005924");
  expect(generateTotp(SHA1_SEED, 2_000_000_000, { digits: 8 })).toBe("69279037");
  expect(generateTotp(SHA1_SEED, 59, { period: 15, digits: 8 })).toBe("26969429");
});

test("Base32 容忍小写、空格、连字符与缺失 padding", () => {
  const padded = generateHotp(SHA1_SEED, 0);
  expect(generateHotp("gezdgnbv gy3tqojq-gezdgnbvg y3tqojq", 0)).toBe(padded);
  const unpaddedSha256 = SHA256_SEED.replace(/=+$/, "");
  expect(generateTotp(unpaddedSha256, 59, { algorithm: "SHA256", digits: 8 })).toBe("46119246");
  expect(Array.from(decodeBase32("MY======"))).toEqual([102]);
  expect(Array.from(decodeBase32("mzxw-6ytb oi======"))).toEqual([102, 111, 111, 98, 97, 114]);
});

test("Base32 拒绝空密钥、非法字符、错误 padding 与不可能的长度", () => {
  for (const secret of ["", "  - \t", "ABC0", "ABC1", "ABC8", "ABC!", "AB=CD", "A", "ABC", "ABCDEF", "MY=====", "MY======="]) {
    expect(() => decodeBase32(secret)).toThrow();
  }
});

test("参数校验拒绝不支持的算法、位数、period、时间与 counter", () => {
  expect(() => generateHotp(SHA1_SEED, -1)).toThrow(/counter/i);
  expect(() => generateHotp(SHA1_SEED, 1.5)).toThrow(/counter/i);
  expect(() => generateHotp(SHA1_SEED, Number.MAX_SAFE_INTEGER + 1)).toThrow(/counter/i);
  expect(() => generateHotp(SHA1_SEED, 0, { algorithm: "MD5" as "SHA1" })).toThrow(/算法/);
  expect(() => generateHotp(SHA1_SEED, 0, { digits: 7 as 6 })).toThrow(/位数/);
  expect(() => generateTotp(SHA1_SEED, 59, { period: 0 })).toThrow(/period/i);
  expect(() => generateTotp(SHA1_SEED, 59, { period: 86401 })).toThrow(/period/i);
  expect(() => generateTotp(SHA1_SEED, -1)).toThrow(/时间/);
  expect(() => generateTotp(SHA1_SEED, 1.5)).toThrow(/时间/);
  expect(totpCounter(59, 30)).toBe(1);
  expect(remainingSeconds(59, 30)).toBe(1);
  expect(remainingSeconds(60, 30)).toBe(30);
});

test("格式化只插入一个分组空格，不改变数字", () => {
  expect(formatOtp("287082")).toBe("287 082");
  expect(formatOtp("94287082")).toBe("9428 7082");
});

test("otpauth URI 完整解析 HOTP / TOTP 参数", () => {
  expect(
    parseOtpauthUri(
      "otpauth://totp/Example:alice?secret=gezdgnbv-gy3tqojqgezdgnbvg y3tqojq&algorithm=SHA256&digits=8&period=60&issuer=Example",
    ),
  ).toEqual({
    type: "totp",
    label: "Example:alice",
    issuer: "Example",
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    algorithm: "SHA256",
    digits: 8,
    period: 60,
  });
  expect(
    parseOtpauthUri(`otpauth://hotp/Example:bob?secret=${SHA1_SEED}&counter=42&digits=6`),
  ).toEqual({
    type: "hotp",
    label: "Example:bob",
    issuer: null,
    secret: SHA1_SEED,
    algorithm: "SHA1",
    digits: 6,
    counter: 42,
  });
});

test("otpauth URI 拒绝缺失 secret / counter 与非法枚举", () => {
  expect(() => parseOtpauthUri("https://example.com")).toThrow(/otpauth/i);
  expect(() => parseOtpauthUri("otpauth://totp/demo?digits=6")).toThrow(/secret/i);
  expect(() => parseOtpauthUri(`otpauth://hotp/demo?secret=${SHA1_SEED}`)).toThrow(/counter/i);
  expect(() => parseOtpauthUri(`otpauth://totp/demo?secret=${SHA1_SEED}&algorithm=MD5`)).toThrow(/算法|algorithm/i);
  expect(() => parseOtpauthUri(`otpauth://totp/demo?secret=${SHA1_SEED}&digits=7`)).toThrow(/digits/i);
  expect(() => parseOtpauthUri(`otpauth://totp/demo?secret=${SHA1_SEED}&period=0`)).toThrow(/period/i);
});
