# Outbound System B2B 数据适配器

## 上游与地址

- 上游：Outbound System — Unlimited B2B Data MCP
- 仓库：`Outbound-System/b2b-data-mcp`
- 远端 MCP 地址：`https://api.data.outboundsystem.com/mcp`
- 传输：Streamable HTTP
- 适配器 ID：`outbound-system-unlimited-b2b-data-f53dc1ea`
- 提供能力：`search`、`mcp`
- 对象类型：`contact`、`email`、`database`

本适配器只读，只使用 `enrich_person` 和 `search_people` 两个上游工具，不调用导出、批量补充或其他写操作。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. 在网关环境中设置 `OUTBOUND_SYSTEM_AUTHORIZATION`。
3. 将该值配置为完整的请求头内容，例如 `Bearer <你的 Outbound System API Key>`。
4. 启动或重载 ASG 网关，确认 `outbound_people_search` 与 `outbound_person_enrich` 两个 MCP source 已加载。
5. 运行环境需要能够访问 `https://api.data.outboundsystem.com/mcp`。

YAML 中只使用 `env:NAME` 占位，不包含实际密钥。不要把真实密钥写入仓库文件。

## 凭据要求

- 上游文档支持 OAuth 2.1 或 `Authorization: Bearer <API_KEY>`。
- 本适配器通过网关的静态 HTTP 请求头接入，因此需要可用的 Outbound System API Key。
- 环境变量 `OUTBOUND_SYSTEM_AUTHORIZATION` 的值必须包含 `Bearer ` 前缀和 API Key。
- 未配置、密钥无效、权限不足、订阅或配额受限时，解析调用会抛出 `OBJECT_AUTH_REQUIRED` 或上游错误。
- 本适配器未实现 OAuth 2.1 的浏览器授权和动态客户端注册流程。
- 搜索与补充是否消耗线索额度取决于上游套餐，使用前应确认账号权限和配额。

## 可寻址对象

### `contact`

通过 LinkedIn 主页地址或工作邮箱冷启动调用 `enrich_person`：

- `outbound-system-unlimited-b2b-data-f53dc1ea@contact=linkedin=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fsatyanadella`
- `outbound-system-unlimited-b2b-data-f53dc1ea@contact=email=satya.nadella%40microsoft.com`

返回：

- `data.identifier.kind`：`linkedin` 或 `email`
- `data.identifier.value`：规范化后的定位值
- `data.profile`：上游返回的联系人档案
- 如需邮箱关联，`links.email` 指向对应的 `email` 对象

### `email`

按邮箱定位联系人，并返回邮箱视图：

- `outbound-system-unlimited-b2b-data-f53dc1ea@email=satya.nadella%40microsoft.com`

返回：

- `data.address`：规范化邮箱
- `data.profile`：上游返回的联系人档案
- `links.contact` 指向以该邮箱定位的 `contact` 对象

### `database`

表示按筛选条件得到的人群集合视图，底层调用 `search_people`，`data.items` 为联系人引用记录。

示例：

```text
outbound-system-unlimited-b2b-data-f53dc1ea@database=people;title=VP%20Sales;industry=Software%20Development;country=United%20States;verified=true;has_cell=true
```

支持的筛选项：

- 字符串：`title`、`seniority`、`department`、`country`、`state`、`city`、`zip`、`industry`、`email_provider`
- 整数：`min_employees`、`max_employees`、`limit`、`offset`
- 布尔：`verified`、`has_email`、`has_cell`

说明：

- `limit` 默认 `10`，实现最多发送 `50`。
- 返回 `links.next` 和 `links.prev` 表示翻页关系。
- 若上游响应提供 `total`、`total_count`、`totalCount` 或 `total_results`，适配器会据此判断是否还有下一页；否则在返回行数等于 `limit` 时给出下一页。
- 结果行若既没有可用 LinkedIn 主页地址，也没有可用邮箱，则不会生成不可解析的引用，该行会被跳过。

## 搜索能力

搜索入口 ID：`gateway.search:outbound-system-unlimited-b2b-data-f53dc1ea`

查询支持两种写法：

1. 直接输入职位关键词，例如：`VP Sales`，适配器将其作为 `title` 发给 `search_people`。
2. 使用与 `database` 相同的 `key=value; key=value` 筛选表达式，例如：

```text
title=VP Sales; industry=Software Development; country=United States; verified=true
```

搜索结果是联系人引用和单行文本，文本由上游返回的姓名、职位、公司和邮箱组成，换行会被压成空格。搜索只覆盖联系人，不覆盖公司或其他上游工具。

## 接口依据与未实测情况

本适配器仅依据给定的固定任务、服务器描述和 README 节选编写，未提供完整的 MCP 工具 `inputSchema`，也未进行线上实测。

因此需要特别验证：

- 未使用真实 API Key 调用过上游，未确认当前账号、套餐和配额可用。
- 未验证静态 Bearer 请求头与 OAuth 之外的访问方式是否适用于当前部署。
- `search_people` 的筛选参数名依据节选中的工具说明和 CLI 示例命名，尤其是 `seniority`、`department`、`state`、`city`、`zip`、`email_provider`、`max_employees`、`has_email` 等字段，需要以线上工具 Schema 为准。
- `enrich_person` 依据文档使用 `linkedin_url` 与 `email` 字段发起定位，未实测这两个字段名及单字段调用的响应结构。
- 响应解析对常见包装字段和联系人字段做了兼容，但未验证上游实际返回的档案字段、邮箱字段、分页字段和错误文本。
- `database` 的偏移翻页依赖上游接受 `limit` 与 `offset`；如果上游使用游标分页，需要调整后再使用。
- 示例中的 LinkedIn 地址和邮箱是公开的示例定位值，未确认它们是否存在于该上游数据库或有可用档案。

在接入生产环境前，应使用有效凭据至少实测一次 `contact`、`email`、`database` 以及搜索入口，并根据真实响应修正字段映射。
