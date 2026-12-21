# paper-fetch-mcp 适配器

## 上游与地址

- 上游项目：`Amano-Tooko/paper-fetch-mcp`，PyPI 包 `paper-fetch-mcp`，版本 `0.1.3`。
- 上游地址：https://github.com/Amano-Tooko/paper-fetch-mcp
- 适配器 ID：`io-github-amano-tooko-paper-fetch-dc2ad632`
- 论文引用格式：`io-github-amano-tooko-paper-fetch-dc2ad632@paper=<DOI>`
- 示例：`io-github-amano-tooko-paper-fetch-dc2ad632@paper=10.1038/nphys1170`

## 对象与能力

- `paper`：按 DOI 读取论文。实现调用上游 `paper_fetch`，固定传入 `check_only: true`，不下载 PDF、不落盘，也不调用 `paper_fetch_url`、`paper_fetch_many` 等可能写文件的工具。
- 搜索：实现调用上游 `paper_search`，把结果中带 DOI 的论文转为 `paper` 引用。没有 DOI 的条目不会生成不可解析的引用。
- 未提供 `pdf` 对象：上游文档中的 PDF 获取需要下载并写入 `papers/`，不符合本适配器只读约束。

## 凭据要求

- 上游文档要求设置环境变量 `UNPAYWALL_EMAIL`，用于 Unpaywall API。本适配器只通过 `env:UNPAYWALL_EMAIL` 占位，不包含实际邮箱。
- `paper_fetch` 在缺少该变量时会失败，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。
- 机构订阅直连依赖运行环境的出口 IP，只在对应学校或机构网络内可能成功，不是适配器能够保证的能力。
- `paper_search` 按上游文档走 Crossref 或 OpenAlex；是否需要邮箱以上游实际实现为准。

## 部署与启动

网关使用 `uvx paper-fetch-mcp@0.1.3` 启动上游 stdio MCP 服务，并分别绑定 `paper_search` 与 `paper_fetch` 两个原生工具。需要本机可执行 `uvx` 并能访问 PyPI 及上游数据源。

启动前设置 `UNPAYWALL_EMAIL`，例如由部署平台注入环境变量。适配器不读取或写入文件，不另外安装依赖。

## 未实测说明

- 本次交付未实际运行上游服务，也未用真实 DOI 或关键词完成端到端验证。
- 输入材料只给出了工具名、参数和说明，没有给出 `paper_search`、`paper_fetch` 的正式输出 Schema。实现因此对 `structuredContent` 或文本形式的 JSON 做通用解析，并从对象中寻找论文数组及 DOI 字段；如果上游实际返回非 JSON 文本或不同的字段结构，搜索或读取可能返回 `OBJECT_INVALID_RESPONSE`。
- `check_only` 的响应字段以本次材料描述为据，未实测其是否包含 `available`、`found`、`success` 等标记；未出现这些标记时，实现会原样返回上游对象，不伪造字段。
- 对需要订阅、反爬限制或只有非开放获取版本的论文，实际可用性取决于运行网络与机构权限。
