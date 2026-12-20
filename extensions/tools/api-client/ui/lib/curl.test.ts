import { expect, test } from "nsh/test";
import { createDraft, keyValue } from "./model";
import { prepareRequest } from "./request";
import { executeCurlRequest, type CurlChild, type CurlSpawn } from "./curl";

type Mode = "success" | "failure" | "pending";

function fakeCurl(mode: Mode, rawBody = '{"ok":true}') {
  let args: string[] = [];
  let stdin = "";
  let killed = false;
  const spawn: CurlSpawn = (_command, nextArgs) => {
    args = nextArgs;
    const handlers = new Map<string, (value: never) => void>();
    let settled = false;
    const emit = (result: { code?: number; signal?: string }) => {
      if (settled) return;
      settled = true;
      if (mode === "failure") {
        (handlers.get("stderr") as ((text: string) => void) | undefined)?.("Could not resolve host");
      } else if (mode === "success") {
        const writeOut = args[args.indexOf("--write-out") + 1];
        const token = writeOut.split("%{header_json}")[0].slice(2);
        const headers = {
          "content-type": ["application/json"],
          "x-test": ["one", "two"],
          "set-cookie": ["a=1", "b=2"],
        };
        const metadata = JSON.stringify({
          response_code: 201,
          time_total: 0.012,
          size_download: Buffer.byteLength(rawBody),
          url_effective: "https://api.test/users?page=2",
          content_type: rawBody.startsWith("{") ? "application/json" : "text/plain",
        });
        (handlers.get("stdout") as ((text: string) => void) | undefined)?.(`${rawBody}\n${token}${JSON.stringify(headers)}\n${token}${metadata}`);
      }
      (handlers.get("exit") as ((result: unknown) => void) | undefined)?.(result);
    };
    const child: CurlChild = {
      on(event: "stdout" | "stderr" | "exit", handler: (value: never) => void): CurlChild {
        handlers.set(event, handler);
        if (event === "exit") queueMicrotask(() => emit(mode === "failure" ? { code: 6 } : { code: 0 }));
        return child;
      },
      write(text: string) { stdin += text; },
      end() {},
      kill() {
        killed = true;
        queueMicrotask(() => emit({ signal: "SIGTERM" }));
      },
    };
    return child;
  };
  return { spawn, args: () => args, stdin: () => stdin, killed: () => killed };
}

test("curl 传输发送请求体并解析响应、Headers、Cookies 和耗时", async () => {
  const draft = {
    ...createDraft(),
    method: "POST" as const,
    url: "https://api.test/users",
    params: [keyValue("page", "2")],
    headers: [keyValue("X-Trace", "trace-1")],
    auth: { ...createDraft().auth, type: "bearer" as const, token: "secret" },
    bodyType: "raw" as const,
    rawBody: '{"ok":true}',
  };
  const fake = fakeCurl("success");
  const result = await executeCurlRequest(prepareRequest(draft), { timeoutMs: 30_000, spawn: fake.spawn });
  expect(result.status).toBe(201);
  expect(result.statusText).toBe("Created");
  expect(result.timeMs).toBe(12);
  expect(result.body).toContain('\n  "ok": true');
  expect(result.cookies).toEqual(["a=1", "b=2"]);
  expect(result.headers).toHaveLength(5);
  expect(fake.args()).toContain("https://api.test/users?page=2");
  expect(fake.args()).toContain("X-Trace: trace-1");
  expect(fake.args()).toContain("Authorization: Bearer secret");
  expect(fake.stdin()).toBe('{"ok":true}');
});

test("curl multipart 使用 form-string，不把 @ 文本当成文件", async () => {
  const draft = {
    ...createDraft(),
    method: "POST" as const,
    url: "https://api.test/form",
    bodyType: "form-data" as const,
    bodyRows: [keyValue("name", "@not-a-file")],
  };
  const fake = fakeCurl("success", "ok");
  await executeCurlRequest(prepareRequest(draft), { timeoutMs: 30_000, spawn: fake.spawn });
  expect(fake.args()).toContain("--form-string");
  expect(fake.args()).toContain("name=@not-a-file");
  expect(fake.stdin()).toBe("");
});

test("curl 进程失败和外部取消返回稳定错误", async () => {
  const prepared = prepareRequest({ ...createDraft(), url: "https://api.test/down" });
  await expect(executeCurlRequest(prepared, { timeoutMs: 30_000, spawn: fakeCurl("failure").spawn })).rejects.toThrow("Could not resolve host");

  const controller = new AbortController();
  const pendingFake = fakeCurl("pending");
  const pending = executeCurlRequest(prepared, { timeoutMs: 30_000, signal: controller.signal, spawn: pendingFake.spawn });
  controller.abort();
  await expect(pending).rejects.toThrow("请求已取消");
  expect(pendingFake.killed()).toBe(true);
});
