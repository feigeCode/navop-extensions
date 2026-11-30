import { lstat, readFile, rename, unlink, writeFile } from "fs/promises";
import { randomUUID } from "crypto";
import { composeHosts } from "./model";
import type { HostDocument } from "./model";

export type HostsIo = {
  assertRegular: (path: string) => Promise<void>;
  readText: (path: string) => Promise<string>;
  writeAtomic: (path: string, body: string) => Promise<void>;
};

function parentPath(path: string): string {
  const windows = path.includes("\\");
  const separator = windows ? "\\" : "/";
  const at = path.lastIndexOf(separator);
  return at < 0 ? "." : path.slice(0, at) || separator;
}

const realIo: HostsIo = {
  async assertRegular(path) {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error("为避免写到其他文件，hosts 不能是符号链接；请备份后改用普通文件。");
    if (!stat.isFile()) throw new Error("hosts 路径不是普通文件，已停止保存。");
  },
  async readText(path) {
    return String(await readFile(path, "utf8"));
  },
  async writeAtomic(path, body) {
    await this.assertRegular(path);
    const temp = `${parentPath(path)}${path.includes("\\") ? "\\" : "/"}.navop-hosts-${randomUUID()}.tmp`;
    try {
      await writeFile(temp, body);
      await rename(temp, path);
    } catch (error) {
      try { await unlink(temp); } catch { /* 文件可能已经被 rename 或从未创建。 */ }
      throw error;
    }
  },
};

/** 保存前复核外部改动，随后通过同目录临时文件原子替换。 */
export async function saveHosts(
  path: string,
  expected: string,
  document: HostDocument,
  io: HostsIo = realIo,
): Promise<void> {
  const current = await io.readText(path);
  if (current !== expected) throw new Error("hosts 在本次读取后被其他程序修改；为避免覆盖，请重新读取后再应用修改。");
  await io.writeAtomic(path, composeHosts(document));
}
