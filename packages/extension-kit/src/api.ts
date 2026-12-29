// navop.ui / navop.app / navop.terminal / navop.connections 能力面绑定（走 nsh 的 nativeModule）。
//
// - navop.ui（modules: ["ui"]）：弹通知；长任务进度用 navop.job。
// - navop.app（modules: ["app"]）：跨 surface 导航（打开扩展 tab）。
// - navop.terminal（modules: ["terminal"]）：读/写宿主终端会话（Public MCP
//   同一通道）；写入是高权限动作，安装期会提示。
//
// 这三个能力面都是 nativeModule 的同步/异步方法——没有 timeout 参数，
// 超时语义由宿主决定（终端 wait 自带 timeoutMs 长轮询）。

import { host } from "nsh";
import {
  navopNative,
  type TerminalExecResult,
  type TerminalSshCancelResult,
  type TerminalSshExecResult,
  type TerminalSshPollResult,
  type TerminalSshReadResult,
} from "./native";
import type {
  OpenConnectionEditorRequest,
  OpenConnectionEditorResult,
  OpenConnectionRequest,
  OpenConnectionResult,
  OpenConnectionSource,
} from "./connections";

export type {
  TerminalExecResult,
  TerminalSshCancelResult,
  TerminalSshExecResult,
  TerminalSshPollResult,
  TerminalSshReadResult,
  OpenConnectionEditorRequest,
  OpenConnectionEditorResult,
  OpenConnectionRequest,
  OpenConnectionResult,
  OpenConnectionSource,
};

// -- navop.ui --

export type NotifyLevel = "info" | "success" | "warning" | "error";

/** 弹一条宿主通知（右下角，自动消失）。 */
export async function notify(
  title: string,
  message?: string,
  level: NotifyLevel = "info",
): Promise<void> {
  const payload: { level: NotifyLevel; title: string; message?: string } = { level, title };
  if (message !== undefined && message.length > 0) payload.message = message;
  await navopNative().Ui.notify(payload);
}

// -- navop.app --

export type OpenAppOptions = {
  mode?: "reuse" | "new" | "singleton";
  instanceKey?: string;
  /** 目标扩展 id；缺省打开本扩展（页面自己所在 app）。 */
  extensionId?: string;
  /** 打开的初始路由（进目标页面的 host.params.route）。 */
  route?: string;
  /** 附加上下文（进目标页面的 host.params.context）。 */
  context?: Record<string, unknown>;
};

/**
 * 打开一个扩展 app tab（跨 surface 导航）。目标 tab 按
 * (extensionId, route) 复用：已有同键 tab 会收到 navop.app.context。
 */
export async function openApp(options: OpenAppOptions = {}): Promise<void> {
  const payload: OpenAppOptions = {};
  if (options.mode) payload.mode = options.mode;
  if (options.instanceKey !== undefined) payload.instanceKey = options.instanceKey;
  if (options.extensionId) payload.extensionId = options.extensionId;
  if (options.route) payload.route = options.route;
  if (options.context) payload.context = options.context;
  await navopNative().App.open(payload);
}

/**
 * 原地放大当前面板：面板铺满终端内容区，复用同一个页面实例——
 * 不重连、不新开页签；再调一次还原。
 *
 * 只有从侧栏打开的面板（`params.surface === "panel"`）有效，页签里的页面
 * 没有“可放大的容器”，宿主返回 `{ ok: false }`（这里忽略返回值）。
 */
/** 面板原地放大 / 还原，返回**切换后**是否处于放大态（页面据此换图标）。
 * 宿主标题栏上的那个按钮也能切同一个状态，但它不经过页面，页面自己
 * 只在点击这里时同步。 */
export async function maximizePanel(): Promise<boolean> {
  const result = await navopNative().App.maximize();
  return result.maximized;
}

// -- navop.terminal --

export type TerminalSession = {
  sessionId: string;
  connectionId?: number | string | null;
  title: string;
  host?: string;
  /** "Local" | "Ssh" | ...（宿主枚举的 Debug 拼写）。 */
  kind: string;
  connected: boolean;
  cwd?: string | null;
  rows: number;
  cols: number;
};

export type TerminalReadResult = {
  sessionId: string;
  text: string;
  returnedLines: number;
  availableLines: number;
  historySize?: number;
  screenLines: number;
  columns: number;
  altScreen?: boolean;
  displayOffset?: number;
  cursorRow?: number;
  cursorColumn?: number;
};

/** 列出宿主里的终端会话。 */
export async function listTerminals(): Promise<TerminalSession[]> {
  const answer = await navopNative().Terminal.list();
  return ((answer as { sessions?: TerminalSession[] })?.sessions ?? []) as TerminalSession[];
}

/**
 * 读终端的最近文本（scrollback）。`lines` 1..=2000，默认 200；
 * `sessionId` 缺省取第一个已连接的会话。
 */
export async function readTerminal(
  sessionId?: string,
  lines: number = 200,
): Promise<TerminalReadResult> {
  const payload: { sessionId?: string; lines: number } = { lines };
  if (sessionId) payload.sessionId = sessionId;
  return (await navopNative().Terminal.read(payload)) as TerminalReadResult;
}

