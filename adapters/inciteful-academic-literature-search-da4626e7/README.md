# Inciteful 学术文献检索适配器

## 上游

- 服务：Inciteful Academic Literature Search（`com.incitefulmed/academic`）。
- 仓库：`inciteful-xyz/inciteful-mcp`，给定修订 `ea1bab3f8a96602d9190a5ac46b9af182a8bfb46`。
- 远端 MCP 地址：`https://incitefulmed.com/academic/mcp`。
- 传输：Streamable HTTP，服务端版本 `0.1.1`。
- 本适配器只读地使用 `search_literature`、`get_papers`、`export_citations` 三个上游工具。

## 提供的对象与能力

- `paper`：通过 `get_papers` 读取 OpenAlex 文献记录。引用格式为 `<adapterId>@paper=<DOI 或 OpenAlex 工作 ID>`。
- `citation`：通过 `export_citations` 获取指定文献的 BibTeX 或 RIS 引用文本，并返回指向对应 `paper` 的 link。引用格式为 `<adapterId>@citation=<bibtex|ris>:<DOI 或 OpenAlex 工作 ID>`。
- 搜索：`gateway.search:inciteful-academic-literature-search-da4626e7` 调用 `search_literature`，按主题返回可独立解析的文献 ref。召回数量限制在 1 到 100 之间，默认 10。

## 凭据要求

上游公开服务不需要 API Key、登录、Cookie 或额外请求头，`gateway.yaml` 中没有配置认证信息。若部署环境要求出站网络白名单，需要允许访问 `https://incitefulmed.com`。上游存在按调用方的限流，触发时工具会返回错误。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 部署到支持 ASG 0.6.2 的网关环境。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置；三个上游工具各自对应一个 `mcp_sources` 绑定。
3. 保持适配器 ID `inciteful-academic-literature-search-da4626e7` 与清单、地址示例一致。
4. 网关需要能够访问 `https://incitefulmed.com/academic/mcp`。

## 未实测说明

本交付未在编写环境内对远端 MCP 做联网实测，内容依据给定修订的 README、工具表和源码节选实现。`get_papers`、`export_citations` 的参数使用 `paper_ids`，搜索使用 `query` 与 `limit`；若上游后续版本调整参数名或返回结构，需要同步更新实现并重新验证。上游工具返回错误时会作为错误上抛或返回 `{ok:false}`，不会伪装成空对象或正常结果。
