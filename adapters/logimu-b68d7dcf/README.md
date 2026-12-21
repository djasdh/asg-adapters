# Logimu 商品数据适配器

适配器标识：`logimu-b68d7dcf`

本适配器把 Logimu 托管的 Shopping MCP（`https://api.logimu.com/mcp`）整理为两类业务原子能力：

1. 一次商品搜索，返回可继续读取的候选商品引用。
2. 一次对象读取，按引用读取商品、价格或库存对象。

不把上游工具逐个暴露，不依赖先搜索再读取，也不在搜索时预取商品详情。

## 文件

- `asg-extension.json`：ASG 2 版扩展清单，声明 `product`、`price`、`stock` 三种对象及一个搜索入口。
- `index.mjs`：搜索结果转换与对象引用解析逻辑，无第三方依赖。
- `gateway.yaml`：两个私有上游绑定，分别调用 Logimu 的 `product` 和 `shopping` 工具。

## 业务输入

### 搜索

搜索入口由 `index.mjs` 导出：

- `query`：自然语言商品查询，例如 `coffee maker`。
- `options.recallLimit`：可选，限制返回候选数；适配器将其限制在 1 至 20，默认 10。

上游调用：

```text
shopping({ q: query, country: "us" })
```

搜索固定查询亚马逊美国站，不传 `detail`，不附带付费详情参数。上游 `shopping` 的匿名通道没有账号要求，但每个客户端每天只能进行有限次免费搜索。

### 对象读取

对象地址格式：

```text
logimu-b68d7dcf@product=<country>:<id>
logimu-b68d7dcf@price=<country>:<id>
logimu-b68d7dcf@stock=<country>:<id>
```

- `<country>`：`us`、`uk`、`de`、`ca`、`au`、`fr`、`it`、`es`、`jp`、`mx`、`br`、`nl`、`be`、`in`、`ie` 或 `walmart`。
- `<id>`：亚马逊市场使用 10 位 ASIN；`walmart` 使用数字 Walmart 商品 ID。

示例：

```text
logimu-b68d7dcf@product=us:B07YYJRXQR
logimu-b68d7dcf@price=us:B07YYJRXQR
logimu-b68d7dcf@stock=us:B07YYJRXQR
```

上游调用：

```text
product({
  asin: id,
  country: country,
  mode: "cache"
})
```

`mode: "cache"` 表示只读取 Logimu 已存储的观测记录，不触发实时抓取。该引用读取是冷启动可用的，不要求先执行搜索。

## 业务输出

### 搜索输出

搜索运行时返回：

```json
{
  "ok": true,
  "latencyMs": 123,
  "results": [
    {
      "ref": "logimu-b68d7dcf@product=us:B07YYJRXQR",
      "text": "商品标题 — 价格 ... · 评分 ... · 观测 ..."
    }
  ]
}
```

- 每条结果是一个商品候选，`ref` 可直接交给对象读取。
- `text` 始终整理为单行，避免被网关拆成多个候选。
- 上游查询失败时返回 `ok: false` 及 `error.kind = "api"`，不抛出未处理异常。

### 对象读取输出

`resolve()` 返回：

```json
{
  "type": "product",
  "data": {}
}
```

`data` 是上游 `product` 工具返回的商品记录，包含该商品的价格、库存、卖家、评分及历史字段；实际字段以 Logimu 响应为准。

需要特别说明：

- 上游公开目录只明确提供统一的 `product` 商品档案工具，没有单独的价格端点或库存端点。
- 因此 `price` 和 `stock` 是同一个商品档案的业务视图类型：`product`、`price`、`stock` 引用使用相同的读取路径，返回完整商品档案。
- 这样可以避免猜测上游未在证据中给出的价格、库存子结构，也保留 `observed_at` 等观测时间信息。

## 上游工具与中间转换

### `product`

