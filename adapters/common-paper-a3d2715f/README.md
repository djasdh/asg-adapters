# common-paper-a3d2715f

## 上游与地址

- 上游服务：Common Paper，MCP server 名称 `com.commonpaper/contracts`，版本 `1.1.0`。
- 仓库：`https://github.com/CommonPaper/ai-plugin`，固定提交 `d9577680a91560a40ab8a0e6a81f999ec9c84da4`。
- MCP 地址：`https://mcp.commonpaper.com/v1`，传输方式为 Streamable HTTP；`gateway.yaml` 中按平台要求写为 `type: http`。
- 只暴露可独立寻址的业务对象 `contract`，即 Common Paper 的 agreement。上游材料中出现的 `paper`、`music-track` 没有对应业务证据，未建模。

## 对象与搜索

- `contract` 引用格式：`common-paper-a3d2715f@contract=<agreement-id>`。实现接受字母数字、下划线、连字符组成的非空 ID，并通过 `get_agreement` 冷启动读取；返回上游 agreement 对象并校验 ID 与请求一致。
- 搜索结果引用同样使用 `contract` 地址，正文只使用上游返回的名称、相对方、状态、类型等字段拼接为单行。
- 搜索支持关键词和数量上限；`options.recallLimit` 映射为上游 `limit`，默认 10，最高 50。

## 部署

1. 将 `index.mjs` 放在插件入口位置，将 `asg-extension.json` 交给 ASG。
2. 将 `gateway.yaml` 片段合并到网关配置：两个原生工具分别绑定到 `search.sources`，并登记到 `extensions.common-paper-a3d2715f.mcp_sources`。
3. 两个源均为 `adapter_only: true`；直接调用由适配器或搜索入口完成。

## 凭据要求

- 上游使用 OAuth，不需要也不接受静态 API key。材料说明支持动态客户端注册的客户端会自动连接，并由用户使用 Common Paper 账号登录。
- 本适配器与 `gateway.yaml` 不包含任何实际凭据，也没有写入 `Authorization` 头或密钥占位；承载该 HTTP MCP 连接的网关运行时必须支持 OAuth 授权，或在受控环境中复用已授权的登录会话。
- 未授权时，`resolve` 会抛出带 `OBJECT_AUTH_REQUIRED` 的错误，搜索会返回 `ok: false` 及需要登录的提示。登录后只能访问该用户所属组织的数据。
- 上游没有可在无凭据条件下读取的公开动态数据示例，因此未提供免登录示例。

## 未实测与待核对

- 本环境没有 Common Paper 账号和 OAuth 会话，所有对象读取与搜索均未实际调用验证。
- 提供材料只包含服务说明和 README，没有 `tools/list`、工具输入 Schema 或响应 Schema。当前实现依据 README 中“读取/搜索 agreement”的能力，使用工具名 `get_agreement`、参数 `agreementId`，以及工具名 `search_agreements`、参数 `query` 与 `limit`；上线前必须用上游工具清单核对这些名称和参数，响应解析已兼容直接对象、`agreement`/`contract`/`data` 包装及 JSON 文本。
- 只调用了只读的协议读取与搜索工具，未调用创建、发送、作废、重新分配、下载等任何写操作或副作用操作。
