import { expect, open, test } from "nsh/test";

const outputs: Record<string, string> = {
  top: "CPU usage: 1% user, 1% sys, 98% idle\nCPU usage: 20% user, 10% sys, 70% idle\n",
  vm_stat: "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 100.\nPages active: 200.\nPages speculative: 0.\nPages wired down: 50.\nPages occupied by compressor: 10.\n",
  sysctl: "16384000\n",
  iostat: "disk0\n KB/t tps MB/s\n 4.00 10 0.04\n 8.00 20 1.50\n",
  netstat: "en0 1500 <Link#4> aa:bb:cc:dd:ee:ff 1 0 1000 2 0 2000 0\n",
  df: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000000 400000 600000 40% /\n",
  ps: "42 1 hufei 3.5 0.5 1024 S 00:10 /Applications/App.app/Contents/MacOS/App\n7 1 root 1.0 0.1 512 S 00:20 /sbin/other\n",
};

async function fixture() {
  const calls: string[] = [];
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1100,
    height: 760,
    clock: { time: 1_700_000_000_000 },
    modules: {
      process: {
        platform: "macos",
        run: async (command: string, args?: string[]) => {
          calls.push(`${command} ${args?.join(" ") ?? ""}`.trim());
          return { code: 0, stdout: outputs[command] ?? "", stderr: "" };
        },
      },
    },
  });
  await app.waitUntil(() => app.texts().includes("30.0%"));
  await app.press("暂停");
  return { app, calls };
}

test("概览显示本机采样，并能切换资源曲线", async () => {
  const { app, calls } = await fixture();
  expect(app.shows("活动监视器")).toBe(true);
  expect(app.texts()).toContain("30.0%");
  expect(app.texts()).toContain("1.50 MB/s");
  expect(calls).toContain("top -l 2 -n 0 -s 1 -stats cpu,mem");
  await app.press("监视页 CPU");
  expect(app.texts()).toContain("用户 20.0%");
  expect(app.texts()).toContain("系统 10.0%");
  await app.press("监视页 网络");
  expect(app.texts()).toContain("累计接收 1000 B");
});

test("进程搜索、选择和二次确认后才发送 SIGTERM", async () => {
  const { app, calls } = await fixture();
  await app.press("监视页 进程");
  await app.waitFor("进程 42 App");
  await app.type("搜索 PID、用户或命令", "App");
  expect(app.shows("进程 42 App")).toBe(true);
  expect(app.shows("进程 7 other")).toBe(false);
  await app.press("进程 42 App");
  await app.press("结束进程…");
  expect(calls.some((call) => call.startsWith("kill "))).toBe(false);
  await app.press("确认结束");
  await app.waitUntil(() => app.texts().includes("已向 PID 42 发送 SIGTERM"));
  expect(calls).toContain("kill -TERM 42");
});