/**
 * 等终端输出变化（长轮询）。给 `previous` 就等它变；不给就把当前快照当
 * 基线再等（`tail -f` 语义，不会立刻返回）。
 *
 * `changed: false` 表示等满 `timeoutMs` 也没有新输出——不是错误，可以再
 * 次调用续等。返回值与 `readTerminal` 同形，外加 `changed` 标志。
 */
export async function waitTerminal(
  options: {
    sessionId?: string;
    previous?: string;
    lines?: number;
    timeoutMs?: number;
  } = {},
): Promise<TerminalReadResult & { changed: boolean }> {
  const payload: {
    sessionId?: string;
    previous?: string;
    lines: number;
    timeoutMs?: number;
  } = { lines: options.lines ?? 200 };
  if (options.sessionId) payload.sessionId = options.sessionId;
  if (options.previous !== undefined) payload.previous = options.previous;
  if (options.timeoutMs !== undefined) payload.timeoutMs = options.timeoutMs;
  return (await navopNative().Terminal.wait(payload)) as TerminalReadResult & {
    changed: boolean;
  };
}

/**
 * 向终端写输入（等价敲键盘）。`text` 不能为空；写入是高权限动作。
 * 返回写入的字节数。
 */
export async function writeTerminal(
  text: string,
  sessionId?: string,
): Promise<number> {
  const payload: { text: string; sessionId?: string } = { text };
  if (sessionId) payload.sessionId = sessionId;
  const answer = await navopNative().Terminal.write(payload);
  return ((answer as { bytes?: number })?.bytes ?? 0) as number;
}

/**
 * 在一个已经开着的终端里执行命令并等输出。
 *
 * 这条命令走用户的 shell（复用它的 cwd、环境、代理与别名），本地终端和
 * SSH 终端都可以。`submit: false` 只写入不回车；`waitForOutput: false`
 * 只提交不等输出。
 *
 * 要拿结构化 stdout/stderr、或要在远端跑后台任务，用 {@link sshExec}。
 */
export async function execInTerminal(options: {
  command: string;
  sessionId?: string;
  submit?: boolean;
  waitForOutput?: boolean;
  readyTimeoutMs?: number;
  timeoutMs?: number;
}): Promise<TerminalExecResult> {
  return (await navopNative().Terminal.exec(options)) as TerminalExecResult;
}

/**
 * 在 SSH 会话上执行一条命令（独立调用，stdout / stderr 分开）。
 *
 * `mode: "background"` 会立刻返回并带上 `commandId`，之后用
 * {@link pollSshCommand} / {@link readSshCommand} / {@link cancelSshCommand}
 * 跟进；`timeoutMs: 0` 表示不给后台命令设截止时间（长跑跟随用）。
 */
export async function sshExec(options: {
  sessionId: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  mode?: "foreground" | "background";
}): Promise<TerminalSshExecResult> {
  return (await navopNative().Terminal.sshExec(options)) as TerminalSshExecResult;
}

/**
 * 轮询后台命令状态（配合 `sshExec({ mode: "background" })`）。
 */
export async function pollSshCommand(options: {
  commandId: string;
}): Promise<TerminalSshPollResult> {
  return (await navopNative().Terminal.sshPoll(options)) as TerminalSshPollResult;
}

/**
 * 增量读取后台命令输出：回填上次返回的 `nextStdoutOffset` /
 * `nextStderrOffset`，就只会拿到新增内容。
 */
export async function readSshCommand(options: {
  commandId: string;
  stdoutOffset?: number;
  stderrOffset?: number;
  limitBytes?: number;
}): Promise<TerminalSshReadResult> {
  return (await navopNative().Terminal.sshRead(options)) as TerminalSshReadResult;
}

/**
 * 取消后台命令（默认 `sigint`）。
 */
export async function cancelSshCommand(options: {
  commandId: string;
  signal?: "sigint" | "sigterm";
}): Promise<TerminalSshCancelResult> {
  return (await navopNative().Terminal.sshCancel(options)) as TerminalSshCancelResult;
}

// -- navop.connections --

/** 打开已保存连接，或以不写入仓库的草稿发起连接。 */
export async function openConnection(request: OpenConnectionRequest): Promise<OpenConnectionResult> {
  try {
    const connections = navopNative().Connections;
    if (typeof connections?.openConnection === "function") {
      return await connections.openConnection(request);
    }
  } catch (error) {
    if (!missingNativeUiSet(error)) throw error;
  }
  // Headless nsh tests cannot register a native UI set; its host channel mirrors
  // the same method name without changing the production request contract.
  return (await host.call("navop.connections.openConnection", request)) as OpenConnectionResult;
}

/** 打开原生连接表单；创建与保存始终由用户在表单中确认。 */
export async function openConnectionEditor(
  request: OpenConnectionEditorRequest,
): Promise<OpenConnectionEditorResult> {
  try {
    const connections = navopNative().Connections;
    if (typeof connections?.openConnectionEditor === "function") {
      return await connections.openConnectionEditor(request);
    }
  } catch (error) {
    if (!missingNativeUiSet(error)) throw error;
  }
  return (await host.call("navop.connections.openConnectionEditor", request)) as OpenConnectionEditorResult;
}

function missingNativeUiSet(error: unknown): boolean {
  return String((error as { message?: string })?.message ?? error).includes(
    'nativeModule: nothing is registered under "navop"',
  );
}