- 绑定：`logimu_b68d7dcf_product`
- 用途：读取 `product`、`price`、`stock` 对象。
- 参数转换：由对象地址解析出对象类型、国家和 ASIN 或 Walmart 商品 ID；调用时使用上游参数名 `asin`、`country`，并固定 `mode: "cache"`。
- 响应解析：优先读取 MCP 的 `structuredContent`；否则从 `content` 的文本块中解析 JSON 对象。
- 错误处理：
  - 地址格式或商品标识无效时抛出 `OBJECT_INVALID_REF`。
  - 上游提示认证、API Key、付费计划或权限问题时抛出 `OBJECT_AUTH_REQUIRED`。
  - 上游提示 404、找不到商品时抛出 `OBJECT_NOT_FOUND`。
  - 其他上游错误抛出 `UPSTREAM_ERROR`。
- 返回前检查记录为空或不是对象的情况，避免把空壳响应当成商品数据。

### `shopping`

- 绑定：`logimu_b68d7dcf_shopping`
- 用途：搜索商品候选。
- 参数转换：`query` 规范化为单行并作为 `q`，`country` 固定为 `us`。
- 响应解析：递归查找上游响应中带有 `product_id` 的对象，按商品 ID 去重；从商品行读取 `title`、`price`、`rating`、`review_count`、`observed_at` 等已声明字段生成单行文本。
- 引用生成：只生成 `logimu-b68d7dcf@product=us:<ASIN>` 引用；搜索阶段不读取商品详情。
- 未生成集合对象，也不预取后续页面或关联对象。

## 部署说明

1. 将三个文件放入 ASG 扩展包：`asg-extension.json`、`index.mjs`、`gateway.yaml`。
2. `gateway.yaml` 已声明两个 HTTP MCP 源，均指向 `https://api.logimu.com/mcp`：
   - `logimu_b68d7dcf_product`：绑定原生工具 `product`，用于对象读取。
   - `logimu_b68d7dcf_shopping`：绑定原生工具 `shopping`，用于匿名搜索。
3. 两个源均使用 `adapter_only: true`，由扩展的 `mcp_sources` 引用。
4. 网关需要支持远程 MCP HTTP 传输、按源配置请求头以及 `env:变量名` 形式的环境变量占位。

## 凭据要求

- 搜索源没有配置认证请求头，使用 Logimu 的匿名 `shopping` 免费通道，不需要 API Key。免费额度由上游控制，文档说明为每天 5 次搜索。
- `product`、`price`、`stock` 商品读取源需要 Logimu 付费计划的 API Key，并通过环境变量 `LOGIMU_API_KEY` 注入。网关按 `X-API-KEY: <该环境变量的值>` 发送。
- 部署时不要把真实密钥写入仓库或配置文件，只在运行环境设置 `LOGIMU_API_KEY`。
- 上游文档说明：缓存商品读取按每次约 0.5 credit 计费；免费搜索通道不适用于商品档案读取。

## 未实测情况与限制

- 本适配器未在本次交付中连接真实 Logimu 端点实测；仓库中的上游实现是用于工具枚举的内省桩，实际服务托管在远程 HTTP 端点。
- 示例 ASIN `B07YYJRXQR` 来自 Logimu 公开文档；是否能成功读取取决于该商品在对应市场是否已有缓存记录以及请求账号的额度状态。
- 搜索固定美国站，未提供按国家切换搜索的入口；其他国家商品读取可通过对象引用中的国家代码完成。
- 搜索响应中分组容器的具体层级未在证据中完整展开，因此采用递归查找带 `product_id` 的对象并去重；若上游实际返回结构或文本格式发生变化，搜索可能返回空候选或解析错误。
- `price` 和 `stock` 是商品档案的视图类型，不是独立上游端点；因此会返回完整商品记录，而不是裁剪后的单字段记录。
- 对象读取固定使用 `mode: "cache"`，不会为用户触发实时页面抓取；没有缓存的新商品可能返回未找到。
- 错误分类基于上游错误文本中的认证、权限、404 等关键词；若上游修改错误信息，分类可能退化为通用 `UPSTREAM_ERROR`。
