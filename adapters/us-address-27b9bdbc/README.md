# US Address API 适配器

## 上游与用途

- 上游服务：US Address API（`dev.usaddress/us-address-api`）
- 上游仓库：<https://github.com/MomentsInTheCloud/us-address-api>
- 上游 MCP 地址：`https://api.usaddress.dev/mcp`（Streamable HTTP）
- 官网：<https://usaddress.dev>

本适配器提供美国地址的自动补全、标准地址校验和按地址片段搜索。适配器只读，不调用注册、密钥创建、密钥删除等写操作。

## 部署配置

`gateway.yaml` 直接连接托管在 `https://api.usaddress.dev/mcp` 的远端 MCP，无需本地安装 npm 包。两个上游原生工具分别绑定为：

- `autocomplete_address` → 搜索源 `us_address_autocomplete`
- `validate_address` → 校验源 `us_address_validate`

## 凭据要求

上游说明称无需 API Key 即可开始使用，匿名调用有每日免费额度。因此默认配置不带任何认证头，部署后无需凭据即可尝试匿名读取。额度耗尽或触发限流时，上游调用会失败，搜索返回 `ok: false`，对象解析抛出上游错误；认证失败会标记为 `OBJECT_AUTH_REQUIRED`。

上游还支持可选的 `Authorization: Bearer tk_…` 密钥以获得更高额度，但本适配器不包含任何实际密钥，也未在部署片段中强制注入该请求头，以免缺少环境变量时破坏匿名访问。需要认证额度的部署可在两个 `transport` 中自行增加：

```yaml
headers:
  Authorization: "env:US_ADDRESS_API_KEY"
```

密钥只能保存在部署环境中，不要写入配置或代码。

## 对外对象与定位方式

- `address=<URL 编码地址文本>`：冷启动时直接调用地址校验，不依赖搜索历史。返回标准 `formatted`、表单用 `components`、`match`、经纬度等；上游判定 `none` 时抛出 `OBJECT_NOT_FOUND`。`partial` 表示门牌位置为估算值，仍作为地址对象返回。
- `collection=<URL 编码地址前缀>`：冷启动时调用自动补全并返回最多 10 条候选，`items` 中每一项的 `ref` 指向可独立解析的 `address` 对象。上游没有为该接口提供分页游标，因此不生成 `next`/`prev`。
- 搜索能力 `gateway.search:us-address-27b9bdbc`：读取自动补全结果，返回指向 `address` 的引用和单行候选文本。`recallLimit` 会被限制在 1–10，默认 8；查询为空或上游失败时返回 `ok: false`。

`ref` 中的文本使用 URL 编码，不使用上游不存在的地址 ID。候选结果中的标准地址文本再交由校验接口解析，因此引用可以跨会话冷启动。

## 未实测情况

当前材料未包含上游 `tools/list` 或实际调用记录，本适配器未对线上服务执行真实请求。原生工具名 `autocomplete_address`、`validate_address`，输入字段 `query`/`limit` 与 `address`，以及成功响应中 `suggestions`、`result` 的包裹结构，是按公开文档中的自动补全与校验语义接入的，尚待实际连通验证。若真实上游的工具名或输入 Schema 不同，应以实际 MCP 工具列表为准调整 `gateway.yaml` 的 `tool`、来源键以及 `index.mjs` 中的参数和响应解析；目前不能保证匿名额度可用性或响应格式与假设完全一致。
