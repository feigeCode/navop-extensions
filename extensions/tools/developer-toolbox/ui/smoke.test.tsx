import { expect, open, test } from "nsh/test";

test("旧 JSON 路由回落到编码工作台", async () => {
  const app = await open("./App.tsx", { host: { params: { route: "json" } } });
  await app.waitFor("label:工具页 编码 / 摘要");
  expect(app.texts()).toContain("文本编码与摘要");
  expect(app.texts()).not.toContain("工具页 JSON");
});

test("开发工具单入口仅切换编码、AES 与 OTP", async () => {
  const app = await open("./App.tsx", { platform: "macos" });
  expect(app.texts()).toContain("1. 编码 / 摘要");
  await app.press("工具页 AES 加密");
  await app.waitFor("text:AES 文本加密");
  await app.press("工具页 OTP 验证码");
  await app.waitFor("text:OTP 一次性验证码");
  expect(app.texts()).not.toContain("工具页 Hosts");
  expect(app.texts()).not.toContain("工具页 文本对比");
});
