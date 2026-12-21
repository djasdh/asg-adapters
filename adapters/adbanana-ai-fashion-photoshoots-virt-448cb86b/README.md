# AdBanana 只读业务适配器

适配器 ID：`adbanana-ai-fashion-photoshoots-virt-448cb86b`

上游是 AdBanana 的远程 MCP 服务 `https://api.adbanana.co/v1/mcp`（Streamable HTTP）。本适配器只暴露只读业务能力：读取商品目录、读取已生成图片列表、读取商品短片列表，并对商品目录提供搜索。不会创建图片、发起拍摄、生成短片、上传文件、导入商品、修改品牌或执行任何扣费操作。

## 业务输入

### 商品 `product`

- `adbanana-ai-fashion-photoshoots-virt-448cb86b@product`：读取当前工作区的商品目录集合。
- `adbanana-ai-fashion-photoshoots-virt-448cb86b@product=<id>`：读取指定商品。`<id>` 必须来自上游 `list_products` 实际返回的商品记录，通常来自搜索结果；`id` 按 URL 组件编码后放入引用，解析时解码。适配器会重新调用 `list_products` 并精确匹配该 ID，因此已知引用可以冷启动读取，不依赖此前的搜索或会话。若当前返回列表中不存在该 ID，返回 `OBJECT_NOT_FOUND`。

### 图片 `image`

- `adbanana-ai-fashion-photoshoots-virt-448cb86b@image`：读取 `get_generated_pictures` 返回的已生成图片集合。

材料没有提供按图片 ID 单独读取的工具及其输入 Schema，因此不提供 `image=<id>`，也不支持通过拍摄 ID 猜测图片读取参数。

### 视频 `video`

- `adbanana-ai-fashion-photoshoots-virt-448cb86b@video`：读取 `list_films` 返回的影片集合。

材料没有提供 `get_film` 的完整输入 Schema，因此不提供 `video=<id>`，避免猜测参数名。

## 业务输出

- 商品集合：`{ type: "product", data: { items: [...], count } }`。每个商品保留上游字段，并保证有字符串类型的 `id`，同时兼容 `id`、`product_id`、`productId` 三种上游标识字段。
- 指定商品：`{ type: "product", data: { ... } }`，`data.id` 与引用中的 ID 精确一致。
- 图片集合：`{ type: "image", data: { items: [...], count } }`，`items` 为上游返回的对象数组，字段原样保留。
- 视频集合：`{ type: "video", data: { items: [...], count } }`，`items` 为上游返回的对象数组，字段原样保留。

未发现材料中定义分页游标或下一页参数，因此不生成 `links.next` 或 `links.prev`，也不伪造下一页引用。

## 上游工具与中间转换

| 业务能力 | 上游只读工具 | 参数 | 中间转换 |
|---|---|---|---|
| 商品集合、指定商品 | `list_products` | `{}` | 从 `products`、`items`、`results`、`data` 或 `result` 中提取数组；规范化商品 `id`；指定商品时按 ID 精确筛选。 |
| 图片集合 | `get_generated_pictures` | `{}` | 从 `images`、`pictures`、`assets`、`generated_pictures`、`items`、`results`、`data` 或 `result` 中提取数组并保留对象记录。 |
| 视频集合 | `list_films` | `{}` | 从 `films`、`videos`、`items`、`results`、`data` 或 `result` 中提取数组并保留对象记录。 |
| 商品搜索 | `list_products` | `{}` | 读取商品目录后在适配器内做大小写不敏感的本地全词匹配；匹配范围为商品标题、名称和 ID，返回 `product=<id>` 候选。 |

搜索不是上游服务端搜索：材料只列出了 `list_products`，未给出服务端查询参数，所以搜索由本地过滤完成。搜索结果的 `ref` 一定是可解析的 `product=<id>`；`text` 为单行标题和 ID。`recallLimit` 默认 10，最多 50。

## 部署与凭据要求

1. 使用提供的 `asg-extension.json`、`index.mjs`、`gateway.yaml`。
2. 在网关环境中设置 `ADBANANA_AUTHORIZATION`。它的值应为完整的 HTTP Authorization 头内容，例如 `Bearer ab_live_...` 或 `Bearer ab_test_...`，其中密钥来自 AdBanana 后台的 Settings → Developers。不要将真实密钥写入仓库、YAML 或本说明。
3. `gateway.yaml` 通过 `Authorization: "env:ADBANANA_AUTHORIZATION"` 引用该环境变量；三个上游工具分别绑定为三个私有 MCP 源，并全部列入扩展的 `mcp_sources`。
4. 上游也支持交互式 OAuth 登录，但静态 HTTP 网关绑定无法完成交互式授权流程，因此本适配器按 Bearer 头方式部署。
5. 这些工具读取的是登录用户自己的工作区数据，材料中没有无凭据即可读取的公开动态数据接口或示例。

## 错误处理

- 引用格式错误或未支持的对象地址：`OBJECT_INVALID_REF`。
- 上游返回授权、登录、令牌或 API Key 相关错误：`OBJECT_AUTH_REQUIRED`。
- 指定商品 ID 不在 `list_products` 当前返回列表中：`OBJECT_NOT_FOUND`。
- 上游工具报错、返回空响应、非 JSON 内容或无法识别的列表结构：`UPSTREAM_ERROR`。
- 搜索失败时按契约返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把错误包装成候选或空壳对象。

## 未实测情况与限制

- 材料没有提供 AdBanana 账号、API Key 或可用的 OAuth 会话，本适配器未对真实上游做在线调用验证。
- 上游工具的完整输入 Schema 没有包含在材料中。实现只调用了材料明确列出的三个只读工具，并使用空对象参数；如果上游实际要求必填参数，网关会在调用时返回上游错误，而不会伪造参数。
- 商品搜索和商品指定读取都依赖 `list_products` 一次返回的条目。若上游默认分页只返回部分商品，当前实现不会请求未在材料中说明的分页参数，因此分页之外的 ID 可能返回 `OBJECT_NOT_FOUND`。
- 图片与视频仅做集合读取，不提供单条读取；商品、图片、视频之间的关联关系也没有在材料中给出字段证据，因此不生成未经证实的 `links`。
- 价格、账户余额、拍摄任务、广告、品牌、发布等功能不属于本任务声明的 `image`、`product`、`video` 业务对象，未对外暴露。
