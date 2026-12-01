# Hosts 编辑器

独立单页 Hosts 工具，扩展 ID 为 `com.navop.hosts-editor`。只读写 macOS/Linux 的 `/etc/hosts`，以及 Windows 的 `%SYSTEMROOT%\System32\drivers\etc\hosts`；不开放其他 Windows 路径。

## 安全与权限

- 新增、编辑、冲突检查和注释保留沿用原工具箱实现；重读和写入均有二次确认。
- 保存前比较原始文件快照，发现外部修改会拒绝覆盖。
- 保存时拒绝符号链接和非普通文件，在同目录写随机临时文件后原子替换，失败时清理临时文件。
- 权限错误和读写失败会在页面明确提示。扩展不请求操作系统提权；没有写权限时需用户自行调整宿主进程权限。
- `shell:exec` 仅为宿主对 shellApp 的强制声明，不会主动执行脚本或进程。
- macOS/Linux 的 NSH 文件系统授权根必须是目录，因此清单申请 `/etc` 读写根；实现仍只访问 `/etc/hosts`。Windows 权限按 `%SYSTEMROOT%\System32\drivers\etc\hosts` 单文件声明，由宿主解析环境变量。

## 本地验证

```sh
bash scripts/check.sh
bash scripts/build.sh
```

发布使用与 developer-toolbox 相同的 `scripts/package-composite-extension.sh` 和 Release workflow，产物为 universal static composite 包。
