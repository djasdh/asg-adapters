# books-papers-7a9ffb85

面向图书与论文检索的单源适配器。只提供两类业务原子能力：一次搜索返回候选，一次对象读取返回指定对象。所有上游访问都是只读的，不提供下载、落盘、阅读器或导出能力。

## 业务能力

### 搜索

搜索入口为 `gateway.search:books-papers-7a9ffb85`，业务输入为查询字符串，可带召回数量 `recallLimit`。输出为单行候选列表，每行包含候选类型、可直接读取的引用、标题、作者、年份和来源。候选类型为 `book` 或 `paper`。

搜索只返回候选，不预取候选详情，也不把近似匹配当成指定对象。

### 对象读取

支持三种对象：

- `book`：图书书目记录。
- `paper`：论文书目记录。
- `citation`：指定文献在指定样式下的格式化引文。

引用地址格式：

- `books-papers-7a9ffb85@book=<标识>`
- `books-papers-7a9ffb85@paper=<标识>`
- `books-papers-7a9ffb85@citation=<样式>:<标识>`

标识由上游返回或由公开的 ISBN、DOI 等文献标识构成。`citation` 地址中的样式为业务参数，未写样式时默认使用 `apa`。已知引用可以直接冷启动读取，不依赖之前的搜索、工具列表或会话。

## 输入、输出与上游调用

| 业务操作 | 业务输入 | 业务输出 | 上游工具 | 关键转换 |
| --- | --- | --- | --- | --- |
| 搜索 | `query`，可选 `recallLimit` | `book`、`paper` 候选引用与单行摘要 | `search` | 将 `query` 和限制数量传给上游；从 `structuredContent` 或文本 JSON 中收集 `results`、`items`、`books`、`papers` 等容器；按类型与标识生成引用；同一引用去重。 |
| 读取图书或论文 | `book=<标识>` 或 `paper=<标识>` | 上游详情对象，必要时带 `links.citation` | `get_details` | 解析地址得到类型和标识，以 `{ id }` 调用上游；必要时从 `book`、`paper`、`item`、`result`、`data` 包裹层取出对象；存在 DOI 时仅生成 APA 引文链接，不预取引文。 |
| 读取引文 | `citation=<样式>:<标识>` | 含 `identifier`、`style`、`citation` 等字段的对象 | `get_citations` | 解析样式和标识，以 `{ id, style }` 调用上游；兼容字符串结果、`citation`、`formatted`、`text` 或数组首项等返回形态。 |

上游失败不会伪装成对象数据：搜索返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`；对象读取按错误内容抛出 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR`。

## 上游来源与部署

上游为 `@jmrp.io/libgen-mcp@2.2.1`，通过 stdio 启动。`gateway.yaml` 为 `search`、`get_details`、`get_citations` 分别建立独立且 `adapter_only` 的绑定，全部归入扩展 `books-papers-7a9ffb85` 的 `mcp_sources`。启动方式为：

```text
npx -y @jmrp.io/libgen-mcp@2.2.1
```

网关启动时需要允许 `npx` 获取该固定版本包，并允许上游访问图书镜像及论文元数据来源。`gateway.yaml` 仅设置非敏感的请求超时环境变量 `LIBGEN_MCP_TIMEOUT`，未写入任何实际凭据。上游注册信息列出的其他可选环境变量包括 mirror、下载目录和超时；本适配器只读，未设置下载目录。

## 凭据与网络条件

注册信息未显示该上游的基础搜索、详情和引文能力需要 API Key 或登录凭据，因此基础使用不需要配置凭据。若部署网络无法访问上游镜像或元数据服务，或上游对来源实施访问限制，读取可能失败；错误信息中出现认证、401、403 等线索时会映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测说明

本包未连接真实上游做端到端实测。给定材料能够确认上游包名、版本、服务描述、仓库结构，以及 `search`、`get_details` 等工具命名线索；但节选未包含这三个工具的完整 JSON Schema 和真实响应样例。因此代码对参数名 `query`、`limit`、`id`、`style`，以及 `structuredContent` 和 `content[].text` 两种返回通道做了兼容解析，部署后仍应以实际 `tools/list` 和上游响应复核。示例中的 ISBN `9780262033848` 和 DOI `10.1038/nature14539` 是公开真实文献标识，但未实测该上游是否直接接受它们；如果上游只接受其内部标识，应使用搜索结果生成的 `book` 或 `paper` 引用。默认引文样式为 `apa`，实际可用样式取决于上游引文工具。
