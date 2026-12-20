import process from "process";
import type { ResponseHeader } from "./model";
import { createResponseSnapshot } from "./response";
import type { PreparedRequest } from "./request";

export type CurlExit = {
  code?: number | null;
  signal?: string | null;
  error?: string | null;
  errorCode?: string | null;
};

export type CurlChild = {
  on(event: "stdout" | "stderr", handler: (text: string) => void): CurlChild;
  on(event: "exit", handler: (result: CurlExit) => void): CurlChild;
  write(text: string): void;
  end(): void;
  kill(): void;
};

export type CurlSpawn = (
  command: string,
  args: string[],
  options: { stdin: "pipe" | "null"; timeoutMs: number },
) => CurlChild;

export type CurlOptions = {
  timeoutMs: number;
  signal?: AbortSignal;
  spawn?: CurlSpawn;
};

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function number(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function headersFrom(value: unknown): ResponseHeader[] {
  return Object.entries(object(value)).flatMap(([key, entry]) => {
    if (Array.isArray(entry)) return entry.map((value) => ({ key, value: String(value) }));
    return [{ key, value: String(entry) }];
  });
}

function reason(status: number): string {
  const reasons: Record<number, string> = {
    200: "OK", 201: "Created", 202: "Accepted", 204: "No Content",
    301: "Moved Permanently", 302: "Found", 304: "Not Modified",
    400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found",
    405: "Method Not Allowed", 409: "Conflict", 422: "Unprocessable Entity",
    429: "Too Many Requests", 500: "Internal Server Error", 502: "Bad Gateway",
    503: "Service Unavailable", 504: "Gateway Timeout",
  };
  return reasons[status] ?? "";
}

function curlArguments(prepared: PreparedRequest, token: string, timeoutMs: number): { args: string[]; stdin: string | null } {
  const args = [
    "--silent", "--show-error", "--location", "--compressed", "--globoff",
    "--proto", "=http,https", "--proto-redir", "=http,https",
    "--request", prepared.method,
    "--max-time", String(timeoutMs / 1000),
    "--write-out", `\\n${token}%{header_json}\\n${token}%{json}`,
  ];
  if (prepared.method === "HEAD") args.push("--head");
  for (const [key, value] of prepared.headers) args.push("--header", `${key}: ${value}`);

  let stdin: string | null = null;
  if (prepared.body instanceof FormData) {
    prepared.body.forEach((value, key) => {
      if (typeof value !== "string") throw new Error("当前版本的 multipart 仅支持文本字段。");
      // form-string 不会把 @path 当成文件，避免意外读取本机文件。
      args.push("--form-string", `${key}=${value}`);
    });
  } else if (prepared.body instanceof URLSearchParams) {
    stdin = prepared.body.toString();
    args.push("--data-binary", "@-");
  } else if (typeof prepared.body === "string") {
    stdin = prepared.body;
    args.push("--data-binary", "@-");
  } else if (prepared.body !== null) {
    throw new Error("curl 传输不支持这种请求体。");
  }
  args.push("--url", prepared.url);
  return { args, stdin };
}

function timeoutMessage(timeoutMs: number): string {
  return `请求超过 ${Number((timeoutMs / 1000).toFixed(3))} 秒，已自动取消。`;
}

/** 当前 Navop 正式版没有任意 HTTP 权限；用明确授权的 curl 进程完成同一请求。 */
export async function executeCurlRequest(prepared: PreparedRequest, options: CurlOptions): Promise<ReturnType<typeof createResponseSnapshot>> {
  if (options.signal?.aborted) throw new Error("请求已取消。");
  const token = `__navop_api_client_${crypto.randomUUID()}__`;
  const { args, stdin } = curlArguments(prepared, token, options.timeoutMs);
  const spawn = options.spawn ?? ((command: string, args: string[], spawnOptions: { stdin: "pipe" | "null"; timeoutMs: number }) => process.spawn(command, args, spawnOptions));

  return await new Promise((resolve, reject) => {
    let child: CurlChild;
    try {
      child = spawn("curl", args, { stdin: stdin === null ? "null" : "pipe", timeoutMs: options.timeoutMs + 1000 });
    } catch (error) {
      reject(new Error(`无法启动 curl：${error instanceof Error ? error.message : String(error)}`));
      return;
    }
    let stdout = "";
    let stderr = "";
    const abort = () => child.kill();
    const cleanup = () => options.signal?.removeEventListener("abort", abort);
    options.signal?.addEventListener("abort", abort, { once: true });
    child.on("stdout", (chunk) => { stdout += chunk; });
    child.on("stderr", (chunk) => { stderr += chunk; });
    child.on("exit", (result) => {
      cleanup();
      if (options.signal?.aborted) {
        reject(new Error("请求已取消。"));
        return;
      }
      if (result.errorCode === "ETIMEDOUT" || result.code === 28) {
        reject(new Error(timeoutMessage(options.timeoutMs)));
        return;
      }
      if (result.code !== 0) {
        reject(new Error(`请求失败：${stderr.trim() || result.error || `curl 退出码 ${result.code ?? result.signal ?? "未知"}`}`));
        return;
      }
      try {
        const delimiter = `\n${token}`;
        const metadataMarker = stdout.lastIndexOf(delimiter);
        const headersMarker = metadataMarker < 0 ? -1 : stdout.lastIndexOf(delimiter, metadataMarker - 1);
        if (headersMarker < 0 || metadataMarker < 0) throw new Error("curl 没有返回完整的响应元数据");
        const rawBody = stdout.slice(0, headersMarker);
        const responseHeaders = headersFrom(JSON.parse(stdout.slice(headersMarker + delimiter.length, metadataMarker)));
        const metadata = object(JSON.parse(stdout.slice(metadataMarker + delimiter.length)));
        const status = number(metadata.response_code);
        const contentType = text(metadata.content_type);
        resolve(createResponseSnapshot({
          status,
          statusText: reason(status),
          timeMs: number(metadata.time_total) * 1000,
          size: Math.round(number(metadata.size_download)),
          url: text(metadata.url_effective) || text(metadata.url) || prepared.url,
          headers: responseHeaders,
          rawBody,
          contentType,
        }));
      } catch (error) {
        reject(new Error(`解析 curl 响应失败：${error instanceof Error ? error.message : String(error)}`));
      }
    });
    if (stdin !== null) {
      child.write(stdin);
      child.end();
    }
  });
}
