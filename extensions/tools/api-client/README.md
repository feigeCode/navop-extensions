# 接口调试

Navop 的 Postman 风格 HTTP 调试扩展，使用 nsh 静态 `shellApp` 和系统 `curl`，不需要额外 sidecar。

## 功能

- GET、POST、PUT、DELETE、PATCH、HEAD、OPTIONS。
- Query 参数、请求头、Raw（JSON/XML/Text/HTML/JavaScript）、x-www-form-urlencoded、multipart form-data 文本字段。
- Bearer、Basic、API Key（Header/Query）鉴权。
- `{{variable}}` 变量替换、1–120 秒超时、请求取消、自动 JSON 美化。
- 响应正文、响应头、Set-Cookie、状态、耗时、大小与复制。
- 已保存请求和最近 50 条历史，均保存在当前扩展的 nsh Storage 中。

## 数据说明

- 点击“保存”会保存完整请求草稿，包括鉴权字段；这些值以本机扩展 Storage 明文保存，不要保存生产密钥。
- 历史只保存方法、原始 URL、状态、耗时、大小和错误，不保存请求头、请求体或鉴权配置；URL 本身可能包含敏感参数。
- 请求声明 `spawn:/usr/bin/curl` 进程权限，通过系统 PATH 中的 curl 发送 HTTP/HTTPS 请求；不授予原始 socket 或文件系统权限。

## 边界

当前版本聚焦 HTTP/HTTPS 调试，不包含文件上传、WebSocket、TCP、gRPC、集合导入导出、环境管理和测试脚本。

## 开发

```bash
bash scripts/test.sh
bash scripts/build.sh
```
