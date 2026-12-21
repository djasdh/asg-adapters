# Golviva 单源适配器（golviva-59739af2）

## 上游与地址

- 上游：Golviva 托管的只读 MCP 服务，仓库为 `target1m/golviva-mcp`，版本信息为 `2.3.0`。
- 上游 MCP 地址：`https://api.golviva.com/mcp`。
- 数据领域：足球联赛积分榜、足球新闻，以及上游其他足球数据。
- 本适配器只调用只读工具，不调用任何写操作；不声明搜索能力，因为材料未证明存在无需登录的公开搜索。

## 可寻址对象

- `table`：地址形如 `golviva-59739af2@table=premier-league`，可加 `?season=2025`。适配器将其转换为对 `get_league_table` 的调用，参数为 `league` 和可选的 `season`，并原样返回结构化结果。
- `news`：地址为 `golviva-59739af2@news=latest`。适配器调用 `get_news` 获取最新足球新闻集合；单篇新闻作为返回数据中的内嵌内容提供，材料没有给出稳定的单篇寻址方式，因此未虚构文章 ID 或文章地址。

## 凭据要求

Golviva 是 OAuth/登录保护的远端 MCP，所有有效数据读取都需要账户授权，不能匿名成功读取。可用 Golviva 个人 API Key 作为 Bearer token：

1. 登录 `https://golviva.com/mcp#account` 创建个人 API Key；该 Key 只显示一次，可随时撤销。
2. 在运行环境中设置 `GOLVIVA_AUTHORIZATION`，其值为完整的请求头值，例如 `Bearer fvk_...`。不要把真实 Key 写入配置文件、README 或代码。
3. `gateway.yaml` 通过 `Authorization: "env:GOLVIVA_AUTHORIZATION"` 引用该环境变量。

缺少、过期或无效的 Token 会导致上游拒绝调用；适配器会将其映射为 `OBJECT_AUTH_REQUIRED`（能识别到鉴权错误文本时）。账户可能有每日免费调用额度。

## 部署方式

将三个文件按插件目录部署，即 `asg-extension.json`、`index.mjs` 和 `gateway.yaml`，并确保 `index.mjs` 作为 ESM 模块加载。把 `gateway.yaml` 片段合并到网关配置，并把 `golviva-59739af2` 扩展绑定到两个 MCP 源 `golviva_get_league_table`、`golviva_get_news`。

运行网关的环境必须提供 `GOLVIVA_AUTHORIZATION`。若使用 OAuth 客户端流程，应改由支持 OAuth 的网关侧配置提供等效 Authorization 头；本片段不保存任何客户端密钥。

## 未实测情况与边界

- 编写环境没有 Golviva 凭据，因此未对真实上游进行在线调用实测，也未验证账户额度、具体联赛标识和响应字段。
- 材料中的 README 仅为节选，未给出 `get_news`、`get_league_table` 的完整输入输出 Schema；工具名、`league`/`season` 参数和“无参数调用 `get_news` 获取最新新闻”的映射需在有凭据的环境中按实际上游 Schema 核对。若上游实际参数名或工具名不同，应调整 `index.mjs` 与 `gateway.yaml`，而不是假定本适配器已在线验证。
- 适配器不提供搜索入口，也不提供单篇新闻的冷启动地址；`news=latest` 返回的是新闻集合，`table` 的联赛和赛季地址是可直接 `resolve` 的冷启动地址，不依赖先前搜索、工具列表或会话。
- 上游返回文本而非 `structuredContent` 时，适配器只接受可解析为 JSON 的文本；无法解析时返回 `OBJECT_UPSTREAM_FORMAT`，不把工具错误或非结构化文本冒充业务数据。
