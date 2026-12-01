# 开发者工具箱

单入口本地开发工具，仅保留文本编码与摘要、AES 文本加解密和 OTP 三个页签。JSON 由宿主内置能力提供；文本对比与 Hosts 编辑分别是 `com.navop.diff-tool`、`com.navop.hosts-editor` 独立扩展。

## 权限

- 编码、摘要、AES 与 OTP 完全在本机处理，不发起网络请求。
- 不申请文件系统、网络或密钥库权限。
- `shell:exec` 仅为宿主对 shellApp 的强制声明；工具页不会主动执行脚本或进程。

## 本地构建

```sh
nsh check ui
nsh test .
(cd ui && nsh build App.tsx --out dist)
```

正式包通过仓库根目录的 `scripts/package-composite-extension.sh` 生成。
