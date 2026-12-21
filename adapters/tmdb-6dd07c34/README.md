# TMDB 电影适配器（tmdb-6dd07c34）

## 上游

- 仓库：[Grinv/tmdb-mcp](https://github.com/Grinv/tmdb-mcp)，修订 `41a14b8a8e8eb399430c9a0da2d59454cccfe521`
- npm 包：`tmdb-mcp@0.15.0`，通过 stdio 提供 MCP 服务，需要 Node.js >= 22.18
- 上游默认连接 TMDB 官方 API（`https://api.themoviedb.org`），由包内 `TMDB_API_TOKEN` 配置

## 地址与对象

- 对象类型：`movie`（单部 TMDB 电影）
- 引用格式：`tmdb-6dd07c34@movie=<TMDB 数字电影 ID>`
- 示例：`tmdb-6dd07c34@movie=550`
- `resolve` 直接按 ID 调用上游 `get_movie`（传入数字 `id`），不依赖搜索历史或会话。返回对象为上游电影详情，带关系链接时由网关按标准处理；本适配器不伪造额外引用。
- 搜索：`gateway.search:tmdb-6dd07c34` 调用 `search_movies`（传入 `query`），把上游结果映射为 `tmdb-6dd07c34@movie=<id>` 引用，单条文本包含片名、年份和简介，自动折叠换行。召回数受 `recallLimit` 限制（默认 10，最多 20）。空关键词返回 `invalid` 错误；上游错误返回 `api` 错误。

## 部署

网关片段见 `gateway.yaml`，使用两个独立 MCP 源实例（`get_movie`、`search_movies`），启动方式为：

```
npx -y tmdb-mcp@0.15.0
```

需要网关在启动环境中提供 `TMDB_API_TOKEN`。若运行环境无外网，需预先缓存该 npm 包。没有使用远端 HTTP 传输，因为上游仅发布 stdio 包。

## 凭据要求

- 必需：`TMDB_API_TOKEN`，即 TMDB v4 的“Read Access Token”（作为 Bearer Token 使用），可在 themoviedb.org 的 API 设置页获取，并自行设置到网关进程的环境变量或密钥管理系统中。配置文件里只有 `env:TMDB_API_TOKEN` 占位符，不含任何实际凭据。
- 可选：`OMDB_API_KEY`（启用 IMDb/Rotten Tomatoes/Metacritic 评分补全）、`TMDB_LANGUAGE`、`TMDB_REGION`。本适配器未绑定这三个变量，上游使用默认 `en-US`、`US`；如需要，可在网关的源配置 `env` 中追加同名 `env:` 占位。
- 所有能力均需登录/凭据：上游启动和任何工具调用都依赖 TMDB Token，不存在无凭据可成功读取的公开示例。

## 能力边界

- 上游失败时：错误文本含令牌/401 相关字样映射为 `OBJECT_AUTH_REQUIRED`，含 not found/404 字样映射为 `OBJECT_NOT_FOUND`，其余为 `OBJECT_UPSTREAM_ERROR`；非对象响应为 `OBJECT_INVALID_RESPONSE`。
- 仅注册只读工具 `get_movie` 与 `search_movies`，未接入任何写操作。
- 只实现可查证的 `movie` 对象；注册信息中的 `database` 未体现为独立可寻址业务对象，因此未声明。

## 未实测说明

本适配器依据仓库 README、`package.json`、`src/index.ts`、`src/server.ts` 等节选编写，编写环境没有 `TMDB_API_TOKEN`，也未实际启动 `tmdb-mcp@0.15.0`。因此以下内容尚未通过真实调用验证：`get_movie` 的入参字段确为 `id`、`search_movies` 的入参字段确为 `query`、以及两者返回的 JSON 包装形态（已兼容 `structuredContent` 与文本 JSON，并从 `results`/`movies`/`items`/`data` 或顶层数组提取搜索结果）。若真实工具 Schema 与此不同，需按上游实际 Schema 调整调用参数与结果字段。
