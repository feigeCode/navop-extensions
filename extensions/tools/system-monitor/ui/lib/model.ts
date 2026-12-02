export type CpuSample = { total: number; user: number; system: number };
export type MemorySample = {
  total: number;
  used: number;
  active: number;
  wired: number;
  compressed: number;
  free: number;
};
export type DiskSample = { total: number; used: number; available: number; mount: string };
export type NetworkCounters = { received: number; sent: number };
export type ResourceSample = {
  at: number;
  cpu: CpuSample;
  memory: MemorySample;
  diskRate: number;
  networkRate: NetworkCounters;
  networkTotal: NetworkCounters;
  disk: DiskSample;
};
export type SamplePoint = {
  index: number;
  cpu: number;
  user: number;
  system: number;
  memory: number;
  disk: number;
  received: number;
  sent: number;
};
export type ProcessInfo = {
  pid: number;
  ppid: number;
  user: string;
  cpu: number;
  memory: number;
  rss: number;
  state: string;
  elapsed: string;
  command: string;
};
export type ProcessSort = "cpu" | "memory" | "pid" | "command";

const number = (value: string | undefined): number => Number(value ?? 0) || 0;
const clampPercent = (value: number): number => Math.max(0, Math.min(100, value));

/** top 会输出两个采样块；第二块才是本时间窗口内的 CPU 使用率。 */
export function parseCpu(output: string): CpuSample {
  const matches = [...output.matchAll(/CPU usage:\s*([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/gi)];
  const last = matches.at(-1);
  if (!last) throw new Error("top 输出中没有 CPU usage");
  const user = number(last[1]);
  const system = number(last[2]);
  return { user, system, total: clampPercent(100 - number(last[3])) };
}

export function parseMemory(vmStat: string, totalText: string): MemorySample {
  const pageSize = number(vmStat.match(/page size of\s+(\d+)\s+bytes/i)?.[1]) || 16384;
  const page = (name: string): number => number(vmStat.match(new RegExp(`^${name}:\\s*(\\d+)`, "mi"))?.[1]);
  const active = page("Pages active") * pageSize;
  const wired = page("Pages wired down") * pageSize;
  const compressed = page("Pages occupied by compressor") * pageSize;
  const free = (page("Pages free") + page("Pages speculative")) * pageSize;
  const total = Number(totalText.trim());
  if (!Number.isFinite(total) || total <= 0) throw new Error("sysctl 未返回有效的物理内存大小");
  const used = Math.max(0, Math.min(total, active + wired + compressed));
  return { total, used, active, wired, compressed, free };
}

/** ps 的最后字段是 comm，可能含空格；RSS 由 KiB 转为字节。 */
export function parseProcesses(output: string): ProcessInfo[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (!match) return [];
    return [{
      pid: number(match[1]), ppid: number(match[2]), user: match[3], cpu: number(match[4]),
      memory: number(match[5]), rss: number(match[6]) * 1024, state: match[7], elapsed: match[8], command: match[9],
    }];
  });
}

export function filterProcesses(rows: ProcessInfo[], query: string): ProcessInfo[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => `${row.pid} ${row.ppid} ${row.user} ${row.command}`.toLocaleLowerCase().includes(needle));
}

export function sortProcesses(rows: ProcessInfo[], key: ProcessSort): ProcessInfo[] {
  return [...rows].sort((a, b) => key === "command"
    ? a.command.localeCompare(b.command) || a.pid - b.pid
    : (b[key] - a[key]) || a.pid - b.pid);
}

export function processName(command: string): string {
  return command.split("/").at(-1) || command;
}

/** 仅累加物理链路口，跳过回环、未激活和虚拟/隧道口，避免重复计算。 */
export function parseNetworkCounters(output: string): NetworkCounters {
  let received = 0;
  let sent = 0;
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 10 || !fields[2]?.startsWith("<Link#")) continue;
    const name = fields[0] ?? "";
    if (name.endsWith("*") || /^(lo|gif|stf|anpi|ap|awdl|llw|utun|ipsec)/.test(name)) continue;
    received += number(fields[6]);
    sent += number(fields[9]);
  }
  return { received, sent };
}

export function networkRate(current: NetworkCounters, previous: NetworkCounters | null, elapsedSeconds: number): NetworkCounters {
  if (!previous || elapsedSeconds <= 0) return { received: 0, sent: 0 };
  const rate = (key: keyof NetworkCounters) => current[key] >= previous[key]
    ? (current[key] - previous[key]) / elapsedSeconds
    : 0;
  return { received: rate("received"), sent: rate("sent") };
}

/** iostat 两次采样的第二行才是实时值，MB/s 转为字节/秒。 */
export function parseDiskRate(output: string): number {
  const rows = output.split(/\r?\n/).map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length >= 3 && /^[\d.]+$/.test(fields[0] ?? "") && /^[\d.]+$/.test(fields[2] ?? ""));
  const row = rows.at(-1);
  if (!row) throw new Error("iostat 输出中没有磁盘采样");
  return number(row[2]) * 1024 * 1024;
}

export function parseDisk(output: string): DiskSample {
  const line = output.trim().split(/\r?\n/).at(-1) ?? "";
  const match = line.match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/);
  if (!match) throw new Error("df 输出格式无法识别");
  const total = number(match[2]) * 1024;
  return { total, used: number(match[3]) * 1024, available: number(match[4]) * 1024, mount: match[6] ?? "/" };
}

export function appendHistory(history: SamplePoint[], sample: ResourceSample, limit = 60): SamplePoint[] {
  const point: SamplePoint = {
    index: (history.at(-1)?.index ?? -1) + 1,
    cpu: sample.cpu.total,
    user: sample.cpu.user,
    system: sample.cpu.system,
    memory: sample.memory.total ? sample.memory.used / sample.memory.total * 100 : 0,
    disk: sample.diskRate,
    received: sample.networkRate.received,
    sent: sample.networkRate.sent,
  };
  return [...history, point].slice(-limit);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[index]}`;
}

export const formatRate = (bytes: number): string => `${formatBytes(bytes)}/s`;
export const formatPercent = (value: number): string => `${value.toFixed(1)}%`;
