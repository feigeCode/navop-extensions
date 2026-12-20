import type { ResponseHeader, ResponseSnapshot } from "./model";

const MAX_RENDERED_BODY_CHARS = 1_000_000;

export function createResponseSnapshot(input: {
  status: number;
  statusText?: string;
  timeMs: number;
  size: number;
  url: string;
  headers: ResponseHeader[];
  cookies?: string[];
  rawBody: string;
  contentType?: string;
}): ResponseSnapshot {
  const truncated = input.rawBody.length > MAX_RENDERED_BODY_CHARS;
  const rawBody = truncated ? input.rawBody.slice(0, MAX_RENDERED_BODY_CHARS) : input.rawBody;
  const isJson = (input.contentType ?? "").toLowerCase().includes("json");
  let body = rawBody;
  if (isJson && !truncated && rawBody.trim()) {
    try {
      body = JSON.stringify(JSON.parse(rawBody), null, 2);
    } catch {
      // 非合法 JSON 仍按原文显示，传输本身已经成功。
    }
  }
  return {
    status: input.status,
    statusText: input.statusText ?? "",
    timeMs: Math.max(0, Math.round(input.timeMs)),
    size: input.size,
    url: input.url,
    headers: input.headers,
    cookies: input.cookies ?? input.headers.filter((header) => header.key.toLowerCase() === "set-cookie").map((header) => header.value),
    rawBody,
    body,
    isJson,
    truncated,
  };
}
