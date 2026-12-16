import { expect, open, test } from "nsh/test";

const SAMPLE = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuW8oOS4iSIsImFkbWluIjp0cnVlLCJpYXQiOjE3MzU2ODk2MDAsImV4cCI6MTczNTY5MzIwMH0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

test("JWT 页解析带中文 Payload 的 Token", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 JWT 解析");
  await app.waitFor("text:JWT 解析器");
  await app.type("JWT 输入", SAMPLE);
  await app.press("解析 JWT");
  await app.waitFor("text:Token 已过期");
  await app.waitFor("text:/\"name\": \"张三\"/");
  const texts = app.texts().join("\n");
  expect(texts).toContain("Token 已过期");
  expect(texts).toContain("HS256");
  expect(texts).toContain("exp");
  expect(app.value("JWT Payload")).toContain("张三");
  expect(app.value("JWT Payload")).not.toContain("\\u5f20");
});

test("JWT 页填入示例并报告非法输入", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 JWT 解析");
  await app.waitFor("text:JWT 解析器");
  await app.press("填入示例");
  await app.waitFor("text:Token 已过期");
  await app.waitFor("text:/\"name\": \"张三\"/");
  expect(app.value("JWT Payload")).toContain("张三");
  await app.clear("JWT 输入");
  await app.type("JWT 输入", "a.b.c.d.e");
  await app.press("解析 JWT");
  await app.waitFor("text:这是 5 段的 JWE 密文，当前只支持 JWT（JWS）三段式解析。");
});
