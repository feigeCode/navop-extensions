import { expect, open, test } from "nsh/test";

test("旧 JSON 路由回落到编码工作台", async () => {
  const app = await open("./App.tsx", { host: { params: { route: "json" } } });
  await app.waitFor("label:工具页 编码 / 摘要");
  expect(app.texts()).toContain("文本编码与摘要");
  expect(app.texts()).not.toContain("工具页 JSON");
});

test("单入口仅保留编码摘要与 AES 两页", async () => {
  const app = await open("./App.tsx", { platform: "macos" });
  expect(app.texts()).toContain("1. 编码 / 摘要");
  await app.press("工具页 AES 加密");
  await app.waitFor("text:AES 文本加密");
  expect(app.texts()).not.toContain("工具页 OTP 验证码");
});
