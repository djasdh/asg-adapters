# Pain Spotter 适配器

- 适配器 ID：`pain-spotter-e00f04a4`
- 上游：PainSpotter MCP，远端 Streamable HTTP 地址 `https://painspotter.ai/mcp/`
- 上游版本：`1.1.0`
- 对象：`product`，表示一个 PainSpotter 商业机会（opportunity）的详情

## 地址与调用

```text
pain-spotter-e00f04a4@product=<opportunity-id>
```

适配器把 `<opportunity-id>` 作为 `id` 参数调用网关绑定的源 `painspotter_get_opportunity`，对应上游原生工具 `get_opportunity`。成功时返回上游机会对象，类型为 `product`，数据放在 `data` 中；不会生成其他对象引用或关联链接。

示例 `pain-spotter-e00f04a4@product=opportunity-id` 只展示可解析的地址格式，不代表真实存在的机会 ID。

## 部署与凭据

网关配置使用远端 HTTP MCP 传输，并在请求头中通过 `env:PAINSPOTTER_API_KEY` 注入凭据。启动网关前设置环境变量：

```bash
export PAINSPOTTER_API_KEY="你的 PainSpotter API Key"
```

凭据需从 `https://painspotter.ai/account` 获取，格式为 `psk_live_` 开头。上游要求必须携带 `X-API-Key`；匿名请求不可用。根据上游文档，免费 Key 可以调用 `get_opportunity`，每次消耗 1 个配额单位，Pro 和 Business Key 也可用。仓库和本适配器不包含任何实际凭据。

## 能力范围

- 已提供：按机会 ID 读取单个 `product` 对象。
- 未提供搜索能力：上游存在 `query_opportunities`，但文档标明需要 Pro 及以上套餐，且节选未给出该工具的输入或输出 Schema，因此没有猜测参数实现搜索。
- 上游的博客、分类概览、趋势主题和主题详情不属于本次任务声明的 `product` 对象，未纳入适配器。
- 仅调用只读的 `get_opportunity`，不调用任何写操作。

## 未实测说明

本适配器在交付时未经真实调用验证：没有可用的 PainSpotter API Key，也没有执行网关联调。上游节选未展示 `get_opportunity` 的完整输入 Schema，实现按常见字段名 `id` 传递机会标识；如果实际工具参数名或 ID 形式不同，需要根据真实响应调整 `index.mjs` 中的调用参数。错误码映射依赖上游错误文本中的鉴权或未找到提示；未识别的上游错误统一返回 `OBJECT_UNAVAILABLE`。
