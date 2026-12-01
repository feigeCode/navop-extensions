# 文本对比

独立单页文本对比工具，扩展 ID 为 `com.navop.diff-tool`。支持并排和 Unified 差异视图、仅显示变更、空白与换行选项、左右交换以及 Unified Patch 复制。输入和计算全部留在本机。

## 权限

仅声明 shellApp 必需的 `shell:exec` 和实际使用的剪贴板能力；不申请文件系统或网络权限。

## 本地验证

```sh
bash scripts/check.sh
bash scripts/build.sh
```

发布使用与 developer-toolbox 相同的 `scripts/package-composite-extension.sh` 和 Release workflow，产物为 universal static composite 包。
