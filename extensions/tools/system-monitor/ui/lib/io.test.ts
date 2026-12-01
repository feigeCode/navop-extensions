import { expect, test } from "nsh/test";
import type { Runner } from "./io";
import { collectProcesses, collectSample, terminateProcess } from "./io";

const outputs: Record<string, string> = {
  top: "CPU usage: 1% user, 1% sys, 98% idle\nCPU usage: 20% user, 10% sys, 70% idle\n",
  vm_stat: "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 100.\nPages active: 200.\nPages speculative: 0.\nPages wired down: 50.\nPages occupied by compressor: 10.\n",
  sysctl: "16384000\n",
  iostat: "disk0\n KB/t tps MB/s\n 4.00 10 0.04\n 8.00 20 1.50\n",
  netstat: "en0 1500 <Link#4> aa:bb:cc:dd:ee:ff 1 0 1000 2 0 2000 0\n",
  df: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000000 400000 600000 40% /\n",
  ps: "42 1 hufei 3.5 0.5 1024 S 00:10 /Applications/App.app/Contents/MacOS/App\n",
};

function fixture(): { runner: Runner; calls: string[] } {
  const calls: string[] = [];
  const runner = (async (command: string, args?: string[]) => {
    calls.push(`${command} ${args?.join(" ") ?? ""}`.trim());
    return { code: 0, stdout: outputs[command] ?? "", stderr: "" };
  }) as Runner;
  return { runner, calls };
}

test("资源采样并行执行裸命令，第二采样计算网络速率", async () => {
  const { runner, calls } = fixture();
  const first = await collectSample(runner, null, 1000);
  expect(first.cpu.total).toBe(30);
  expect(first.networkRate).toEqual({ received: 0, sent: 0 });
  const second = await collectSample(runner, first, 3000);
  expect(second.networkRate).toEqual({ received: 0, sent: 0 });
  expect(second.diskRate).toBe(1.5 * 1024 * 1024);
  expect(calls.some((call) => call.includes("/usr/bin/") || call.includes("/bin/"))).toBe(false);
  expect(calls).toContain("top -l 2 -n 0 -s 1 -stats cpu,mem");
  expect(calls).toContain("netstat -ibn");
});

test("网络差值使用真实的采样间隔", async () => {
  const { runner } = fixture();
  const first = await collectSample(runner, null, 1000);
  outputs.netstat = "en0 1500 <Link#4> aa:bb:cc:dd:ee:ff 1 0 3000 2 0 5000 0\n";
  const second = await collectSample(runner, first, 3000);
  expect(second.networkRate).toEqual({ received: 1000, sent: 1500 });
});

test("进程列表使用固定字段，错误包含命令与 stderr", async () => {
  const { runner, calls } = fixture();
  expect((await collectProcesses(runner))[0]?.pid).toBe(42);
  expect(calls).toContain("ps -axo pid=,ppid=,user=,%cpu=,%mem=,rss=,state=,etime=,comm=");
  const failing = (async () => ({ code: 1, stdout: "", stderr: "permission denied" })) as Runner;
  let message = "";
  try { await collectProcesses(failing); } catch (error) { message = (error as Error).message; }
  expect(message).toContain("ps 失败（1）：permission denied");
});

test("结束进程只传安全 PID 和 SIGTERM 参数", async () => {
  const { runner, calls } = fixture();
  await terminateProcess(42, runner);
  expect(calls).toEqual(["kill -TERM 42"]);
  for (const pid of [-1, 0, 1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    let message = "";
    try { await terminateProcess(pid, runner); } catch (error) { message = (error as Error).message; }
    expect(message).toContain("有效的用户进程");
  }
  expect(calls).toEqual(["kill -TERM 42"]);
});
