import { run } from "process";
import type { ProcessInfo, ResourceSample } from "./model";
import { networkRate, parseCpu, parseDisk, parseDiskRate, parseMemory, parseNetworkCounters, parseProcesses } from "./model";

export type Runner = typeof run;

async function output(runner: Runner, command: string, args: string[], timeoutMs = 15_000): Promise<string> {
  const result = await runner(command, args, { timeoutMs });
  if ((result.code ?? 0) !== 0) {
    throw new Error(`${command} 失败${result.code == null ? "" : `（${result.code}）`}：${result.stderr.trim() || "未知错误"}`);
  }
  return result.stdout;
}

/** 所有命令直接执行、不经 shell，也不进入 SSH 会话。 */
export async function collectSample(
  runner: Runner = run,
  previous: ResourceSample | null = null,
  at = Date.now(),
): Promise<ResourceSample> {
  const [top, vmStat, totalMemory, iostat, netstat, df] = await Promise.all([
    output(runner, "top", ["-l", "2", "-n", "0", "-s", "1", "-stats", "cpu,mem"]),
    output(runner, "vm_stat", []),
    output(runner, "sysctl", ["-n", "hw.memsize"]),
    output(runner, "iostat", ["-c", "2", "-w", "1", "disk0"]),
    output(runner, "netstat", ["-ibn"]),
    output(runner, "df", ["-k", "/"]),
  ]);
  const networkTotal = parseNetworkCounters(netstat);
  return {
    at,
    cpu: parseCpu(top),
    memory: parseMemory(vmStat, totalMemory),
    diskRate: parseDiskRate(iostat),
    networkTotal,
    networkRate: networkRate(networkTotal, previous?.networkTotal ?? null, previous ? (at - previous.at) / 1000 : 0),
    disk: parseDisk(df),
  };
}

export async function collectProcesses(runner: Runner = run): Promise<ProcessInfo[]> {
  const text = await output(runner, "ps", ["-axo", "pid=,ppid=,user=,%cpu=,%mem=,rss=,state=,etime=,comm="]);
  return parseProcesses(text);
}

export async function terminateProcess(pid: number, runner: Runner = run): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error("只能结束有效的用户进程");
  await output(runner, "kill", ["-TERM", String(pid)], 5_000);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
