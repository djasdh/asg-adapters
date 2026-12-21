# Dacrel 法国与欧盟法律适配器

适配器 ID：`dacrel-droit-fran-ais-ue-date-et-v-r-210433a6`。

## 上游

- 上游 MCP：`com.dacrel/legal-search`，名称 **Dacrel — Droit français & UE, à date et vérifiable**，版本 `0.1.1`。
- 上游仓库：`https://github.com/dacrel/mcp`，本适配器基于材料中给出的修订 `1e1f6bc90cc4bcb9bff394d3ee0d3d6567a4ee25`。
- 托管远程地址：`https://mcp.dacrel.com/mcp`，传输类型为 Streamable HTTP，使用 OAuth 2.1（PKCE）。
- 本网关片段没有直接绑定该远程 HTTP 地址：托管入口的 OAuth 浏览器授权流程未在本适配器中实现或验证。片段改用同一上游项目提供的本地 `stdio` 入口 `dacrel-mcp stdio`，通过 API Key 访问。

## 对象与地址

提供两个可独立寻址的只读对象，并提供一个搜索入口：

- `law`：以 Dacrel 返回的精确 `doc_id` 定位法律文献。
  - 地址格式：`dacrel-droit-fran-ais-ue-date-et-v-r-210433a6@law=<doc_id>`
  - 示例：`dacrel-droit-fran-ais-ue-date-et-v-r-210433a6@law=LEGITEXT000006070721`
  - 读取链：`get_documents_batch({ doc_ids: [doc_id] })`，从响应中匹配同一 `doc_id` 的文献记录。
- `citation`：以自然语言法律引文定位一次引文核验。
  - 地址格式：`dacrel-droit-fran-ais-ue-date-et-v-r-210433a6@citation=<URL 编码的引文>`
  - 示例：`dacrel-droit-fran-ais-ue-date-et-v-r-210433a6@citation=Article%201240%20du%20code%20civil`
  - 读取链：`verify_citations({ citations: [引文] })`，返回单条核验记录。
- 搜索：调用 `search_law({ query, mode: "fast" })`，把带 `doc_id` 的结果转换为可再次寻址的 `law` 引用。只使用文档中明确列出的 `fast` 模式，不启用需要更多额度的 `hybrid` 模式。`recallLimit` 只在本地截断结果，不向上游传递未经确认的分页或数量参数。

所有操作均为只读；未绑定 `diff_versions`、`check_in_force` 或其他可能产生写操作的上游工具。未发现可确认的、无需任何凭据即可读取业务数据的示例，因此不声明匿名读取能力。

## 部署与凭据

1. 在网关运行环境中安装上游本地二进制（需要 Rust 1.85+）：

   ```bash
   cargo install --git https://github.com/dacrel/mcp --rev 1e1f6bc90cc4bcb9bff394d3ee0d3d6567a4ee25
   ```

2. 确认 `dacrel-mcp` 在网关进程的 `PATH` 中。
3. 在网关进程环境中设置 `DACREL_API_KEY`。密钥在 `dacrel.com/compte` 创建，本文件和 YAML 均不保存实际密钥；`gateway.yaml` 仅使用 `env:DACREL_API_KEY` 占位。
4. 如果只能访问托管远程地址，需要由支持 OAuth 2.1 的 MCP 客户端直接连接 `https://mcp.dacrel.com/mcp`；当前片段不包含 OAuth 配置。

未设置或无效的凭据应由上游拒绝；适配器会把上游返回的认证类错误映射为 `OBJECT_AUTH_REQUIRED`，搜索错误返回 `kind: "auth"`。

## 未实测说明

- 当前没有可用凭据，未对上游执行真实调用，以上读取链和搜索链均未实测。
- 材料给出了工具名称与用途，但没有给出 `search_law`、`get_documents_batch`、`verify_citations` 的完整输入 Schema 及全部响应字段。实现按材料中可确认的用途使用 `query`、`mode`、`doc_ids`、`citations` 等请求字段，并兼容若干常见结果字段（`doc_id`/`docId`/`id`、`documents`/`results`/`items`/`hits` 等）；部署前应以实际上游 Schema 和一次真实响应核对参数及字段名。
- `law` 示例使用公开的法国《民法典》Légifrance 文献 ID，`citation` 示例使用真实法律引文；由于未实测，不能保证该 ID 在特定上游版本中一定可读取。
- 未验证未认证演示额度、速率限制、额度耗尽行为，以及托管 OAuth 与网关的兼容性。
