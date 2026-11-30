# 开发工具

一个工具箱入口，包含原生 JSON 格式化与树、文本编码与摘要、AES 文本加解密、Git 风格文本对比、OTP 和 Hosts 编辑六个页签。

## 权限

- JSON 使用宿主 `json_view` 原生组件：语法高亮、自动解析、树形折叠、压缩、转义/反转义、递归字段搜索与复制，均与其他原生 JSON 页面共用同一实现。旧 `json-formatter` 扩展可卸载。
- 编码、摘要、AES、文本对比与 OTP 完全在本机处理，不发起网络请求。
- Hosts 需要 `/etc` 的扩展读写权限。Navop 会在首次打开或权限发生变化时请求批准，拒绝不会运行扩展页面。
- NSH 当前的文件系统授权根必须是目录，不能将 `/etc/hosts` 文件直接作为授权根；页面仍只读取和保存 `/etc/hosts`。
- 扩展权限不等同于操作系统提权：修改 Hosts 前需用管理员权限运行 Navop。本扩展不请求系统提权，也不会主动执行脚本或进程；`shell:exec` 仅为宿主对 shellApp 的强制声明，会在权限申请中如实显示。
- Hosts 保存前会检查文件是否被外部修改；新增和编辑记录时保留未修改行、注释与换行格式。

## 本地构建

从 `ui/` 执行：

```sh
nsh check .
nsh test pages/text-codec
nsh test pages/password-crypto
nsh test pages/text-diff
nsh test pages/otp
nsh test pages/hosts-editor
nsh test smoke.test.tsx
nsh build . --out dist
```

正式包通过仓库根目录的 `scripts/package-composite-extension.sh` 生成。
