# zernio-3aabde01

## 业务定位

本适配器面向 Zernio（上游 MCP 地址 `https://mcp.zernio.com/v2/mcp`）中的社交媒体帖子读取能力。适配器只把 Zernio 的帖子作为业务对象对外提供，不把上游通用操作调用器直接暴露成业务能力。

本次 V1 声明并实现了 `post` 对象及一个帖子搜索入口。`document` 和 `recipe` 未声明：材料只说明 `docs_search` 能从 Zernio 文档作答，但没有给出该工具的请求字段、响应结构、稳定文档 ID，或按 ID 读取某篇文档/某个 recipe 的方式；材料中的 recipes 只是官网文档页面链接，也没有可调用的 recipe 读取工具。为避免用问句冒充对象或用不可解析的引用冒充文档，本适配器不实现这两个对象。

## 业务输入

### 读取帖子

- 引用格式：`zernio-3aabde01@post=<id>`
- `<id>`：Zernio 帖子的字符串 ID，写入地址时可由调用方做 URL 编码。
- 示例：`zernio-3aabde01@post=000000000000000000000000`
- 示例中的 ID 是格式占位符，不是已存在于某个账户中的真实帖子 ID。实际使用时应把 `<id>` 替换为搜索结果或已有业务记录中的真实 ID。

### 搜索帖子

- 搜索入口：`gateway.search:zernio-posts`
- 查询参数：关键词字符串，例如 `产品发布公告`、`failed scheduled post`。
- 召回数量：采用搜索运行时的 `recallLimit`，默认 20，最大截断到 50。

## 业务输出

### `post` 对象

`resolve` 返回：

```js
{
  type: 'post',
  data: { /* 上游帖子对象，至少包含字符串 id */ }
}
```

`data` 保留上游帖子字段，例如标题、正文、状态、目标平台列表等；不把上游错误文本包装成帖子对象。材料没有给出可稳定解析的关联对象关系，因此不生成额外 `links`。

### 搜索候选

搜索成功时返回：

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    {
      ref: 'zernio-3aabde01@post=<id>',
      text: 'post <id> [status] {platforms}: 标题或正文摘要'
    }
  ]
}
```

每个候选的 `text` 为单行文本，避免被网关拆成多个候选。搜索失败时返回：

```js
{
  ok: false,
  latencyMs: 123,
  error: {
    kind: 'api',
    message: '失败原因'
  }
}
```

## 上游工具与中间转换

本适配器只绑定并调用上游只读业务所必需的 MCP 工具 `call_operation`，通过 `operationId` 限定只读取帖子：

1. 读取单个帖子
   - 业务输入：地址中的 `<id>`。
   - 上游调用：`ctx.mcp.call('call_operation', { operationId: 'getPost', arguments: { postId: '<id>' } })`。
   - 转换：从 `structuredContent` 或文本 JSON 中解析响应；按上游可能的外层 `data` / `post` 包装逐层取出帖子对象，并验证其具有非空字符串 `id`。

2. 搜索/列出帖子
   - 业务输入：关键词。
   - 上游调用：`ctx.mcp.call('call_operation', { operationId: 'listPosts', arguments: { limit: 20, search: '<关键词>' } })`。
   - 转换：从响应中识别帖子数组，兼容 v2 列表的 `data` 数组以及材料中 v1 风格的 `posts` 字段；把每条帖子转换为 `zernio-3aabde01@post=<id>` 引用和单行摘要。
   - 材料说明 v2 列表形如 `{ data, pagination: { nextCursor, hasMore } }`，本适配器只读取当前页候选，不自动预取后续页；后续页可由 Agent 根据业务需要决定是否再次搜索或扩展实现。

3. 错误转换
   - 上游工具结果 `isError` 为真，或响应 JSON 含 `error` 且无 `data` 时，按错误信息/状态转为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`、`OBJECT_RATE_LIMITED` 或 `OBJECT_UPSTREAM_ERROR`。
   - 地址格式不正确时抛出 `OBJECT_INVALID_REF`。
   - 不把 401/403、404 或上游工具错误当作正常对象返回。

未调用任何写操作，也不调用发帖、评论、广告、分析、上传等工具。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs` 按扩展包规范部署，入口为 `index.mjs`。
2. 在网关配置中加载 `gateway.yaml` 片段。该片段把私有源 `zernio_call_operation` 绑定到远端 Streamable HTTP MCP：
   - 远端地址：`https://mcp.zernio.com/v2/mcp`
   - 原生工具：`call_operation`
   - 认证头：`Authorization: env:ZERNIO_AUTHORIZATION`
3. 适配器清单中的扩展键必须保持为 `zernio-3aabde01`，并与 `gateway.yaml` 中 `extensions` 的键一致。

## 凭据要求

- 本适配器需要 Zernio 凭据。上游 MCP 使用 Bearer 认证，不能匿名读取帖子。
- 部署时设置环境变量 `ZERNIO_AUTHORIZATION`，其值应为完整的 Authorization 头值，例如：
  - `Bearer <Zernio API Key>`
  - 或 `Bearer <有效的 Zernio OAuth access token>`
- 不要在仓库、`gateway.yaml`、`asg-extension.json` 或 README 中写入实际密钥。`gateway.yaml` 只保留 `env:ZERNIO_AUTHORIZATION` 占位。
- 具体可用操作还取决于该凭据的账户权限、OAuth scope、资源组和套餐；无权读取时上游会返回认证或业务错误，适配器按错误抛出或返回搜索失败。

## 未实测与限制

- 本次实现未对真实 Zernio 账户执行联网实测，未验证线上 `getPost` / `listPosts` 的完整参数模式、全部响应包装和分页字段；实现只依据给定材料中的 v2 操作目录说明、`call_operation` 调用方式、`listPosts` / `getPost` 操作名，以及 v1 帖子响应中可见的 `posts` 字段做了兼容解析。
- 由于需要有效凭据，且材料中没有公开可匿名读取的真实帖子 ID，清单中的 `post` 示例仅示意地址格式，不是可公开验证的线上对象。
- 搜索关键词被映射为 `listPosts` 的 `search` 参数；如果目标 Zernio 账户或当前服务端版本不支持该过滤字段，搜索会由上游返回错误，适配器返回 `ok:false`，不会伪造本地筛选结果。
- `document` 和 `recipe` 因缺少可验证的按对象读取接口与稳定标识而未提供；如后续材料补充 `docs_search` 的精确文档/recipe 引用格式、响应 Schema 或专门读取工具，可在不改变现有 `post` 能力的前提下增加相应对象。
