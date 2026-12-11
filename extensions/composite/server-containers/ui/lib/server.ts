// 「当前连接」的抽象：面板归属于打开它的那台终端，不提供连接切换。
//
// 宿主打开终端侧栏面板时把当前连接写进 `host.params.context`
// （sessionId / connectionId / connectionKind / label），面板只服务这一台；
// 用户要换服务器，换的是终端本身（连接下一台机器），面板跟着走。
//
// SSH 会话走 `sshExec`（独立调用，stdout/stderr 分开，不污染用户终端）；
// 本地终端走 `exec`（经过用户 shell，输出里可能带命令回显）。
import {
  execInTerminal,
  listTerminals,
  params,
  sshExec,
  type TerminalSession,
} from "./navop";

export type ServerTarget = {
  sessionId: string;
  label: string;
  ssh: boolean;
};

export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  status?: string;
};

/** 宿主注入的面板上下文：面板所挂终端的当前连接。 */
export type PanelConnection = {
  sessionId?: string | null;
  connectionId?: number | string | null;
  connectionKind?: string | null;
  label?: string | null;
};

/** 一次远端命令的默认上限。宿主的 exec 通道在命令退出后 1.5s 内收尾，
 * 所以这里主要防「命令真的卡住」；15s 的旧默认会把慢一点的 docker ps 误判成失败。 */
export const COMMAND_TIMEOUT_MS = 30_000;

/** 日志增量读取的预算：超时保留已拿到的整行，下一轮接着读，不当作错误。 */
export const LOG_COMMAND_TIMEOUT_MS = 15_000;

/** 容器 start/stop/restart 这类动作的上限。 */
export const ACTION_COMMAND_TIMEOUT_MS = 60_000;

/** 面板上下文；只有从终端侧栏打开的面板才有（tab 入口没有“当前连接”）。 */
export function panelConnection(): PanelConnection | null {
  if (params.surface !== "panel") return null;
  const context = params.context as PanelConnection | null | undefined;
  return context ?? null;
}

/**
 * 宿主给这个页面的连接事实（面板、以及面板用 `openApp` 打开的页签都算）。
 *
 * 页签的 `context` 是面板自己带过去的（`openApp({ context })`），所以这里只
 * 校验「有没有连接字段」，不限制 surface——否则页签里的日志工作台认不出机器。
 */
export function hostConnection(): PanelConnection | null {
  const context = params.context as PanelConnection | null | undefined;
  if (!context) return null;
  const hasConnection =
    Boolean(context.sessionId) ||
    (context.connectionId !== null && context.connectionId !== undefined);
  return hasConnection ? context : null;
}

/** 直接用上下文还原目标：页签拿不到会话列表也能定位到那台机器。 */
export function contextTarget(): ServerTarget | null {
  const connection = hostConnection();
  return connection ? targetFromContext(connection) : null;
}

/** 拿不到当前连接时的说明。 */
export function noConnectionHint(): string {
  return params.surface === "panel"
    ? "当前终端还没有连上，连上后点重试即可。"
    : "请从服务器终端的侧栏打开这个面板。";
}

export function toTarget(session: TerminalSession): ServerTarget {
  return {
    sessionId: session.sessionId,
    label: session.host ?? session.title ?? session.sessionId,
    ssh: session.kind === "Ssh",
  };
}

/**
 * 在会话列表里定位面板所属的那台终端。
 *
 * 会话 id 会随 SSH 重连变化（每次注册都是新 id），所以先按 sessionId 精确匹配，
 * 再用 connectionId 找回重连后的同一台机器；本地终端只有 sessionId。
 * 纯函数：宿主数据面不可达时也能单测这条绑定规则。
 */
export function pickSession(
  sessions: TerminalSession[],
  connection: PanelConnection | null,
): TerminalSession | null {
  if (!connection) return null;
  const live = sessions.filter((session) => session.connected);
  if (connection.sessionId) {
    const exact = live.find((session) => session.sessionId === connection.sessionId);
    if (exact) return exact;
  }
  if (connection.connectionId !== null && connection.connectionId !== undefined) {
    return (
      live.find(
        (session) =>
          session.connectionId !== undefined &&
          String(session.connectionId) === String(connection.connectionId),
      ) ?? null
    );
  }
  return null;
}

