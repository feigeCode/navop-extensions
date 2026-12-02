# 活动监视器

本机 macOS 资源监视扩展，不依赖 SSH、不开启终端会话。

- CPU：总计、用户、系统使用率及最近 60 个采样点。
- 内存：物理内存、已用、活跃、联动、压缩与空闲。
- 磁盘：根卷容量和 `disk0` 实时吞吐量。
- 网络：物理链路口累计速率；回环、未激活及隧道口不重复计数。
- 进程：按 PID、用户或命令搜索，按 CPU、内存、PID、名称排序；选中后查看详情，二次确认发送 `SIGTERM`。

所有命令通过 NSH `process.run` 直接执行，不使用 shell 字符串。首次使用需允许清单中列出的本机进程权限。网络第一个采样只建立计数基线，从第二个采样开始显示速率。

```bash
# 仓库根目录首次安装 workspace 链接
npm install

# 类型检查与测试
extensions/tools/system-monitor/scripts/check.sh

# 生成 ui/dist/bundle.js（gitignore，不提交）
extensions/tools/system-monitor/scripts/build.sh

# 安装到本机 Navop
scripts/install-local-composite-extensions.sh system-monitor
```

仅支持 macOS。Linux 的 `/proc` 与 Windows 的 Performance Counters 需要各自采集实现。
