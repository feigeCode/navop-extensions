import { expect, open, test } from "nsh/test";

test("旧 JSON 导航进入开发工具并选中 JSON", async () => {
  const app = await open("./App.tsx", { host: { params: { route: "json" } } });
  await app.waitFor("label:工具页 JSON");
});

test("开发工具单入口切换六个页面", async () => {
  const app = await open("./App.tsx", { platform: "macos" });
  expect(app.texts()).toContain("编码 / 摘要");
  await app.press("工具页 JSON");
  expect(app.texts()).not.toContain("JSON 错误");
  await app.press("工具页 Hosts");
  await app.waitFor("text:读取正常");
  await app.press("工具页 文本对比");
  await app.waitFor("text:文本对比");
});
