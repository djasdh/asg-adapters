# Scrapely X 资料适配器

## 上游

- 适配器 ID：`scrapely-x-data-e8e07086`
- 上游 MCP：Scrapely X data API，注册名 `co.scrapely/scrapely`，版本 `1.27.2`
- 托管地址：`https://mcp.scrapely.co/mcp`（Streamable HTTP）
- npm 包：`scrapely-mcp@1.27.2`（本适配器默认使用托管地址）
- 仓库：`deepblue6/scrapely-x-mcp`

## 提供的对象

只提供一个对象类型 `profile`，用于按 X 用户名读取公开账号资料：

- `scrapely-x-data-e8e07086@profile=elonmusk`
- `scrapely-x-data-e8e07086@profile=jack`
- `scrapely-x-data-e8e07086@profile=scrapely`

实现调用上游只读工具 `enrich_profile`，传入参数 `{ handle }`。地址中的 `@` 前缀会被规范化去除。上游响应优先读取 `structuredContent`，否则解析文本内容中的 JSON；兼容资料位于顶层或 `profile`、`user`、`data` 包装中的形式。认证失败、未找到、超时及其他上游错误会分别映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`、`OBJECT_TIMEOUT` 或 `OBJECT_UPSTREAM_ERROR`。

## 未覆盖的对象与原因

- `follower`：文档中的粉丝导出需要先调用 `start_list_scrape` 创建后台任务，再轮询结果。该操作会产生费用和任务状态，不属于只读调用，因此未实现。证据中也没有给出 `get_list_users` 的稳定参数和分页 Schema。
- `post`：材料只说明了 `search_posts` 按关键词搜索，没有提供按帖子 ID 直接读取的工具或参数 Schema，因此不能构造可靠的独立帖子地址，也未将搜索结果冒充为可解析的帖子引用。
- `api`：未发现对应独立业务对象及只读读取工具。
- 搜索：材料没有给出 `search_people`、`search_posts` 的准确输入字段和响应结构，基于“不猜测上游接口”的要求，未声明 `provides: ["search"]` 或搜索入口。

## 部署与凭据

将 `gateway.yaml` 片段合并到网关配置，并把单个原生工具 `enrich_profile` 绑定到 `scrapely_enrich_profile`。

需要 Scrapely API Key。网关通过请求头转发凭据，因此环境变量 `SCRAPELY_AUTHORIZATION` 的完整值应为：

```text
Bearer sk_live_...
```

这里仅说明格式，不包含实际凭据。上游按调用量计费，账号需要有效数据余额；免费额度及定价以上游为准。OAuth 登录流程不适用于当前静态请求头配置，本部署要求 API Key。材料中没有无需凭据即可成功的读取示例，因此未提供公开无凭据示例。

## 未实测情况

- 未使用真实 API Key 对 `https://mcp.scrapely.co/mcp` 发起实际调用。
- `enrich_profile` 的入参名 `handle` 来自工具说明中对“handle”的描述；若上游实际 Schema 使用其他字段，需要按真实 Schema 调整。
- 资料字段的实际命名和嵌套层级未在节选中给出，解析器做了有限的包装兼容并校验返回对象；实际字段集合以上游响应为准。
- 未验证网关对 `env:SCRAPELY_AUTHORIZATION` 的请求头注入行为，部署时需确认传入值包含 `Bearer ` 前缀。
- 适配器仅调用只读资料工具，不调用任何写操作。
