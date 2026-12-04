# 加解密

单入口本地加解密工具，包含文本编码与摘要、AES 文本加解密、国密 SM 三页。JSON 由宿主内置能力提供；OTP 独立为 `com.navop.tools.otp`，文本对比与 Hosts 编辑分别是 `com.navop.diff-tool`、`com.navop.hosts-editor` 独立扩展。

## 国密 SM

- SM3：256 位摘要，输出十六进制。
- SM4：ECB / CBC / OFB / CFB / CTR；填充 PKCS#7、无填充、Zeros、ANSI X9.23、ISO 10126；密钥与 IV 支持 HEX 或 16 字节 TEXT 输入，密文支持 HEX 或 Base64。
- SM2：生成密钥对、由私钥导出公钥、签名与验签（r‖s 128 位 hex，默认 ZA=1234567812345678）、加解密（C1‖C3‖C2，C1 不带 04 前缀，解密也接受带前缀的密文）。
- 密码学原语由 [`sm-crypto-v2`](https://github.com/Cubelrti/sm-crypto-v2)（MIT，基于 `@noble/curves`/`@noble/hashes`/`@noble/ciphers`）提供，扩展内只做参数校验、格式转换与界面。

## 权限

- 编码、摘要、AES 与国密 SM 完全在本机处理，不发起网络请求。
- 不申请文件系统、网络或密钥库权限；`shell:exec` 仅为宿主对 shellApp 的强制声明，不会执行脚本或进程。

## 本地构建

```sh
nsh check ui
nsh test .
(cd ui && nsh build App.tsx --out dist)
```

正式包通过仓库根目录的 `scripts/package-composite-extension.sh` 生成。
