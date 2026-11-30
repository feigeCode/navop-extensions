import { expect, test } from "nsh/test";
import type { HostsIo } from "./io";
import { saveHosts } from "./io";

function fixture(): HostsIo & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async assertRegular(path) { calls.push(`stat:${path}`); },
    async readText(path) { calls.push(`read:${path}`); return "127.0.0.1 localhost\n"; },
    async writeAtomic(path, body) { calls.push(`stat:${path}`); calls.push(`write:${path}:${body}`); },
  };
}

test("保存前复核宿主文件，再原子替换", async () => {
  const io = fixture();
  const document = {
    lines: [{ kind: "entry" as const, raw: "127.0.0.1 localhost", enabled: false, ip: "127.0.0.1", names: ["localhost"], comment: "", touched: true }],
    eol: "\n" as const,
    trailingNewline: true,
  };
  await saveHosts("/tmp/hosts", "127.0.0.1 localhost\n", document, io);
  expect(io.calls).toEqual(["read:/tmp/hosts", "stat:/tmp/hosts", "write:/tmp/hosts:# 127.0.0.1 localhost\n"]);
});

test("宿主文件加载后被修改时拒绝覆盖", async () => {
  const io = fixture();
  io.readText = async () => "127.0.0.1 changed.example\n";
  let message = "";
  try {
    await saveHosts("/tmp/hosts", "127.0.0.1 localhost\n", { lines: [], eol: "\n", trailingNewline: true }, io);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain("重新读取");
  expect(io.calls.some((call) => call.startsWith("write:"))).toBe(false);
});
