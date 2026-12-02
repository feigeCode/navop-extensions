import { expect, test } from "nsh/test";
import { composeHosts, hostPath, isValidHostEntry, parseHosts, toggleEntry } from "./model";

test("仅暴露宿主可授权的平台路径", () => {
  expect(hostPath("macos")).toBe("/etc/hosts");
  expect(hostPath("linux")).toBe("/etc/hosts");
  expect(hostPath("windows")).toBe("%SYSTEMROOT%\\System32\\drivers\\etc\\hosts");
  expect(hostPath("win32")).toBe("%SYSTEMROOT%\\System32\\drivers\\etc\\hosts");
  expect(() => hostPath("ios")).toThrow("桌面");
});

test("未修改内容逐字保留 CRLF、注释、空行和末尾换行", () => {
  const source = "  # comment\r\n\r\n127.0.0.1 localhost # loopback\r\n# 10.0.0.2 disabled.test\r\n";
  expect(composeHosts(parseHosts(source))).toBe(source);
  expect(composeHosts(parseHosts("127.0.0.1 localhost"))).toBe("127.0.0.1 localhost");
});

test("行内注释不会误当主机名，禁用条目可恢复", () => {
  const document = parseHosts("# 127.0.0.1 api.local api2.local # kept comment\n");
  const entry = document.lines[0];
  expect(entry.kind).toBe("entry");
  if (entry.kind !== "entry") return;
  expect(entry.enabled).toBe(false);
  expect(entry.names).toEqual(["api.local", "api2.local"]);
  expect(entry.comment).toBe("# kept comment");
  const enabled = toggleEntry(entry);
  expect(enabled.enabled).toBe(true);
  expect(composeHosts({ ...document, lines: [enabled] })).toBe("127.0.0.1 api.local api2.local # kept comment\n");
});

test("损坏条目保持原样而不是保存时丢内容", () => {
  const source = "not-an-ip localhost\n127.0.0.1\n# just a comment\n";
  const document = parseHosts(source);
  expect(document.lines.every((line) => line.kind !== "entry")).toBe(true);
  expect(composeHosts(document)).toBe(source);
});

test("IP 与主机名在加入文件前严格校验", () => {
  expect(isValidHostEntry("127.0.0.1", ["localhost", "api.local"])).toBe(true);
  expect(isValidHostEntry("255.255.255.255", ["under_score.local"])).toBe(true);
  expect(isValidHostEntry("256.1.1.1", ["localhost"])).toBe(false);
  expect(isValidHostEntry("1.2.3", ["localhost"])).toBe(false);
  expect(isValidHostEntry("::1", ["localhost"])).toBe(true);
  expect(isValidHostEntry("2001:db8::1", ["api.local"])).toBe(true);
  expect(isValidHostEntry("2001::db8::1", ["api.local"])).toBe(false);
  expect(isValidHostEntry("127.0.0.1", ["bad name"])).toBe(false);
  expect(isValidHostEntry("127.0.0.1", ["bad#name"])).toBe(false);
  expect(isValidHostEntry("127.0.0.1", ["-bad.local"])).toBe(false);
  expect(isValidHostEntry("127.0.0.1", [])).toBe(false);
});
