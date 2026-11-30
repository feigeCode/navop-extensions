import { expect, open, test } from "nsh/test";

test("独立 AES 工作台执行加密并切到解密回填", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 AES 加密");
  await app.type("待加密明文", "hello");
  await app.type("加密口令", "secret");
  await app.press("加密文本 >> nth=1");
  await app.waitFor("id:加密输出");
  await app.press("结果回填并反向");
  expect(app.texts()).toContain("解密结果");
});
