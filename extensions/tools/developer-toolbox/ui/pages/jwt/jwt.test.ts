import { expect, test } from "nsh/test";
import { base64UrlDecode, formatDuration, formatLocalTime, parseJwt } from "./jwt";

const BASE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEiLCJuYW1lIjoi5byg5LiJIiwicm9sZXMiOlsi566h55CG5ZGYIiwi5byA5Y-R6ICFIl0sImlhdCI6MTczNTY4OTYwMCwiZXhwIjoxNzM1NjkzMjAwLCJuYmYiOjE3MzU2ODkwMDB9.sig";
const NOW = 1735690000 * 1000;
const NON_JSON = "eyJhbGciOiJIUzI1NiJ9.5L2g5aW9.sig";
const NONE = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.";
const MILLISECONDS = "eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjE3MzU2OTMyMDAwMDB9.sig";
const BAD_UTF8 = "eyJhbGciOiJIUzI1NiIsIngiOiL__g.eyJzdWIiOiJ4In0.sig";

test("解析 JWT：中文 UTF-8、Base64URL 与时间声明", () => {
  const decoded = parseJwt(BASE, NOW);
  expect(decoded.alg).toBe("HS256");
  expect(decoded.typ).toBe("JWT");
  expect(decoded.headerIsJson).toBe(true);
  expect(decoded.payloadIsJson).toBe(true);
  expect(decoded.headerText).toContain("\"alg\": \"HS256\"");
  expect(decoded.payloadText).toContain("张三");
  expect(decoded.payloadText).toContain("管理员");
  expect(decoded.payloadText).not.toContain("\\u5f20");
  expect(decoded.claims.map((claim) => claim.name)).toEqual(["exp", "nbf", "iat"]);
  expect(decoded.state.text).toBe("Token 在有效期内");
  expect(decoded.state.tone).toBe("ok");
  const exp = decoded.claims.find((claim) => claim.name === "exp")!;
  expect(exp.status).toContain("有效期剩余");
  expect(exp.local).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC[+-]\d{2}:\d{2}$/);
  expect(decoded.claims.find((claim) => claim.name === "nbf")!.status).toBe("已生效");
  expect(decoded.claims.find((claim) => claim.name === "iat")!.status).toContain("已签发");
  expect(decoded.signatureSegment).toBe("sig");
});

test("解析 JWT：过期、尚未生效与毫秒时间戳", () => {
  const expired = parseJwt(BASE, (1735693200 + 3600) * 1000);
  expect(expired.state.text).toBe("Token 已过期");
  expect(expired.state.tone).toBe("danger");
  expect(expired.claims.find((claim) => claim.name === "exp")!.status).toContain("已过期 1 小时");

  const pending = parseJwt(BASE, (1735689000 - 600) * 1000);
  expect(pending.state.text).toBe("Token 尚未生效");
  expect(pending.state.tone).toBe("warn");
  expect(pending.claims.find((claim) => claim.name === "nbf")!.status).toContain("尚未生效");

  const ms = parseJwt(MILLISECONDS, NOW);
  expect(ms.warnings.join("\n")).toContain("毫秒级时间戳");
  expect(ms.claims.find((claim) => claim.name === "exp")!.local).toBe(formatLocalTime(1735693200000));
  expect(ms.state.text).toBe("Token 在有效期内");
});

test("解析 JWT：容忍 Bearer 前缀、引号与换行", () => {
  const wrapped = `  "Bearer ${BASE.slice(0, 12)}\n${BASE.slice(12)}"  `;
  const decoded = parseJwt(wrapped, NOW);
  expect(decoded.token).toBe(BASE);
  expect(decoded.payloadText).toContain("张三");
});

test("解析 JWT：非 JSON Payload、alg=none 与警告", () => {
  const plain = parseJwt(NON_JSON, NOW);
  expect(plain.payloadIsJson).toBe(false);
  expect(plain.payloadText).toBe("你好");
  expect(plain.warnings.join("\n")).toContain("Payload 不是合法 JSON");

  const none = parseJwt(NONE, NOW);
  expect(none.alg).toBe("none");
  expect(none.signatureSegment).toBe("");
  expect(none.warnings.join("\n")).toContain("alg=none");
  expect(none.warnings.join("\n")).toContain("未包含签名段");
  expect(none.state.text).toBe("未包含 exp / nbf，无法判断有效期");
});

test("解析 JWT：拒绝非法结构、非法字符与非法 UTF-8", () => {
  const failures: string[] = [];
  for (const run of [
    () => parseJwt(""),
    () => parseJwt("only-one-part"),
    () => parseJwt("a.b.c.d.e"),
    () => parseJwt("!!!.abc.def"),
    () => parseJwt(BAD_UTF8),
  ]) {
    try { run(); } catch (failure) { failures.push(String(failure)); }
  }
  expect(failures.length).toBe(5);
  expect(failures[0]).toContain("请输入 JWT");
  expect(failures[1]).toContain("三段");
  expect(failures[2]).toContain("JWE");
  expect(failures[3]).toContain("Base64URL");
  expect(failures[4]).toContain("UTF-8");
});

test("Base64URL 解码与时长格式", () => {
  expect(Array.from(base64UrlDecode("5L2g5aW9"))).toEqual([228, 189, 160, 229, 165, 189]);
  expect(base64UrlDecode("5L2g5aW9").length).toBe(6);
  expect(formatDuration(0)).toBe("不到 1 秒");
  expect(formatDuration(42_000)).toBe("42 秒");
  expect(formatDuration(65_000)).toBe("1 分 5 秒");
  expect(formatDuration(3_725_000)).toBe("1 小时 2 分");
  expect(formatDuration(90_061_000)).toBe("1 天 1 小时");
});
