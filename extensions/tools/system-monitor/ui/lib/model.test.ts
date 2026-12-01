import { expect, test } from "nsh/test";
import {
  appendHistory,
  filterProcesses,
  formatBytes,
  networkRate,
  parseCpu,
  parseDisk,
  parseDiskRate,
  parseMemory,
  parseNetworkCounters,
  parseProcesses,
  processName,
  sortProcesses,
} from "./model";
import type { ResourceSample } from "./model";

test("top 使用第二个采样块并计算总 CPU", () => {
  const result = parseCpu("CPU usage: 1.0% user, 2.0% sys, 97.0% idle\nCPU usage: 81.20% user, 18.79% sys, 0.0% idle\n");
  expect(result).toEqual({ user: 81.2, system: 18.79, total: 100 });
  expect(() => parseCpu("no sample")).toThrow("CPU usage");
});

test("vm_stat 按实际页大小换算并约束已用内存", () => {
  const result = parseMemory(`Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 100.\nPages active: 200.\nPages inactive: 300.\nPages speculative: 50.\nPages wired down: 80.\nPages occupied by compressor: 20.\n`, String(16384 * 1000));
  expect(result).toEqual({
    total: 16384000,
    active: 3276800,
    wired: 1310720,
    compressed: 327680,
    free: 2457600,
    used: 4915200,
  });
  expect(() => parseMemory("", "0")).toThrow("物理内存");
});

test("ps 保留带空格的命令名，RSS 转为字节", () => {
  const rows = parseProcesses(`  101    1 hufei  12.5 1.2 204800 Ss   02:03:04 /Applications/My App.app/Contents/MacOS/My App\ninvalid line\n`);
  expect(rows.length).toBe(1);
  expect(rows[0]).toEqual({ pid: 101, ppid: 1, user: "hufei", cpu: 12.5, memory: 1.2, rss: 209715200, state: "Ss", elapsed: "02:03:04", command: "/Applications/My App.app/Contents/MacOS/My App" });
  expect(processName(rows[0]?.command ?? "")).toBe("My App");
});

test("进程搜索不修改原数组，排序有 PID 稳定次序", () => {
  const rows = parseProcesses(`2 1 root 2 1 200 S 00:01 /sbin/b\n1 0 root 8 2 100 S 00:02 /sbin/a\n3 1 hufei 8 3 300 S 00:03 /Users/hufei/app\n`);
  expect(filterProcesses(rows, "HUFEI").map((row) => row.pid)).toEqual([3]);
  expect(filterProcesses(rows, " 1 ").map((row) => row.pid)).toEqual([2, 1, 3]);
  expect(sortProcesses(rows, "cpu").map((row) => row.pid)).toEqual([1, 3, 2]);
  expect(sortProcesses(rows, "command").map((row) => row.pid)).toEqual([3, 1, 2]);
  expect(rows.map((row) => row.pid)).toEqual([2, 1, 3]);
});

test("网络只累计激活物理链路口，重置计数不产生负速率", () => {
  const output = `en0 1500 <Link#4> aa:bb:cc:dd:ee:ff 1 0 1000 2 0 2000 0\nlo0 16384 <Link#1> - 0 0 999 0 0 999 0\nutun3 1380 <Link#12> - 0 0 888 0 0 888 0\nen1* 1500 <Link#5> - 0 0 777 0 0 777 0\n`;
  const total = parseNetworkCounters(output);
  expect(total).toEqual({ received: 1000, sent: 2000 });
  expect(networkRate({ received: 1500, sent: 2600 }, total, 2)).toEqual({ received: 250, sent: 300 });
  expect(networkRate({ received: 20, sent: 30 }, total, 2)).toEqual({ received: 0, sent: 0 });
  expect(networkRate(total, null, 0)).toEqual({ received: 0, sent: 0 });
});

test("iostat 取第二采样 MB/s，df 按 KiB 换算", () => {
  expect(parseDiskRate(`disk0\n KB/t tps MB/s\n 4.00 10 0.04\n 8.00 20 1.50\n`)).toBe(1.5 * 1024 * 1024);
  expect(parseDisk(`Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000000 400000 600000 40% /\n`)).toEqual({ total: 1024000000, used: 409600000, available: 614400000, mount: "/" });
});

test("历史数据保留最近 60 点，索引连续", () => {
  const sample: ResourceSample = {
    at: 1000,
    cpu: { total: 25, user: 15, system: 10 },
    memory: { total: 100, used: 40, active: 20, wired: 10, compressed: 10, free: 60 },
    diskRate: 2048,
    networkRate: { received: 1024, sent: 512 },
    networkTotal: { received: 10000, sent: 5000 },
    disk: { total: 1000, used: 400, available: 600, mount: "/" },
  };
  let history: ReturnType<typeof appendHistory> = [];
  for (let index = 0; index < 65; index += 1) history = appendHistory(history, sample);
  expect(history.length).toBe(60);
  expect(history[0]?.index).toBe(5);
  expect(history.at(-1)?.index).toBe(64);
  expect(history.at(-1)).toEqual({ index: 64, cpu: 25, user: 15, system: 10, memory: 40, disk: 2048, received: 1024, sent: 512 });
  expect(formatBytes(1024)).toBe("1.00 KB");
  expect(formatBytes(0)).toBe("0 B");
});
