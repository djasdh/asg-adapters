# Apify Extractly Space 论文与注册公司适配器

适配器 ID：`jobs-events-companies-google-sheets-40bab7bd`。

## 上游

- 注册表条目：`io.github.spase-scu/extractlyspace-data-tools`
- 上游仓库：<https://github.com/spase-scu/extractlyspace-mcp>
- 托管 MCP 地址：`https://mcp.apify.com`
- 本次接入的两个原生工具：
  - `academic-papers-search`：检索 OpenAlex、Crossref、arXiv、PubMed 的论文，按 DOI 合并。
  - `company-registry-search`：按名称或注册号检索英国、法国、挪威、芬兰、捷克注册处及 GLEIF 的公司记录。

给定材料不包含各工具的输入/输出 Schema。其余五个工具（Company Jobs、German Jobs、Luma Events、Steam Games、Google Sheets）没有在本次适配中猜测参数或返回结构，因此未映射；Google Sheets 的写入能力也不在只读适配范围内。

## 对象与地址

- `jobs-events-companies-google-sheets-40bab7bd@paper=<URL 编码的 DOI>`
  - 示例：`jobs-events-companies-google-sheets-40bab7bd@paper=10.1038%2Fnature14539`
  - 解析时用 DOI 重新查询 `academic-papers-search`，并匹配返回记录中的 DOI。
- `jobs-events-companies-google-sheets-40bab7bd@company=<URL 编码的 lei:<LEI> 或 reg:<注册号>>`
  - 示例：`jobs-events-companies-google-sheets-40bab7bd@company=lei%3AHWUPKR0MPOU8FGXBT394`
  - 解析时用 LEI 或注册号重新查询 `company-registry-search`，并匹配返回记录中的 LEI 或注册号。

对象解析不依赖之前的搜索、会话或工具列表，可直接从 ref 冷启动读取。

## 搜索

搜索入口 id 为 `gateway.search:jobs-events-companies-google-sheets-40bab7bd`，同时查询论文和公司注册处，按来源交错返回结果。搜索结果中的 `ref` 均指向上述两个对象类型；没有 DOI 的论文或没有 LEI/注册号的公司不会生成不可解析的引用。

单个来源失败时，只要另一个来源返回结果，搜索仍返回成功；所有来源都失败且无结果时返回 `ok:false`。

## 凭据与部署

1. 在运行网关的环境中设置 `APIFY_TOKEN`，值为 Apify API token。该 token 通过 `Authorization: Bearer ...` 发送给上游。不要在 YAML、代码或 README 中写入真实 token。
2. 上游也支持客户端 OAuth 登录，但本网关片段固定使用环境变量 token。
3. 将 `gateway.yaml` 中的 `search.sources` 合并到网关现有 sources，将 `extensions` 下的配置合并到 extensions。
4. 将 `asg-extension.json` 与 `index.mjs` 放入适配器目录。上游按返回结果计费，具体价格以 Apify Store 当前页面为准。

## 未实测与注意事项

- 未使用真实 Apify 账号执行 `tools/list` 或实际工具调用，也未验证线上超时、配额和计费行为。
- 给定节选没有工具 Schema；实现按工具说明使用统一的 `query` 查询参数，并按 Apify 动态 Actor 工具的常见命名填写 `extractlyspace--<actor>`。上线前应以线上工具列表和 Schema 校验工具名、`query` 字段及实际返回字段。
- 适配器只读，不调用任何写入或导入工具。
