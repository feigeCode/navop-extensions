// 容器日志的增量读取。
//
// 「实时」用 docker 自己带的 `--timestamps` 做游标：首帧取尾部 N 行，之后
// 每次只取「上次最后一行时间戳之后」的新行——不依赖远端时钟，也不因为本机
// 与服务器时差漏行。`--since` 的边界是包含的，合并时按原文丢掉重复的首行。
import { signal } from "nsh";
import { errorMessage } from "./format";
import { commandFailure, runServerCommand, shellQuote, type ServerTarget } from "./server";

export type LogLine = {
  /** docker 的时间戳（RFC3339Nano）；没有前缀的行（docker 自己的报错）为空串。 */
  ts: string;
  /** 去掉时间戳之后的正文。 */
  text: string;
  /** 原始行，用来去重。 */
  raw: string;
};

/** 首帧拉取的尾部行数。 */
export const LOG_TAIL_LINES = 200;
/** 界面上保留的最大行数：长时间跟随也不吃满内存。 */
export const LOG_BUFFER_LIMIT = 5000;
/** 跟随刷新的间隔。 */
export const LOG_FOLLOW_MS = 1500;
/** 日志面板默认高度、拖拽下限与上限（像素）。 */
export const LOG_PANEL_HEIGHT = 240;
export const LOG_PANEL_MIN_HEIGHT = 140;
export const LOG_PANEL_MAX_HEIGHT = 900;

/** 把拖拽出来的高度夹进可读区间：面板不塌成一条，也不把容器列表挤没。 */
export function clampLogPanelHeight(height: number): number {
  if (!Number.isFinite(height)) return LOG_PANEL_HEIGHT;
  return Math.min(LOG_PANEL_MAX_HEIGHT, Math.max(LOG_PANEL_MIN_HEIGHT, Math.round(height)));
}

const TS_PREFIX = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s(.*)$/;

/** 把 `docker logs --timestamps` 的输出拆成「时间戳 + 正文」。 */
export function parseLogLines(stdout: string): LogLine[] {
  const lines: LogLine[] = [];
  for (const raw of stdout.split("\n")) {
    if (raw.length === 0) continue;
    const matched = TS_PREFIX.exec(raw);
    lines.push(
      matched
        ? { ts: matched[1] ?? "", text: matched[2] ?? "", raw }
        : { ts: "", text: raw, raw },
    );
  }
  return lines;
}

/** 首帧：末尾 N 行，带时间戳（后续增量要用它当游标）。 */
export function logTailCommand(containerId: string, tail: number = LOG_TAIL_LINES): string {
  return `docker logs --timestamps --tail ${tail} ${shellQuote(containerId)} 2>&1`;
}

/** 增量：只要 `since` 之后的新行。 */
export function logSinceCommand(containerId: string, since: string): string {
  return `docker logs --timestamps --since ${shellQuote(since)} ${shellQuote(containerId)} 2>&1`;
}

/** 最后一行的时间戳，也就是下一次增量的游标。 */
export function lastTimestamp(lines: LogLine[]): string {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line && line.ts.length > 0) return line.ts;
  }
  return "";
}

/**
 * 合并新批次：`--since` 会把游标那一行再吐一次，按原文去掉重复的首行；
 * 超过上限时从头部丢弃最旧的行。
 */
export function mergeLogLines(
  previous: LogLine[],
  incoming: LogLine[],
  limit: number = LOG_BUFFER_LIMIT,
): LogLine[] {
  const fresh = incoming.slice();
  const last = previous[previous.length - 1];
  const first = fresh[0];
  if (last && first && first.raw === last.raw && first.ts === last.ts) fresh.shift();
  const merged = previous.concat(fresh);
  return merged.length > limit ? merged.slice(merged.length - limit) : merged;
}

/**
 * 本地终端会把命令本身回显进输出（`exec` 走用户 shell）；跟随轮询时这些回显
 * 不该被当成日志行反复追加。带时间戳的行一定是容器真正的日志。
 */
export function isCommandEcho(line: LogLine): boolean {
  return line.ts.length === 0 && line.raw.includes("docker logs --timestamps");
}

