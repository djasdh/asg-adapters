# Perigon 新闻适配器（perigon-ffc1dff5）

## 上游

- 服务：Perigon 官方托管 MCP（`io.github.goperigon/perigon-mcp-server`）
- 仓库：https://github.com/goperigon/perigon-mcp-server
- 端点：`https://mcp.perigon.io/v1/mcp`
- 传输：Streamable HTTP
- 版本依据：注册表 revision `893c8679036eeba033be951b2e87f3f66f53aaed`

## 凭据与鉴权

Perigon 托管端点要求 `Authorization: Bearer <token>`。Bearer 值可以是：

- Perigon OAuth 登录后取得的 MCP access token；
- 在 https://perigon.io/dev/keys 创建的 Perigon API key。

在 `gateway.yaml` 中，`Authorization` 使用 `env:PERIGON_AUTHORIZATION`。部署时把环境变量 `PERIGON_AUTHORIZATION` 设为完整的请求头值，即包含 `Bearer ` 前缀：

```text
PERIGON_AUTHORIZATION=Bearer <token>
```

不要把任何实际 token 写入仓库或配置文件。适配器本身不发起 OAuth 授权流程，交互式登录需在外部完成；也可改用 API key 直接配置。无凭据时上游调用失败会映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

| 对象类型 | 地址 | 说明 |
| --- | --- | --- |
| `collection` | `perigon-ffc1dff5@news=<URL 编码查询词>[&page=N][&size=M]` | 新闻搜索结果集合，`data.items` 为 `article` 引用记录，支持 `links.next` / `links.prev` 翻页 |
| `article` | `perigon-ffc1dff5@article=<articleId>` | 单篇文章，按文章 ID 读取 |
| `company` | `perigon-ffc1dff5@company=<domain>` | 公司实体，按规范化域名（如 `openai.com`）读取，并链接到关于该公司的新闻集合 |

示例：

```text
perigon-ffc1dff5@news=climate%20change
perigon-ffc1dff5@news=artificial%20intelligence&page=2&size=20
perigon-ffc1dff5@article=example
perigon-ffc1dff5@company=openai.com
```

文章示例中的 `example` 仅演示地址格式，不是实际存在的文章 ID。

## 搜索能力

提供搜索入口 `gateway.search:perigon-ffc1dff5`。搜索实现会调用上游新闻检索，把结果转为 `article` 引用和单行文本；空查询、上游错误和鉴权错误返回 `{ok:false, latencyMs, error}`。

## 上游调用映射

- `search_news`：用于新闻检索和按 `articleId` 定位文章。
- `search_companies`：用于按域名查询公司实体。

只读使用上述检索工具，不暴露或调用监控创建、编辑、删除等写操作。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 片段合并到网关配置，保持扩展 ID 为 `perigon-ffc1dff5`。
3. 设置环境变量 `PERIGON_AUTHORIZATION`。
4. 启动网关并确认两个 `mcp` 源可连接到 `https://mcp.perigon.io/v1/mcp`。

## 未实测情况

本次交付未联网、未使用任何 Perigon 凭据实测。提供的材料包含端点、鉴权方式和“articles / stories / companies / journalists / monitors / stats”等能力描述，但节选未包含完整的 Tools 章节、工具 JSON Schema 和真实响应样例。因此部署前需要核对：

- 上游工具名是否为 `search_news`、`search_companies`；
- 新闻检索参数是否为 `query`、`page`、`size`，文章过滤参数是否为 `articleId`；
- 响应数组字段是否为 `articles` / `results` / `items` / `companies` 等适配器已兼容的常见字段；
- 公司记录中是否包含可匹配的 `domain` / `website` 字段。

若线上工具名或参数不同，需要同步调整 `gateway.yaml` 中的 `tool` 以及 `index.mjs` 顶部的工具常量和调用参数。OAuth 场景下还需确认网关是否支持直接消费已获取的 Bearer access token。
