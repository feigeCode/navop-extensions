# 接口调试

Navop 的 Postman 风格 HTTP 调试扩展，使用 nsh 静态 `shellApp` 和系统 `curl`，不需要额外 sidecar。

## 功能

- GET、POST、PUT、DELETE、PATCH、HEAD、OPTIONS。
- Query 参数、请求头、Raw（JSON/XML/Text/HTML/JavaScript）、x-www-form-urlencoded、multipart form-data 文本字段。
- Bearer、Basic、API Key（Header/Query）鉴权。
- `{{variable}}` 变量替换、1–120 秒超时、请求取消、自动 JSON 美化。
- 响应正文、响应头、Set-Cookie、状态、耗时、大小与复制；响应文件可通过系统保存对话框下载。
- 原生代码编辑器提供行号、语法高亮、查找替换与 JSON 格式化。
- Navop 集合备份导出、Postman Collection v2.0/v2.1 导入。
- 独立的 Swagger 2.0 / OpenAPI 3.x 导入页，支持 JSON/YAML、预览、按接口选择、Server、路径参数、Body 示例和常见鉴权映射。
- 已保存请求和最近 50 条历史，均保存在当前扩展的 nsh Storage 中。

## 数据说明

- 保存请求会明文保存鉴权字段；这些值以本机扩展 Storage 明文保存，不要保存生产密钥。文件字段只持久化文件名和大小，不保存二进制内容；重新打开历史请求后需要重新选择附件。
- 历史只保存方法、原始 URL、状态、耗时、大小和错误，不保存请求头、请求体或鉴权配置；URL 本身可能包含敏感参数。
- 请求声明 `spawn:/usr/bin/curl` 进程权限，通过系统 PATH 中的 curl 发送 HTTP/HTTPS 请求；不授予原始 socket 或任意文件系统权限。`fs:read/write:${user_pick}` 用于选择文档和保存下载；`fs:read/write:${pluginDir}` 仅用于当前扩展自己的临时附件与下载缓存。

## 边界

当前版本聚焦 HTTP/HTTPS 调试，不包含 WebSocket、TCP、gRPC、环境管理和测试脚本。集合可通过文件选择器或剪贴板导入，备份导出通过剪贴板完成；Swagger/OpenAPI 支持本地引用，不解析外部文件或 URL 引用。

## 开发

```bash
bash scripts/test.sh
bash scripts/build.sh
```