/** 关键字过滤（大小写不敏感），用于页签里的搜索。 */
export function filterLogLines(
  lines: LogLine[],
  needle: string,
  options: { regex?: boolean; caseSensitive?: boolean } = {},
): LogLine[] {
  const trimmed = needle.trim();
  if (trimmed.length === 0) return lines;
  if (options.regex) {
    // 写了一半的正则在输入过程中必然不合法：当作没有匹配，不抛、不吞掉正文。
    const pattern = compileFilterPattern(trimmed, options.caseSensitive ?? false);
    if (pattern === null) return [];
    return lines.filter((line) => pattern.test(line.text));
  }
  const query = options.caseSensitive ? trimmed : trimmed.toLowerCase();
  return lines.filter((line) =>
    options.caseSensitive
      ? line.text.includes(query)
      : line.text.toLowerCase().includes(query),
  );
}

/** 正则过滤用的编译结果；非法时返回 `null`（调用方按「无匹配」处理）。 */
function compileFilterPattern(needle: string, caseSensitive: boolean): RegExp | null {
  try {
    return new RegExp(needle, caseSensitive ? "" : "i");
  } catch {
    return null;
  }
}

/**
 * 跟随器：首帧 + 增量 + 暂停/继续，面板和页签共用。
 *
 * 组件用 `start(() => ({server, containerId}))` 交给它轮询，组件卸载/关日志时
 * `stop()`。`following` 关掉只表示「界面不再自动滚到底」：新行照收，数量记在
 * `pending` 里，点「回到最新」清零并补一轮。
 */
export function createLogTail(options: { tail?: number; intervalMs?: number } = {}) {
  const tail = options.tail ?? LOG_TAIL_LINES;
  const intervalMs = options.intervalMs ?? LOG_FOLLOW_MS;
  const lines = signal<LogLine[]>([]);
  const following = signal(true);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const pending = signal(0);
  let cursor = "";
  let seq = 0;
  let busy = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function reset() {
    stop();
    lines.set([]);
    error.set(null);
    pending.set(0);
    loading.set(false);
    cursor = "";
    seq += 1;
    busy = false;
  }

  async function pull(server: ServerTarget | null, containerId: string | null) {
    if (!server || !containerId || busy) return;
    busy = true;
    const mine = ++seq;
    if (lines().length === 0) loading.set(true);
    try {
      const command = cursor ? logSinceCommand(containerId, cursor) : logTailCommand(containerId, tail);
      const result = await runServerCommand(server, command);
      if (mine !== seq) return;
      const failure = commandFailure(result, "docker logs 失败");
      if (failure !== null) {
        error.set(failure);
        return;
      }
      const incoming = parseLogLines(result.stdout).filter((line) => !isCommandEcho(line));
      const merged = mergeLogLines(lines(), incoming);
      const added = merged.length - lines().length;
      cursor = lastTimestamp(merged) || cursor;
      lines.set(merged);
      error.set(null);
      if (!following() && added > 0) pending.set(pending() + added);
    } catch (failure) {
      if (mine === seq) error.set(errorMessage(failure));
    } finally {
      if (mine === seq) {
        loading.set(false);
        busy = false;
      }
    }
  }

  function start(source: () => { server: ServerTarget | null; containerId: string | null }) {
    stop();
    timer = setInterval(() => {
      const now = source();
      void pull(now.server, now.containerId);
    }, intervalMs);
  }

  /** 暂停/继续：继续时把新行数清零并立刻补一次。 */
  function setFollowing(
    next: boolean,
    source?: () => { server: ServerTarget | null; containerId: string | null },
  ) {
    following.set(next);
    pending.set(0);
    if (next && source) {
      const now = source();
      void pull(now.server, now.containerId);
    }
  }

  return { lines, following, loading, error, pending, pull, reset, start, stop, setFollowing };
}

/** 跟随器的类型：页面与页签之间传它的实例。 */
export type LogTail = ReturnType<typeof createLogTail>;

/** `2026-11-30T02:13:45.123456789Z` → `02:13:45`：秒级够了，日期只占宽。 */
export function shortTime(timestamp: string): string {
  const matched = /T(\d{2}:\d{2}:\d{2})/.exec(timestamp);
  return matched?.[1] ?? timestamp;
}

/** 日志正文的纯文本：时间戳按需拼在行首，编辑器（只读）直接吃这个字符串。 */
export function renderLogText(lines: LogLine[], showTimestamps: boolean): string {
  return lines
    .map((line) => (showTimestamps && line.ts.length > 0 ? `${shortTime(line.ts)} ${line.text}` : line.text))
    .join("\n");
}
