// 容器日志的增量读取。
//
// 「实时」用 docker 自己带的 `--timestamps` 做游标：首帧取尾部 N 行，之后
// 每次只取「上次最后一行时间戳之后」的新行——不依赖远端时钟，也不因为本机
// 与服务器时差漏行。`--since` 的边界是包含的，合并时按原文丢掉重复的首行。
import { signal } from "nsh";
import { errorMessage } from "./format";
import {
  pollSshCommand,
  readSshCommand,
  sshExec,
  cancelSshCommand,
} from "./navop";
import {
  commandFailure,
  LOG_COMMAND_TIMEOUT_MS,
  runServerCommand,
  shellQuote,
  type ServerTarget,
} from "./server";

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
/** 轮询跟随的间隔（兜底路径）。 */
export const LOG_FOLLOW_MS = 1500;
/** 流式跟随时读取新输出的间隔。 */
export const LOG_STREAM_POLL_MS = 600;
/** 一次时间段查询最多回填的行数。 */
export const LOG_RANGE_LIMIT = 2000;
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

/** 流式跟随：尾部 N 行之后继续跟。 */
export function logFollowCommand(containerId: string, tail: number = LOG_TAIL_LINES): string {
  return `docker logs --timestamps --follow --tail ${tail} ${shellQuote(containerId)} 2>&1`;
}

/** 时间段查询：只取 [since, until] 之间的行，末尾截断到可读行数。 */
export function logRangeCommand(
  containerId: string,
  since: string,
  until: string,
  limit: number = LOG_RANGE_LIMIT,
): string {
  const sinceArg = since.length > 0 ? `--since ${shellQuote(since)} ` : "";
  const untilArg = until.length > 0 ? `--until ${shellQuote(until)} ` : "";
  return `docker logs --timestamps ${sinceArg}${untilArg}${shellQuote(containerId)} 2>&1 | tail -n ${limit}`;
}

/**
 * 把用户填的时间转成 docker 能接受的形式（`YYYY-MM-DD HH:mm[:ss]`）。
 *
 * docker 对不带时区的时间按守护进程所在时区解释，正好是用户看到服务器
 * 时间的直觉。空串表示不设边界，返回 `""`；格式不对返回 `null`。
 */
export function normalizeRangeInput(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  const matched = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!matched) return null;
  return `${matched[1]}T${matched[2]}:${matched[3]}:${matched[4] ?? "00"}`;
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

/** 一次流式跟随的状态：后台 `docker logs -f` 的 commandId 与读取游标。 */
type LogStreamState = {
  server: ServerTarget;
  containerId: string;
  commandId: string;
  offset: number;
  /** 上一次读到的半行。 */
  carry: string;
  timer: ReturnType<typeof setTimeout> | null;
};

/**
 * 跟随器：首帧 + 实时跟随 + 暂停/继续 + 时间段查询，面板和页签共用。
 *
 * SSH 会话优先用流式：`docker logs -f` 挂在宿主后台命令上，每 600ms 按绝对
 * 偏移读新增输出——真正的实时，也不会因为一次读取慢就被判成「命令超时」。
 * 本地终端、或宿主不支持后台命令时，退回「按时间戳游标轮询」。
 * 流意外结束（容器停止/重启）时同样退回轮询，不打断用户。
 */
