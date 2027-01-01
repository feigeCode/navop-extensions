# JumpServer

用于 JumpServer v4 的授权资产浏览与原生 SSH 连接扩展。

## 能力

- 用户名密码登录及 OTP/MFA。
- 使用 `/api/v1/perms/users/self/assets/` 获取当前用户授权资产，支持服务端搜索和分页。
- 使用资产详情中的 `permed_protocols`、`permed_accounts` 校验 SSH 协议和账号。
- “连接”生成不写连接仓库的临时 SSH 草稿；“保存为连接”只打开预填的原生表单。
- Koko 地址独立于 Web/API 地址，默认端口 `2222`；支持私有 CA，不提供关闭 TLS 校验的选项。

## 安全边界

Provider 仅把 Bearer Token、Cookie 和已解析密码保存在内存中。nsh 页面不保存密码、Token、Cookie、OTP 或连接草稿。SSH 草稿中的密码始终使用当前服务连接的 `secretRef`，资产账号密码不会由 JumpServer API 返回。

共享密码簿必须由宿主为当前服务下发 opaque secret ref 和已解析用户名；插件不会把 `credential_id` 转成任意全局凭据地址。

## AI 工具

扩展通过 `contributes.tools` 向内置 AI 与 Public MCP 暴露三个工具：

- `assets.search`：按名称、地址或备注搜索授权资产；AI 可显式传 JumpServer 服务连接 id/名称。
- `assets.detail`：读取资产授权账号和 SSH 端口。
- `assets.open`：按资产和授权账号打开原生临时 SSH 会话，不保存新连接；结果由宿主按 `resultAction=openConnection` 执行，密码仍只走服务连接的 `secretRef`。

典型链路是 `connections_find` 找到 JumpServer 服务 → `assets.search` → 多账号时 `assets.detail` → `assets.open` → 使用现有 SSH/SFTP 工具。搜索和详情为只读，打开会话不是只读操作，遵循宿主审批与连接级 AI 访问策略。

## 宿主要求

`engines.onetcli` 为 `>=0.29.0`，要求宿主提供 `connections` 模块、`connections:open` / `connections:editor` 权限以及通用 `Connections.openConnection` / `openConnectionEditor` 能力。若首个支持版本变化，应同步调整 `extension.json`。

非标准 Web/API 端口需要按宿主网络权限规则增加对应 `net:tcp` 端口声明。Koko 连接由原生 SSH 栈发起，不经过 Provider 的网络权限。

## 开发验证

```bash
cargo test -p jumpserver-provider
nsh check extensions/composite/jumpserver/ui
nsh test extensions/composite/jumpserver/ui
bash extensions/composite/jumpserver/scripts/build.sh
node --test tests/scripts.test.mjs
```

真实验收还需要 JumpServer v4 与 Koko 实例，覆盖错误密码、OTP、授权撤销、Token 过期、临时连接、保存连接、重连和 SFTP。
