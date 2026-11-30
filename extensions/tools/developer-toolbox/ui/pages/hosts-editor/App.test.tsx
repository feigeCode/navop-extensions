import { expect, open, test } from "nsh/test";

const host = {
  params: {},
  extension: { id: "com.navop.tools.developer-toolbox", title: "开发工具" },
};

async function openHosts(): Promise<Awaited<ReturnType<typeof open>>> {
  const app = await open("../../App.tsx", { host, platform: "macos", width: 1200, height: 800 });
  await app.press("工具页 Hosts");
  return app;
}

test("独立 Hosts 工作台读取真实文件并编辑内存草稿", async () => {
  const app = await openHosts();
  await app.waitFor("text:读取正常");
  expect(app.texts().some((text) => text.includes("localhost"))).toBe(true);
  await app.press("新增");
  await app.type("主机名", "toolbox-test.local");
  await app.press("添加到列表");
  await app.waitFor("text:有未保存修改");
  await app.press("保存更改");
  await app.waitFor("text:确认写入");
});

test("非法新增条目不进入待保存列表", async () => {
  const app = await openHosts();
  await app.waitFor("text:读取正常");
  await app.press("新增");
  await app.type("IP 地址", "999.1.1.1");
  await app.press("添加到列表");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("请输入有效 IP")));
  expect(app.texts()).toContain("IP 地址");
});