/**
 * 只用宿主给的连接事实拼出目标：会话列表暂时查不到时的兜底。
 *
 * 面板自己就是“那台终端上的面板”，宿主已经把 sessionId/kind/label 写进上下文，
 * 数据面短暂不可用不该让整个面板变成不可用。
 */
export function targetFromContext(connection: PanelConnection): ServerTarget | null {
  if (!connection.sessionId) return null;
  const ssh = connection.connectionKind !== "Local";
  return {
    sessionId: connection.sessionId,
    label: connection.label ?? (ssh ? "当前服务器" : "本地终端"),
    ssh,
  };
}

/** 老宿主 / tab 入口拿不到上下文时的退路：第一个已连接的会话。 */
function firstConnected(sessions: TerminalSession[]): TerminalSession | null {
  return sessions.find((session) => session.connected) ?? null;
}

/** 会话列表的等待上限：宿主数据面不通时不让页面永远卡在 loading。 */
const TERMINAL_LIST_TIMEOUT_MS = 3_000;

/** `Terminal.list` 偶尔长期不返回（面板/页签切 surface 时），加一道兜底。 */
async function listTerminalsWithDeadline(): Promise<TerminalSession[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      listTerminals(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Terminal.list timed out")),
          TERMINAL_LIST_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 面板绑定的当前连接：宿主打开面板时所在的那台终端。 */
export async function currentServerTarget(): Promise<ServerTarget | null> {
  const connection = panelConnection();
  let sessions: TerminalSession[];
  try {
    sessions = await listTerminalsWithDeadline();
  } catch {
    // 数据面不可达（宿主未挂载 terminal UI set）时只能用上下文兜底。
    return connection ? targetFromContext(connection) : null;
  }
  const session = connection ? pickSession(sessions, connection) : firstConnected(sessions);
  return session ? toTarget(session) : null;
}

/** 单引号包裹 + 内部转义：路径/关键字不会被 shell 当成命令注入。 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export type RunCommandOptions = {
  timeoutMs?: number;
  /**
   * 超时不算失败：保留已拿到的输出，状态标成 `timed_out`。
   * 日志这类「读多少算多少」的命令用它，避免一次慢读把整段日志变成错误。
   */
  allowPartial?: boolean;
};

export async function runServerCommand(
  target: ServerTarget,
  command: string,
  options: number | RunCommandOptions = {},
): Promise<CommandResult> {
  const { timeoutMs = COMMAND_TIMEOUT_MS, allowPartial = false } =
    typeof options === "number" ? { timeoutMs: options } : options;
  if (target.ssh) {
    const result = await sshExec({ sessionId: target.sessionId, command, timeoutMs });
    if (result.timedOut && !allowPartial) {
      throw new Error(`命令超时（${timeoutMs}ms）：${command}`);
    }
    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      status: result.timedOut ? "timed_out" : result.status,
    };
  }
  const result = await execInTerminal({ sessionId: target.sessionId, command, timeoutMs });
  if (result.completion === "timed_out" && !allowPartial) {
    throw new Error(`命令超时（${timeoutMs}ms）：${command}`);
  }
  return {
    stdout: result.output,
    stderr: "",
    exitCode: result.exitCode,
    status: result.completion === "timed_out" ? "timed_out" : undefined,
  };
}

/** 命令失败时给出可读原因。宿主的 SSH 通道正常结束时 exitCode 也可能
 * 是 null（远端未上报退出码），不能把 stdout 当成错误展示。 */
export function commandFailure(result: CommandResult, fallback: string): string | null {
  if (result.status === "failed" || result.status === "cancelled") {
    return result.stderr.trim() || result.stdout.trim() || fallback;
  }
  // null = 没有退出码，不等于失败；只有明确的非零退出码才拒绝解析输出。
  if (result.exitCode === null || result.exitCode === 0) return null;
  const detail = result.stderr.trim() || result.stdout.trim();
  return detail.length > 0 ? detail : `${fallback}（exit ${result.exitCode}）`;
}

export function nowClock(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
}
