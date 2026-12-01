# OTP 验证码

从开发者工具箱拆出的独立 OTP 工作台：TOTP / HOTP、Base32 密钥、otpauth 导入、指定时间计算。

## 权限

- 全程本机计算，不发起网络请求，不保存密钥。
- 不申请文件系统、网络或密钥库权限；`shell:exec` 仅为宿主对 shellApp 的强制声明，不会执行脚本或进程。

## 本地构建

```sh
nsh check ui
nsh test .
(cd ui && nsh build App.tsx --out dist)
```
