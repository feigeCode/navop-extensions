import { expect, open, test } from "nsh/test";

test("独立 OTP 工作台按指定时间生成 RFC 验证码", async () => {
  const app = await open("../../App.tsx", { width: 1200, height: 900 });
  await app.press("工具页 OTP 验证码");
  await app.type("Base32 密钥", "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  await app.press("指定时间");
  await app.type("指定 Unix 时间", "59");
  await app.press("8 位");
  await app.waitFor("text:9428 7082");
  expect(app.texts()).toContain("TOTP");
});

test("otpauth 导入将完整参数带入工作台", async () => {
  const app = await open("../../App.tsx", { width: 1200, height: 900 });
  await app.press("工具页 OTP 验证码");
  await app.press("导入 otpauth");
  await app.type("otpauth URI", "otpauth://totp/Navop:dev?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Navop&algorithm=SHA256&digits=8&period=60");
  await app.press("导入并生成");
  await app.waitFor("text:Navop:dev");
  expect(app.texts()).toContain("SHA-256");
});
