import { expect, test } from "nsh/test";
import { decryptText, encryptText } from "./crypto";

test("AES 独立扩展保留认证加密和随机密文", async () => {
  const first = await encryptText("你好，Navop", "correct horse");
  const second = await encryptText("你好，Navop", "correct horse");
  expect(first.startsWith("NAVOP1.")).toBe(true);
  expect(first === second).toBe(false);
  expect(await decryptText(first, "correct horse")).toBe("你好，Navop");
  let failed = false;
  try { await decryptText(first, "wrong"); } catch { failed = true; }
  expect(failed).toBe(true);
});
