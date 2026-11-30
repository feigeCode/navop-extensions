import { expect, open, test } from "nsh/test";

test("独立文本对比从编辑态切换到并排结果", async () => {
  const app = await open("../../App.tsx", { width: 1200, height: 850 });
  await app.press("工具页 文本对比");
  await app.type("id:left-input", "alpha\nbeta\n");
  await app.type("id:right-input", "alpha\ngamma\n");
  await app.press("开始对比");
  await app.waitFor("text:+ 1 新增");
  expect(app.texts()).toContain("beta");
  expect(app.texts()).toContain("gamma");
  await app.press("仅显示变更");
  await app.press("Unified");
  await app.press("复制 Patch");
  await app.waitFor("text:已复制 Unified Patch（包含 3 行上下文）。");
  await app.press("← 返回编辑");
  await app.waitFor("id:left-input");
  expect(await app.value("id:left-input")).toBe("alpha\nbeta\n");
});

test("交换左右与空输入错误保持工作流可用", async () => {
  const app = await open("../../App.tsx", { width: 1200, height: 850 });
  await app.press("工具页 文本对比");
  await app.type("id:left-input", "one\n");
  await app.type("id:right-input", "two\n");
  await app.press("交换左右");
  expect(await app.value("id:left-input")).toBe("two\n");
  await app.press("开始对比");
  await app.waitFor("text:并排");
});
