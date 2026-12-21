# Trendstec Reply 适配器（trendstec-reply-5579e9a0）

## 上游与地址

- 上游登记名：`com.trendstec/reply`，名称 Trendstec Reply。
- 上游类型：托管的 Streamable HTTP MCP 服务，无需安装本地包。
- MCP 地址：`https://trendstec.com/mcp`。
- 文档与密钥申请：`https://trendstec.com/developers`。
- 本适配器仅绑定只读工具 `list_clients`，不调用任何写入或删除工具。

## 对象与解析规则

仅声明对象类型 `agency`，表示代理机构视角下的客户工作区。

- `trendstec-reply-5579e9a0@agency=list`：返回集合对象，`data.items` 中每个元素含 `ref` 和 `text`；`ref` 可直接再次解析为单个客户工作区。
- `trendstec-reply-5579e9a0@agency=id:<编码后的 ID>`：返回 `list_clients` 中对应客户工作区的原始对象。ID 来自集合项的 `ref`，经过 URL 编码。

两种地址都会重新调用 `list_clients`，单条地址在本地按 ID 过滤，因此不依赖之前的列表结果、会话或对话，可冷启动读取。上游文档未说明该工具支持分页，所以没有生成 `next` 或 `prev` 链接。

未声明 `comment` 或 `chat`：现有材料只列出工具名称和用途，没有提供可读取评论或会话列表的工具及响应结构。`draft_channel` 属于写入操作，不用于读取，也不据此猜测对象。

## 凭据要求

上游要求请求头 `Authorization: Bearer trk_...`。需要先在 Trendstec Reply 注册并在开发者页面创建 API 密钥。

部署时设置环境变量 `TRENDSTEC_REPLY_AUTHORIZATION`，其值应包含完整的 `Bearer ` 前缀和真实密钥。`gateway.yaml` 只使用 `env:TRENDSTEC_REPLY_AUTHORIZATION` 占位，不包含实际凭据；请勿把密钥写入仓库或配置文件。

缺少密钥、密钥无效或无权限时，适配器会抛出带 `OBJECT_AUTH_REQUIRED` 的错误。所有对象都需要登录凭据，没有可无凭据读取的公开动态数据，因此不提供搜索能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入网关扩展目录，并合并 `gateway.yaml` 片段。
2. 在网关运行环境中设置 `TRENDSTEC_REPLY_AUTHORIZATION`。
3. 确认网关允许扩展通过固定来源名 `trendstec_reply_5579e9a0_list_clients` 访问远端 MCP。

适配器为单文件 ESM，无额外依赖，也不需要 `npx`。

## 未实测与兼容范围

- 本次没有可用的真实 API 密钥，未对线上服务进行调用验证，也未验证真实账户能否返回客户列表。
- 节选未给出 `list_clients` 的输入、输出 Schema。实现按无参数调用，优先读取 `structuredContent`，否则解析文本内容中的 JSON；接受顶层数组，或 `clients`、`items`、`data` 字段中的数组。
- 行 ID 依次尝试 `id`、`client_id`、`workspace_id`、`clientId`、`workspaceId`；显示文本依次尝试 `name`、`client_name`、`business_name`、`email`、`domain`、`website`。若真实响应结构不同，会抛出 `OBJECT_UPSTREAM_INVALID`，需要依据实际 Schema 调整字段读取。
- 鉴权错误通过 HTTP 状态码或错误文本中的认证关键词识别，具体错误格式可能随上游变化。
- 如果上游实际要求分页参数，当前实现不会自动翻页；需要根据真实接口补充。
