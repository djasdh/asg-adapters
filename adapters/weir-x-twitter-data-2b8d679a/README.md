# Weir X (Twitter) 数据适配器

- 适配器 ID：`weir-x-twitter-data-2b8d679a`
- 上游：Weir: X (Twitter) data API（MCP Registry `io.weirapp/weir`，仓库 `tarun-khatri/weir-mcp`）
- 上游地址：`https://api.weirapp.io/mcp`（Streamable HTTP，远端托管服务）

## 对象与地址

| 类型 | 地址格式 | 示例 | 上游工具 |
| --- | --- | --- | --- |
| `post` | `weir-x-twitter-data-2b8d679a@post=<post_id>` | `weir-x-twitter-data-2b8d679a@post=20` | `get_x_post` |
| `profile` | `weir-x-twitter-data-2b8d679a@profile=<handle>` | `weir-x-twitter-data-2b8d679a@profile=OpenAI` | `get_x_user` |
| `thread` | `weir-x-twitter-data-2b8d679a@thread=<post_id>` | `weir-x-twitter-data-2b8d679a@thread=20` | `get_x_thread` |
| `api` | `weir-x-twitter-data-2b8d679a@api=<usage\|limits>` | `weir-x-twitter-data-2b8d679a@api=usage` | `get_usage` / `get_limits` |

`thread` 对象会附带指向同一 ID 的 `post` 链接。所有对象均为只读公开数据读取，不调用任何写操作。

## 搜索

搜索能力通过 `gateway.search:weir-x-twitter-data-2b8d679a` 暴露，底层调用 `search_x`，支持 X 搜索运算符（如 `from:`、`lang:`、`-is:retweet`）。返回结果直接映射为 `post` 引用；无法从响应中识别帖子 ID 的记录会被跳过。

## 部署

本适配器不运行本地进程，也不需要 `npx` 或 npm 依赖。由网关加载 `asg-extension.json` 与 `index.mjs`，并按 `gateway.yaml` 将六个只读 MCP 工具分别绑定到远端 `https://api.weirapp.io/mcp`。

`gateway.yaml` 中的鉴权头使用 `Authorization: "env:WEIR_API_KEY"`，由网关在运行时从环境变量注入。

## 凭据要求

上游需要 Weir 账号或 API 凭据：交互式 MCP 客户端首次使用可走 OAuth；无头网关场景使用 Weir API key 作为 Bearer token。部署时设置环境变量 `WEIR_API_KEY`，其值应为 `Bearer <Weir API key>`（不要把真实密钥写入仓库或配置文件）。

未提供凭据或凭据无效时，上游会返回鉴权错误，适配器会将其映射为 `OBJECT_AUTH_REQUIRED`。由于上游没有匿名读取能力，本适配器没有无凭据即可成功读取的示例；请先在网关环境中配置 `WEIR_API_KEY`。

## 未实测与限制

- 本适配器依据给定的 README、仓库节选和 MCP Registry 元数据编写，未连接真实上游，也未实测任何工具调用。
- 给定材料没有提供各工具的完整入参 Schema 与响应 Schema。实现根据“工具接受粘贴链接或 ID”的说明，对常见参数名做顺序尝试，并用通用字段提取响应中的帖子 ID、作者与正文；若真实 Schema 的字段名不同，需要按实际上游 Schema 调整 `postArgs`、`profileArgs`、`threadArgs` 及结果解析逻辑。
- 仅覆盖 `search_x`、`get_x_post`、`get_x_thread`、`get_x_user`、`get_usage`、`get_limits`；未适配回复、引用、文章、Spaces、Lists、monitors 等其他上游工具。
- 搜索时会按 `recallLimit` 请求 1–100 条结果，默认 20 条；如上游不接受 `limit` 参数，会退化为仅传查询词并依赖上游默认数量。
