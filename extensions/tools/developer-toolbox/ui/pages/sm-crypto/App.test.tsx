import { expect, open, test } from "nsh/test";

test("国密页计算 SM3 摘要", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 国密 SM");
  await app.waitFor("text:国密 SM 工具箱");
  await app.type("SM3 输入", "abc");
  await app.press("计算摘要");
  await app.waitFor("text:66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
});

test("SM4 加密后交换回填并解密", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 国密 SM");
  await app.press("SM4 加密");
  await app.type("SM4 明文", "国密 SM4");
  await app.press("执行加密");
  await app.waitFor("text:53a7b90a56304ee1afa7fd6bd4df2619");
  await app.press("交换回填");
  await app.press("执行解密");
  await app.waitFor("text:国密 SM4");
});

test("SM2 生成密钥对后签名验签与加解密", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 国密 SM");
  await app.press("SM2 签名与加密");
  await app.press("生成密钥对 >> nth=0");
  await app.type("SM2 消息", "hello");
  await app.press("签名");
  await app.press("验签");
  await app.waitFor("text:验签通过。");
  await app.type("SM2 明文", "hi SM2");
  await app.press("加密");
  await app.press("解密");
  await app.waitFor("text:解密完成，明文已回填。");
  await app.waitFor("text:hi SM2");
});

test("SM4 支持 OFB 与 Base64 密文", async () => {
  const app = await open("../../App.tsx");
  await app.press("工具页 国密 SM");
  await app.press("SM4 加密");
  await app.press("OFB");
  await app.press("密文格式 BASE64");
  await app.type("SM4 明文", "国密 SM4 加解密测试");
  await app.press("执行加密");
  await app.waitFor("text:4wMhhJIgSP5nuddnawgRzVAK7cpRNtGVzso=");
  await app.press("交换回填");
  await app.press("执行解密");
  await app.waitFor("text:国密 SM4 加解密测试");
});