export function createLogTail(options: { tail?: number; intervalMs?: number } = {}) {
  const tail = options.tail ?? LOG_TAIL_LINES;
  const intervalMs = options.intervalMs ?? LOG_FOLLOW_MS;
  const lines = signal<LogLine[]>([]);
  const following = signal(true);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const pending = signal(0);
  /** 正在流式跟随；`false` 表示轮询兜底。 */
  const streaming = signal(false);
  /** 时间段查询的结果视图；`null` 表示实时视图。 */
  const range = signal<{ since: string; until: string } | null>(null);
  let cursor = "";
  let seq = 0;
  let busy = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stream: LogStreamState | null = null;

  function stopPolling() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function stopStream() {
    const current = stream;
    stream = null;
    streaming.set(false);
    if (current === null) return;
    if (current.timer !== null) clearTimeout(current.timer);
    // 跟到一半关掉面板：通知远端停掉 `docker logs -f`，不留孤儿进程。
    void cancelSshCommand({ commandId: current.commandId, signal: "sigterm" }).catch(() => {});
  }

  function stop() {
    seq += 1;
    stopPolling();
    stopStream();
  }

  function reset() {
    stop();
    lines.set([]);
    error.set(null);
    pending.set(0);
    loading.set(false);
    range.set(null);
    cursor = "";
    seq += 1;
    busy = false;
  }

  /** 追加一批完整的行；界面暂停跟随时只累计 pending。 */
  function appendLines(incoming: LogLine[]) {
    if (incoming.length === 0) return;
    const before = lines();
    const last = before[before.length - 1];
    const head = incoming[0];
    const fresh = last && head && head.raw === last.raw && head.ts === last.ts
      ? incoming.slice(1)
      : incoming;
    if (fresh.length === 0) return;
    const merged = mergeLogLines(before, fresh);
    const dropped = Math.max(0, before.length + fresh.length - merged.length);
    const added = fresh.length - dropped;
    lines.set(merged);
    cursor = lastTimestamp(merged) || cursor;
    if (!following() && added > 0) pending.set(pending() + added);
    error.set(null);
  }

  /** 流式读取到的字节可能停在半行：只有完整的行进缓冲。 */
  function consumeStreamChunk(chunk: string) {
    const current = stream;
    if (current === null) return;
    const text = current.carry + chunk;
    const cut = text.lastIndexOf("\n");
    if (cut < 0) {
      current.carry = text;
      return;
    }
    current.carry = text.slice(cut + 1);
    appendLines(parseLogLines(text.slice(0, cut + 1)).filter((line) => !isCommandEcho(line)));
  }

  function flushStreamCarry() {
    const current = stream;
    if (current === null) return;
    const rest = current.carry;
    current.carry = "";
    if (rest.length > 0) {
      appendLines(parseLogLines(`${rest}\n`).filter((line) => !isCommandEcho(line)));
    }
  }

  function startPolling(server: ServerTarget, containerId: string) {
    stopPolling();
    timer = setInterval(() => {
      if (stream !== null) return;
      void pull(server, containerId);
    }, intervalMs);
  }

  /** 流结束（容器停止/重启，或远端断开）：收尾后交给轮询继续跟。 */
  function finishStream(current: LogStreamState, mine: number) {
    if (stream !== current) return;
    stopStream();
    if (mine === seq) startPolling(current.server, current.containerId);
  }

  async function pollStream(mine: number) {
    const current = stream;
    if (current === null || mine !== seq) return;
    try {
      const read = await readSshCommand({
        commandId: current.commandId,
        stdoutOffset: current.offset,
      });
      if (stream !== current || mine !== seq) return;
      current.offset = read.nextStdoutOffset;
      consumeStreamChunk(read.stdout);
      if (read.stdoutDiscardedBytes > 0) {
        error.set("日志刷新太快，宿主缓冲已丢弃部分旧行");
      }
      const poll = await pollSshCommand({ commandId: current.commandId });
      if (stream !== current || mine !== seq) return;
      if (poll.status !== "running") {
        flushStreamCarry();
        finishStream(current, mine);
        return;
      }
    } catch {
      if (stream === current && mine === seq) {
        flushStreamCarry();
        finishStream(current, mine);
      }
      return;
    }
    current.timer = setTimeout(() => void pollStream(mine), LOG_STREAM_POLL_MS);
  }

  async function beginStream(server: ServerTarget, containerId: string) {
    stop();
    const mine = ++seq;
    streaming.set(true);
    if (lines().length === 0) loading.set(true);
    try {
      const started = await sshExec({
        sessionId: server.sessionId,
        command: logFollowCommand(containerId, tail),
        mode: "background",
        timeoutMs: 0,
      });
      if (mine !== seq) {
        if (started.commandId) {
          void cancelSshCommand({ commandId: started.commandId }).catch(() => {});
        }
        return;
      }
      if (!started.commandId) throw new Error("宿主没有返回后台日志命令的 commandId");
      stream = {
        server,
        containerId,
        commandId: started.commandId,
        offset: 0,
        carry: "",
        timer: null,
      };
      loading.set(false);
      void pollStream(mine);
    } catch {
      // 老宿主没有后台命令（或建流失败）：退回轮询，日志照常能看。
      if (mine !== seq) return;
      stopStream();
      loading.set(false);
      startPolling(server, containerId);
    }
  }

  async function pull(server: ServerTarget | null, containerId: string | null) {
    if (!server || !containerId) return;
    if (stream !== null) {
      // 刷新 = 重连流（新游标从尾部 N 行开始，不重复堆积旧行）。
      await beginStream(server, containerId);
      return;
    }
    if (busy) return;
    busy = true;
    const mine = seq;
    if (lines().length === 0) loading.set(true);
    try {
      const command = cursor ? logSinceCommand(containerId, cursor) : logTailCommand(containerId, tail);
      const result = await runServerCommand(server, command, {
        timeoutMs: LOG_COMMAND_TIMEOUT_MS,
        allowPartial: true,
      });
      if (mine !== seq) return;
      const failure = commandFailure(result, "docker logs 失败");
      if (failure !== null) {
        error.set(failure);
        return;
      }
      appendLines(parseLogLines(result.stdout).filter((line) => !isCommandEcho(line)));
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
    const now = source();
    if (!now.server || !now.containerId) return;
    if (now.server.ssh) {
      void beginStream(now.server, now.containerId);
      return;
    }
    startPolling(now.server, now.containerId);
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

  /** 时间段查询：整段时间单独拉一次，结果当静态视图看（不跟随）。 */
  async function loadRange(server: ServerTarget, containerId: string, since: string, until: string) {
    stop();
    const mine = ++seq;
    range.set({ since, until });
    loading.set(true);
    error.set(null);
    try {
      const result = await runServerCommand(server, logRangeCommand(containerId, since, until), {
        timeoutMs: LOG_COMMAND_TIMEOUT_MS,
        allowPartial: true,
      });
      if (mine !== seq) return;
      const failure = commandFailure(result, "docker logs 失败");
      if (failure !== null) {
        error.set(failure);
        return;
      }
      const parsed = parseLogLines(result.stdout).filter((line) => !isCommandEcho(line));
      lines.set(parsed.slice(-LOG_BUFFER_LIMIT));
      following.set(false);
      pending.set(0);
    } catch (failure) {
      if (mine === seq) error.set(errorMessage(failure));
    } finally {
      if (mine === seq) loading.set(false);
    }
  }

  /** 清空当前视图；实时跟随不停，新行照常进来。 */
  function clear() {
    lines.set([]);
    pending.set(0);
    error.set(null);
    cursor = "";
    if (stream !== null) stream.carry = "";
  }

  /** 从时间段视图回到实时跟随。 */
  function backToLive(server: ServerTarget | null, containerId: string | null) {
    range.set(null);
    following.set(true);
    if (server && containerId) void pull(server, containerId);
  }

  return {
    lines,
    following,
    loading,
    error,
    pending,
    streaming,
    range,
    pull,
    reset,
    start,
    stop,
    setFollowing,
    loadRange,
    clear,
    backToLive,
  };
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
