# WebClaw 网页正文适配器

## 上游与身份

- 适配器 ID：`mcp-0xmassi-webclaw-d950bc73`
- 上游仓库：[0xMassi/webclaw](https://github.com/0xMassi/webclaw)
- 版本基线：`v0.7.11`，仓库 revision `0af17bee1b61d4ad685a5fa88971db6476b5864c`
- 上游形态：提供 CLI、MCP Server、提取引擎和自托管服务的网页抓取工具；本适配器只接入其 MCP Server 的网页抓取能力。
- 适配器与平台身份分开：`mcp-0xmassi-webclaw-d950bc73` 是适配器身份，`webclaw-mcp` 和 `scrape` 是上游平台侧的启动命令与工具名。

## 暴露对象

### `document`

一条 `document` 代表一个按 URL 抓取、清洗后的网页正文，适合作为 RAG 或大模型上下文直接使用。

地址格式：

```text
mcp-0xmassi-webclaw-d950bc73@document=<url>
```

可冷启动调用的示例：

```text
mcp-0xmassi-webclaw-d950bc73@document=https://example.com
```

地址也接受经过 `encodeURIComponent` 编码的 `http%3A...` 形式。仅支持 `http` 和 `https` URL。`resolve` 直接使用 URL 调用上游，不依赖之前的搜索、列表、会话或工具发现结果。

返回数据字段：

- `url`：实际抓取的网页地址；上游未回传时使用请求地址。
- `content`：清洗后的正文，通常为 Markdown 或纯文本；为空时视为上游失败。
- `title`：网页标题，上游提供时返回。
- `format`：正文格式，如 `markdown`、`text`、`html`。
- `metadata`：上游返回的附加元数据对象，存在时原样透传。

该对象不声明 `links`：网页正文中的普通超链接不自动转换成其他 `document` 引用，避免产生未经确认的可解析引用。

## 调用链与参数处理

1. `resolve` 解析 `document=<url>`，校验协议并规范化 URL。
2. 通过 `ctx.mcp.call('webclaw_scrape', { url }, { signal })` 调用网关绑定的原生工具 `scrape`。
3. 网关通过 stdio 启动 `webclaw-mcp`，由其访问目标网页。
4. 适配器读取 `structuredContent`；若没有，则解析 `content[].text` 中的 JSON；若仍是纯文本，则把该文本作为 `content`。
5. 响应优先从 `markdown`、`content`、`text`、`body`、`html` 中取正文；若上游把结果包在 `{ "data": ... }` 中，则先解包再取正文。

错误码：

- `OBJECT_INVALID_REF`：地址不是 `document=<http(s) URL>`，或 URL 非法。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明需要认证或权限不足。
- `OBJECT_NOT_FOUND`：上游错误文本表明目标不存在。
- `OBJECT_UPSTREAM_ERROR`：其他上游错误、响应为空或没有正文。

## 部署

1. 在网关所在主机安装 `webclaw-mcp`，并确保 `webclaw-mcp` 在网关进程的 `PATH` 中：

   ```bash
   cargo install --git https://github.com/0xMassi/webclaw.git --tag v0.7.11 --locked webclaw-mcp
   ```

   也可以使用上游发布的对应版本二进制，只要可执行文件名为 `webclaw-mcp` 且在 `PATH` 中。

2. 将 `gateway.yaml` 片段合并到网关配置。片段只绑定一个名为 `webclaw_scrape` 的源，对应上游工具 `scrape`，传输方式为本地 stdio。

3. 确认网关进程可以向 `webclaw-mcp` 提供其所需的环境变量；不要把任何密钥写入仓库或 `gateway.yaml`。

## 凭据要求

本适配器本身不注入凭据，`gateway.yaml` 中也没有密钥项。按仓库说明，自托管或本地运行的 `webclaw-mcp` 使用上游开源提取引擎完成网页抓取，不需要为本适配器额外配置账号。

如果部署时把 `webclaw-mcp` 配置为转发到托管 API，或上游二进制要求额外环境变量，应由网关主机通过环境变量提供；本适配器不假设具体变量名，也不在材料中附带任何实际凭据。

## 未实测与已知边界

- 本次交付没有对上游 `webclaw-mcp` 做实时调用或端到端联网验证；`document=https://example.com` 是按公开仓库说明给出的无凭据示例。
- 上游摘录只给出了仓库定位、CLI 抓取示例和 `webclaw-mcp` 的存在，没有附完整 MCP 工具清单或工具参数 Schema。实现按上游网页抓取语义绑定工具名 `scrape`，传入参数 `url`，并假定默认返回清洗后的正文。部署前应以实际 `v0.7.11` 的 `webclaw-mcp` 工具清单核对；若工具名不同，需要同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 的 `SCRAPE_SOURCE`。
- 任务元数据中的 `model` 与 `api` 在本仓库摘录中没有可对应的、可独立寻址的上游业务记录，因此没有声明这两个对象，避免用空壳或猜测接口冒充数据。
- 未实现搜索：摘录没有给出上游搜索工具名、参数、分页方式或可公开查询的示例，因此不声明 `provides: ["search"]`，也不提供搜索入口。
- 适配器只读，只调用网页抓取工具，不调用写操作或任务提交类工具。
