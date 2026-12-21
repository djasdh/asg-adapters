# Microsoft 联系人适配器

适配器 ID：`io-github-0xka13b-ms-contacts-63586ca7`

## 上游

- 仓库：`0xka13b/microsoft-mcps`
- 上游服务：`io.github.0xka13b/ms-contacts-mcp`
- npm 包：`ms-contacts-mcp@1.0.1`
- 传输：stdio
- 数据来源：Microsoft Graph `v1.0` 的当前登录用户联系人接口（`/me/contacts`）
- 只读工具：`get_contact`、`search_contacts`。创建、更新、删除等写工具未接入。

## 地址与能力

- 联系人对象：`io-github-0xka13b-ms-contacts-63586ca7@contact=<联系人 ID>`
  - 联系人 ID 是 Microsoft Graph 返回的不透明 ID，适配器在引用中做 URL 编码，读取时解码。
  - 清单中的示例仅说明 ID 格式，不保证该 ID 存在于任何账号；实际 ID 应从搜索结果或 Graph 返回数据中取得。
- 搜索：`gateway.search:io-github-0xka13b-ms-contacts-63586ca7`
  - 通过 `search_contacts` 按姓名、邮箱等关键词查询，返回可直接 `fetch` 的联系人引用。
  - 搜索结果是单行文本，不依赖先前的会话、搜索或工具列表。

## 部署

- 需要 Node.js 20 或更高版本，以及可用的 `npx`。
- `gateway.yaml` 为每个上游工具单独绑定一个 stdio 实例，命令为 `npx -y ms-contacts-mcp@1.0.1`。
- 运行环境需设置 `MICROSOFT_CLIENT_ID`，YAML 中只使用 `env:MICROSOFT_CLIENT_ID` 占位，不包含实际值。
- 上游使用一次登录后缓存的刷新令牌。部署时需在网关进程可访问的同一用户目录 / `HOME` 下先完成登录，例如：

  ```bash
  MICROSOFT_CLIENT_ID="<你的 Entra 应用客户端 ID>" npx -y ms-contacts-mcp@1.0.1 login
  ```

  令牌缓存必须持久化并可由网关进程读取；仅设置 `MICROSOFT_CLIENT_ID` 而没有有效缓存时，读取会失败并返回 `OBJECT_AUTH_REQUIRED`。

## 凭据要求

- 需要在 Microsoft Entra ID 注册应用，使用公共客户端流程。
- 按上游说明配置重定向 URI `http://localhost`，并允许公共客户端流。
- 需要委托的 Microsoft Graph 联系人读取权限（如 `Contacts.Read`）；本适配器不执行写操作，因此不需要写权限。
- 需要用户首次交互登录并授权；没有无需凭据即可读取的公开联系人数据。
- 不要将客户端密钥、刷新令牌或访问令牌写入仓库、YAML 或本文档。

## 未实测情况

- 本适配器在无 Microsoft 账号凭据的环境中编写，未对真实 Microsoft Graph 或真实 `ms-contacts-mcp@1.0.1` 进程做端到端调用验证。
- 实现依据上游公开说明中的工具命名约定：`get_contact` 接收 `contact_id`，`search_contacts` 接收 `query`。若上游版本调整工具名、参数名或返回字段，需要同步修改 `gateway.yaml` 和 `index.mjs`。
- 错误码 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 依赖上游错误文本中的常见关键字进行映射，未覆盖所有可能的 Graph 错误文案；其他错误统一为 `OBJECT_UPSTREAM_ERROR`。
- 搜索结果兼容 `value`、`contacts`、`items`、`results` 数组或直接数组返回；未在真实租户确认 `search_contacts` 的具体包装结构。
