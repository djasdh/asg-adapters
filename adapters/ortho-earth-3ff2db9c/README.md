# Ortho Earth 适配器

## 上游

- 适配器 ID：`ortho-earth-3ff2db9c`
- 上游 MCP：Ortho Earth，注册表名称 `io.github.kenjiyoshidahome2026-bit/ortho-earth`
- 代码仓库：`kenjiyoshidahome2026-bit/ortho-earth`，MCP 包位于 `packages/mcp`
- npm 包：`@ortho-earth/mcp@0.1.0`
- 上游远程地址：`https://www.ortho-earth.com/mcp`，传输方式为 Streamable HTTP
- 本地启动方式（备选）：`npx -y @ortho-earth/mcp@0.1.0`，要求 Node.js 18 或更高版本

材料来自注册表元数据、`packages/mcp/README.md`、`package.json` 及 `server.js`、`tools.js` 节选。上游是只读资料服务，回答取自 `www.ortho-earth.com` 每次部署重建的机器可读文件。

## 本适配器提供的对象

| 对象类型 | 地址格式 | 示例 | 上游工具 | 内容 |
|---|---|---|---|---|
| `facts` | `ortho-earth-3ff2db9c@facts=current` | `ortho-earth-3ff2db9c@facts=current` | `get_facts` | 当前版本、发布日期、包、许可证和官方示例兼容性统计 |
| `setup` | `ortho-earth-3ff2db9c@setup=<route>` | `ortho-earth-3ff2db9c@setup=vite`、`ortho-earth-3ff2db9c@setup=html` | `get_started` | 已测试的接入步骤和文件内容 |
| `api` | `ortho-earth-3ff2db9c@api=<名称>` | `ortho-earth-3ff2db9c@api=createGlobe`、`ortho-earth-3ff2db9c@api=flyTo`、`ortho-earth-3ff2db9c@api=GlobeOptions` | `lookup_api` | API 的 TypeScript 声明及文档注释 |
| `apps` | `ortho-earth-3ff2db9c@apps=all` | `ortho-earth-3ff2db9c@apps=all` | `list_apps` | 使用 Ortho Earth 构建的应用和演示目录 |

每个引用都可独立冷启动读取，不依赖搜索、工具列表、会话或历史调用。`setup` 仅接受文档列出的 `vite`、`html`；`api` 仅接受 TypeScript 标识符形式的名称。对象数据来自上游 `structuredContent`；没有该字段时解析文本内容中的 JSON，若不是 JSON 对象则以 `content` 保存原文。上游返回数组时规范化为 `items`。上游工具报错时抛出异常；对 `setup`、`api` 的“未找到”类错误标记为 `OBJECT_NOT_FOUND`，其余标记为 `UPSTREAM_ERROR`，未知地址标记为 `OBJECT_INVALID_REF`。

未声明 `search` 能力，也未绑定 `check_compat`、`search_docs`、`view_link`。

## 部署与网关

`gateway.yaml` 为每个原生工具分别绑定一个 `mcp` 实例，并全部列入 `ortho-earth-3ff2db9c.mcp_sources`。默认使用上游远程 Streamable HTTP 端点，无需安装 Node.js 包，也不需要额外的请求头。

本地部署或网关无法直接访问公网时，可把各来源的 `transport` 改为：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "@ortho-earth/mcp@0.1.0"]
```

`timeout_ms` 为 30000。若上游结构调整导致 HTTP 传输要求额外头，应在网关层按平台要求配置，不要写入任何实际密钥。

## 凭据要求

不需要 API key、账号、Cookie 或 OAuth。上游 README 明确说明只读且无密钥。`gateway.yaml` 不含任何实际凭据，也没有 `headers` 或环境变量占位符。

## 未实测情况

- 未实际请求 `https://www.ortho-earth.com/mcp`，未安装或运行 npm 包；以上结论来自提供的文档和源码节选。
- `get_facts`、`list_apps` 按无参数工具调用；`get_started` 的 `route: "vite" | "html"` 在 README 中有明确记载。
- `lookup_api` 的参数键在节选中没有完整 inputSchema；本实现依据该工具按 API 名称查询的语义，以 `{ name }` 调用，并传入文档列出的 `createGlobe`、`flyTo`、`GlobeOptions` 等符号名。若上游实际参数键不是 `name`，该对象需要按真实 Schema 调整。
- 未对上游响应字段做硬编码或伪造；实际字段、是否使用 `structuredContent`、错误文本以及无效 API 名称的具体报错均未实测，因此 Schema 使用 `additionalProperties: true`，仅强制校验适配器自己附加的 `route` 或 `name`。
- `apps` 目前是目录级对象，不拆分单个应用引用；材料未给出可对单个应用冷启动回查的工具或稳定 ID 格式。
- `check_compat` 和 `search_docs` 的返回行没有已知的按 ID 回查工具，无法保证搜索命中可生成可解析引用；`view_link` 的输入 Schema 未在节选中出现，因此均未实现。
