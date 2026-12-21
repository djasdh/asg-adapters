# Gemmein 单源适配器

## 上游与地址

- 上游：Gemmein MCP，包 `@gemmein/mcp@0.22.4`。
- 远端 MCP 地址：`https://api.gemmein.com/mcp`。
- 本适配器通过 stdio 启动上游：`npx -y @gemmein/mcp@0.22.4`，按网关配置绑定 `guide`、`reference`、`reaffirm_template` 三个只读工具。
- 上游说明称无需环境变量或其他凭据即可使用；未配置任何实际凭据。

## 对象与地址

仅声明 `document` 对象，地址形式为：

- `gemmein-06faecde@document=guide`：读取 Gemmein 构建指南。
- `gemmein-06faecde@document=reference`：读取 SDK 方法、签名、返回结构和错误码参考。
- `gemmein-06faecde@document=reaffirm-template`：读取 CI 隔离校验模板。

地址直接映射到上游无参数只读工具，不依赖先前的搜索、工具列表、会话或对话。上游返回 `structuredContent` 时原样作为对象数据；否则解析文本内容，非 JSON 文本包装为 `{ text }`。未知地址抛出 `OBJECT_INVALID_REF`，上游错误或空响应抛出错误。

## 未实现的能力

- `search_docs`、`explain_rule`、`explain_error`、`explain_relay`、`validate_collection_name` 的输入参数或结果结构未在所给材料中完整说明，因此未猜测并暴露为对象或搜索，也未声明 `search` 能力。
- `check_integration` 会在提供开发密钥时写入开发环境数据，不属于本适配器的只读范围，未绑定。
- 未使用远端 HTTP 地址，因为现有证据未说明远端是否需要认证或与 npm 包行为完全一致。

## 部署与验证情况

本适配器未在真实 Gemmein 上游上实测；实现仅依据所给发布说明和工具描述。运行依赖 Node.js、npm 与首次下载的 `@gemmein/mcp@0.22.4` 包。若需要登录、额外网络权限或包版本行为变化，应在部署环境补充验证并据实调整。
