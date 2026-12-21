# DOS Legal Core 越南法律适配器

## 上游与身份

- 适配器 ID：`dos-legal-core-vietnamese-law-75110adf`
- 上游服务：DOS Legal Core (Vietnamese Law MCP)，注册名 `ai.dos/law`
- 上游仓库：`DOS/Luat`
- 上游版本：`0.24.0`
- 上游 MCP 地址：`https://api.dos.ai/mcp/law`
- npm 包：`@dos.ai/law@0.24.0`
- 适配器只读，不调用写入、修改或删除操作。

平台身份与适配器身份分开：`ai.dos/law` 是上游 MCP 服务身份，`dos-legal-core-vietnamese-law-75110adf` 是本适配器身份。

## 地址与对象

- 法律文件：`dos-legal-core-vietnamese-law-75110adf@law=<文号或文件标识>`
- 文号引证：`dos-legal-core-vietnamese-law-75110adf@citation=<法律文号>`

示例使用越南《劳动法典》文号 `45/2019/QH14` 展示格式；该示例未在本次交付中在线验证是否命中。地址中的参数会进行 URL 解码，包含空格或特殊字符时应使用编码形式。

`law` 返回上游检索记录。`citation` 返回文号对应的检索匹配记录并提供指向 `law` 的链接；它不构成法律效力、修订状态、合规性或适用性的结论。两个对象均可通过已知引用冷启动解析，不依赖先前搜索或会话。

## 搜索能力

适配器提供 `gateway.search:dos-legal-core-vietnamese-law-75110adf`，用于检索越南法律文件。结果引用使用上游记录中的文号、文件编号、ID、slug 或标题作为可解析键，文本中的换行会合并为单行。

## 部署与凭据

上游要求 DOS.AI API Key（`dos_sk_...`，在 `https://app.dos.ai` 获取）。部署时设置环境变量 `DOS_API_KEY`，不要把密钥写入仓库或配置文件。当前无凭据时不保证可读取；缺少或无效凭据会返回鉴权错误（适配器错误码 `OBJECT_AUTH_REQUIRED`）。

`gateway.yaml` 使用 npm 包的 stdio 桥接启动：

`npx -y -p @dos.ai/law@0.24.0 dos-law-check mcp-proxy`

该进程通过环境变量读取 `DOS_API_KEY`，再连接上游 Streamable HTTP MCP。部署环境需要 Node.js、npm 与访问上游及 npm 仓库的网络。

如改用远端 MCP，可直接连接 `https://api.dos.ai/mcp/law`，并按上游要求发送 `Authorization: Bearer <DOS_API_KEY>` 与 `MCP-Protocol-Version: 2025-03-26`；不要把真实密钥写入 YAML，应使用 `env:` 占位。

## 未实测事项

本次材料只包含 Server 注册元数据与 README 节选，未包含 `mcp/tools.json` 正文，也未进行在线调用。`gateway.yaml` 将检索绑定到工具名 `search_law`，实现按 `{query, limit}` 传参并从 `structuredContent` 或 JSON 文本中读取 `results`、`items`、`documents`、`hits`、`laws` 或 `data` 下的结果数组。部署前必须用实际 MCP `tools/list` 与 `inputSchema` 核对工具名、入参和响应字段；如上游名称或参数不同，需要同步调整 `gateway.yaml` 的 `tool` 以及 `index.mjs` 的检索调用参数。`citation` 的校验语义、分页、响应字段和实际鉴权行为均未实测。
