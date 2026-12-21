# DocLoom 适配器（docloom-8b3afab9）

## 上游与地址

- 上游：DocLoom MCP，版本 `0.1.1`。
- 仓库：`https://github.com/veltraxlabs-gif/docloom-mcp`。
- 远端 MCP 地址：`https://docloom.veltraxlabs.workers.dev/mcp`，传输方式为 Streamable HTTP。
- 平台归属：GitHub 上的 DocLoom 项目；适配器身份为 `docloom-8b3afab9`，二者不混用。

## 提供的对象

- `pdf`：地址形式为 `docloom-8b3afab9@pdf=<PDF URL>`。调用上游 PDF 转 Markdown 能力，返回转换结果；若上游仅返回文本，则规范化为 `{ url, markdown }`。
- `table`：地址形式为 `docloom-8b3afab9@table=<PDF URL>`。调用上游表格抽取能力，返回表格结果；若上游仅返回文本，则规范化为 `{ url, tables }`。该对象通过 `document` 关联回同一 PDF 的 `pdf` 对象。

不提供 `gif` 对象：材料中的功能描述只包含 PDF、HTML、纯文本转 Markdown、表格抽取和财务计算校验，未给出 GIF 相关能力、工具或 Schema；仓库所有者名称中的 `gif` 不足以证明存在可独立寻址的 GIF 业务对象。

不提供搜索能力：材料未给出可搜索资源或列表工具。

## 部署

将 `gateway.yaml` 合并到网关配置，并部署 `asg-extension.json` 与 `index.mjs`。两个上游原生工具分别绑定为：

- `docloom_8b3afab9_pdf` → `pdf_to_markdown`
- `docloom_8b3afab9_table` → `extract_tables`

适配器只读，不调用写操作。

## 凭据要求

上游支持无凭据的演示调用，按 IP 限流；正式或高频使用可配置 DocLoom API Key。配置方式为取消 `gateway.yaml` 中 `headers` 的注释，并设置环境变量 `DOCLOOM_API_KEY`，值为完整的 `Bearer dl_...`。仓库和本文件中不包含实际凭据。

## 未实测情况与限制

- 材料未提供上游的 `tools/list`、输入 Schema 和输出 Schema。`pdf_to_markdown`、`extract_tables` 两个工具名以及入参 `{ url }` 是依据上游功能描述推断的，未进行在线实测；部署前应核对上游实际工具名、参数名和返回结构，如有差异需同步调整 `gateway.yaml` 和 `index.mjs`。
- 上游要求可公开访问的 PDF URL；需要登录或带私有签名的文档链接未覆盖。
- 已实现鉴权错误和未找到错误到 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 的映射，但真实错误文案未经实测。
- 未验证上游对扫描版 PDF、超大文件、表格识别精度和超时的实际表现。
- 未提供基于该上游的搜索入口。
