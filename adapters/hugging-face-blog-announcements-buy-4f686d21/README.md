# Hugging Face Blog Announcements 适配器

适配器 ID：`hugging-face-blog-announcements-buy-4f686d21`

## 业务能力

本扩展只提供一个业务对象：`feed`，表示 Hugging Face 官方博客（`https://huggingface.co/blog/feed.xml`）的公告流。一次对象读取返回当前查询得到的一页公告条目。

完整引用示例：

```text
hugging-face-blog-announcements-buy-4f686d21@feed=https%3A%2F%2Fhuggingface.co%2Fblog%2Ffeed.xml
```

- 可以直接冷启动读取，不依赖先调用搜索、列出工具或历史对话。
- 地址只能指向上述官方 feed；其他地址返回 `OBJECT_NOT_FOUND`，格式错误返回 `OBJECT_INVALID_REF`。
- 没有为单篇公告声明独立对象：现有材料没有给出可验证的文章 ID、URL 列表或上游命中条目的 Schema，不能伪造文章地址。
- 没有声明搜索运行时：上游是付费查询服务，但材料没有给出可验证的逐条候选引用格式，因此不提供无法落地的搜索结果引用。

## 业务输入

- 输入是网关传入的 `address`，形式必须是 `feed=<URL 编码后的官方 feed 地址>`。
- `resolve` 只接受 `application/json` 语境下的实际字符串地址；不使用上游内部 ID，也不需要调用者先打开会话后再拼参数。

## 业务输出

返回 ASG 对象：

```json
{
  "type": "feed",
  "data": {
    "feed": "https://huggingface.co/blog/feed.xml",
    "query": "What has the Hugging Face blog announced recently?",
    "count": 0,
    "posts": []
  }
}
```

`data.posts` 是内嵌条目数组，不是可解析引用。适配器只保留上游命中对象中实际存在的以下字段：

- `title`：来自 `title`、`headline` 或 `name`
- `text`：来自 `text`、`summary`、`description`、`snippet` 或 `content`
- `url`：来自 `url`、`link`、`source_url` 或 `permalink`
- `publishedAt`：来自 `published_at`、`publishedAt`、`published` 或 `date`
- `author`：来自 `author` 或 `creator`

字段缺失时不会补造值。

## 上游工具与中间转换

唯一调用的上游工具是 `data_session_query`。`index.mjs` 完成以下步骤：

1. 解析并校验 `feed=` 地址，只允许官方 feed。
2. 使用材料中 `sample_queries` 的固定查询 `What has the Hugging Face blog announced recently?` 调用 `data_session_query`，参数为 `{ "query": "..." }`。
3. 优先读取 `structuredContent`；若没有，则读取 `content` 中的文本并尝试按 JSON 解析。
4. 从响应中查找命中数组，依次兼容 `hits`、`results`、`items`、`rows`、`documents`、`records`，并在必要时向下查看一层 `data`。
5. 将每个命中条目规整为 `posts` 中的字段；无法识别的条目不会冒充数据。

上游工具错误不会被当作对象返回。响应文本命中会话、付款、资金、钱包、USDC、注册或未授权等关键词时返回 `OBJECT_AUTH_REQUIRED`，否则返回 `OBJECT_READ_FAILED`。

## 凭据与付费条件

根据上游材料：

- 连接本身不需要 API key。
- 数据查询按次计费，上游说明为 `$0.01/query`，并提供测试网 USDC 水龙头。
- 上游文档列出的购买流程是：`register` → `request_testnet_usdc` → `data_session_open` → `data_session_funding_package` → `broadcast` → `data_session_attach_escrow` → `data_session_query`。
- 本适配器只调用只读查询工具 `data_session_query`，不会调用注册、领水、开户、注资、广播或托管工具。
- 因此，同一个上游 MCP 连接必须已经具备可用的预付会话和钱包托管条件。没有可用会话时，上游会报错，本扩展返回 `OBJECT_AUTH_REQUIRED`。

`gateway.yaml` 中没有写任何密钥，也没有虚构 `Authorization` 头。材料未说明该 HTTP 远端需要额外认证头，因此未添加。

## 部署

将 `gateway.yaml` 片段合并到网关配置中：

- `search.sources.hf_blog_data_session_query` 是私有 `adapter_only` 源，绑定上游原生工具 `data_session_query`。
- `extensions` 键严格使用适配器 ID `hugging-face-blog-announcements-buy-4f686d21`。
- `mcp_sources` 包含上述唯一源。
- 传输方式为远端 Streamable HTTP，地址来自上游 registry 的 `remotes`，超时时间为 30000 毫秒。

本扩展不提供 `search_engines`，也不需要额外环境变量。

## 未实测情况

以下内容未在真实账号、真实付费会话或真实上游响应上验证：

- 材料没有包含 `data_session_query` 的输入 Schema；请求体 `{ "query": "..." }` 依据工具名称、`sample_queries` 和“ask”描述实现，若上游字段名不同需要调整。
- 材料没有包含命中响应 Schema；`hits` 等字段名和条目字段名均为兼容性解析假设，尚未用真实响应核对。
- 未实际执行注册、测试网领水、预付会话、资金包广播或托管附加流程，也未支付任何查询费用。
- 未验证同一个网关 HTTP 连接是否能沿用外部已打开的预付会话；若网关每次请求建立新会话，则需要在上游或部署层提供可复用的已授权会话，本适配器本身不会创建它。
- 未验证官方 feed 地址与固定查询在写入时是否仍返回非空结果；若上游返回空命中数组，本扩展会如实返回空 `posts`，不会补造条目。
