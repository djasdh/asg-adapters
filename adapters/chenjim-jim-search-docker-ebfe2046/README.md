# jim-search 适配器

适配器身份：`chenjim-jim-search-docker-ebfe2046`。上游部署平台为 Docker；平台与适配器身份分开记录。

## 上游与地址

- 上游仓库：`chenjim/jim-mcp-search-docker`。
- 上游提供统一的网页搜索与正文抓取服务，HTTP API 与 MCP 共用同一进程。
- MCP 地址（docker compose 默认）：`http://127.0.0.1:17492/mcp`，传输方式为 Streamable HTTP。
- 本适配器只调用上游 MCP 的两个只读工具：`web_search` 和 `web_scrape`，不调用任何写操作。

## 对外能力

### 网页搜索

注册搜索入口 `gateway.search:chenjim-jim-search-docker-ebfe2046`。查询会调用 `web_search`，只返回上游实际给出的 HTTP/HTTPS 结果，不伪造条目。

每条结果：

- `text` 为单行的标题、摘要和 URL。
- `ref` 为对应的文档引用，可用于继续读取正文。

### 文档正文

对象类型：`document`。

引用格式：

```text
chenjim-jim-search-docker-ebfe2046@document=<base64url(URL)>
```

示例：

```text
chenjim-jim-search-docker-ebfe2046@document=aHR0cHM6Ly9leGFtcGxlLmNvbS8
```

该示例解码为 `https://example.com/`，对应一次 `web_scrape` 抓取，返回上游提取的 `markdown`、抓取通道和状态。上游报告失败、无正文或返回格式异常时，适配器抛错，不会把失败包装成文档对象。URL 仅允许 `http` 和 `https`，内网与元数据地址由上游抓取服务继续拦截。

## 部署

1. 按上游仓库 README 配置并启动服务，确认 `http://127.0.0.1:17492/health` 可访问。
2. 上游容器默认监听 `17492` 端口，MCP 路径为 `/mcp`。
3. 将本目录的 `gateway.yaml` 合并到网关配置，并设置下面列出的网关环境变量。
4. 如果网关与上游不在同一主机网络命名空间，把 `gateway.yaml` 中的 MCP 地址改为网关实际可达的地址。通过主机名或局域网地址访问时，还要满足上游的 Host 白名单与 DNS 重绑定保护配置。
5. 上游搜索质量取决于其自身配置的搜索源：Brave、Tavily、Parallel、Firecrawl、百度、DeepSeek 等按上游配置与额度参与；DuckDuckGo 可作为无密钥兜底。未配置第三方密钥不等于搜索一定不可用，但可用性与结果质量由上游决定。

## 凭据要求

- 默认部署下，上游的 `/search`、`/scrape`、`/mcp` 都需要 token；本适配器按启用鉴权配置。
- 上游通过 `JIM_SEARCH_AUTH_TOKEN` 配置 token。
- 网关通过环境变量 `JIM_SEARCH_MCP_API_KEY` 注入同一个 token，不含 `Bearer ` 前缀；`gateway.yaml` 使用上游支持的 `X-API-Key` 请求头传递。
- 仓库与配置中不包含实际凭据，也不包含真实 token。
- 如果按上游说明显式留空 token，则仅在可信本机场景下才会关闭鉴权；这需要相应调整网关头配置，不属于本适配器的默认配置。

## 未实测情况

- 未在本环境启动上游 Docker 服务，未执行真实的 token 鉴权、MCP 握手、网页搜索和正文抓取。
- 实现依据为上游 README、`src/main.py` 和 `src/mcp_server.py` 中公开的工具名称、参数与响应结构。
- 上游第三方搜索源和正文抓取通道的可用性、延迟、配额与反爬行为未在本适配器中验证。
