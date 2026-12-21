# Atlas Red 思维导图 ASG 适配器

## 上游

- 上游：Atlas Red mind maps，MCP 注册名 `com.atlas-red/mind-map`。
- 地址：`https://app.atlas-red.com/mcp`，Streamable HTTP 传输，使用 OAuth 2.0。
- 官方文档：`https://atlas-red.com/mind-map-mcp`。
- 上游是托管服务，不需要本地安装包或本地运行上游进程。

## 对象与能力

- `map`：Atlas Red 账户中的一张思维导图。引用形如 `atlas-red-mind-maps-acfe7948@map=Q4%20plan`。解析时先通过 `list_maps` 按完整标题定位地图，再通过 `get_map` 读取地图内容。
- `map_list`：固定地址 `atlas-red-mind-maps-acfe7948@map_list=all`，返回当前账户全部地图的引用条目。
- 搜索：使用上游只读工具 `search_maps` 按文本搜索，结果转换为 `map` 引用。地图标题是引用键，因此搜索命中节点时也会归并到所属地图。
- 未声明 `chat` 和 `note`：公开资料没有给出可独立读取聊天记录或笔记的工具，也没有对应对象地址。为避免伪造对象，本适配器只提供可由地图工具独立寻址和读取的业务对象。

## 部署

将本目录中的适配器文件部署到网关扩展目录，并将 `gateway.yaml` 片段合并到网关配置中。片段为三个只读原生工具分别建立实例：

- `list_maps`
- `get_map`
- `search_maps`

三个实例都固定指向托管地址 `https://app.atlas-red.com/mcp`。

## 凭据要求

- 所有地图工具都作用于个人 Atlas Red 账户，需要登录授权；Free 账户即可使用，但没有匿名公开读取接口。
- 在网关运行环境中设置 `ATLAS_RED_TOKEN`。其值应为完整的 HTTP `Authorization` 头值，例如 `Bearer <OAuth 访问令牌>`。
- 不要把令牌写入 `gateway.yaml` 或本目录文件。令牌过期或被撤销后需要重新获取；未授权时适配器会抛出 `OBJECT_AUTH_REQUIRED`。

## 未实测情况与限制

- 没有使用真实 Atlas Red 账户或访问令牌进行在线实测，因此未验证当前服务端的实际响应结构。
- 公开 README 只列出了工具名称，没有提供工具级输入 Schema。当前实现按常见约定向 `search_maps` 发送 `query`；`get_map` 先尝试 `map_id`，遇到参数类错误时依次尝试 `mapId` 和 `id`。上线前应使用真实账户核对这些字段。
- 引用使用地图标题而不是地图 ID，因为公开材料没有给出可用的地图 ID 样例。地图改名后旧引用会失效；若账户中存在同名地图，解析会命中列表中的第一张同名地图。
- 对 `list_maps`、`search_maps`、`get_map` 的响应做了多种常见字段形态的兼容解析，但仍以上游真实返回为准。
