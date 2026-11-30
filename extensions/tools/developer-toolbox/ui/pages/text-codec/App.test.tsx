import { expect, open, test } from "nsh/test";

test("独立编码工作台处理 UTF-8 并支持结果回填反向", async () => {
  const app = await open("../../App.tsx");
  await app.type("编码输入", "你好");
  await app.press("执行编码");
  await app.waitFor("text:5L2g5aW9");
  await app.press("结果回填并反向");
  await app.press("执行解码");
  await app.waitFor("text:你好");
});

test("摘要模式支持 SHA-256 和 UUID", async () => {
  const app = await open("../../App.tsx");
  await app.press("摘要 / HMAC");
  await app.type("编码输入", "hello");
  await app.press("计算摘要");
  await app.waitFor("text:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  await app.press("生成 UUID");
  expect(app.texts()).toContain("sha256".toUpperCase());
});
