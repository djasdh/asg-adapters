# delegance-business-insurance-48dfd0c4

本扩展包把 Delegance Business Insurance 的上游 MCP 工具收敛为可冷启动读取的业务对象。没有声明通用搜索能力：材料中可用的公开读取工具都是按明确风险参数查询，不是按自由文本检索候选；需要登录的保单读取也依赖账户上下文，不是全网搜索。

## 业务对象与输入

### `price`

地址示例：

`delegance-business-insurance-48dfd0c4@price?coverages=general_liability&state=TX&description=commercial%20bakery`

输入：

- `coverages`：必填，可重复，也可用逗号分隔多个险种。支持 `general_liability`、`workers_comp`、`bop`、`property`、`cyber`、`professional_liability`、`commercial_auto`、`umbrella`、`management_liability`、`executive_liability`、`employment_practices`、`fiduciary_liability`、`crime`。
- `state`：必填，两字母州代码。
- `description`：可选，业务描述。
- `naics_code`：可选，六位 NAICS 代码。
- `annual_revenue`：可选，美元年收入，非负数字。

输出：`{ type: "price", data }`，`data` 为上游 `indicative_quote` 返回的对象，可能包含承运人食欲和指示性保费区间；区间可能为空。该结果不是可绑定报价，也不需要 API Key。

上游工具与转换：直接调用 `indicative_quote`。适配器把地址查询串解析为 `{ coverages, state, description?, naics_code?, annual_revenue? }`，与上游风险 Schema 对齐；上游工具内部再转换为接口字段。

### `appetite`

地址示例：

`delegance-business-insurance-48dfd0c4@appetite?coverages=general_liability&state=TX&description=commercial%20bakery`

输入、校验与 `price` 相同。

输出：`{ type: "appetite", data }`，`data` 为上游 `check_appetite` 返回的承运人承保意愿对象，不需要 API Key，不提交任何业务。

上游工具与转换：直接调用 `check_appetite`，参数转换与 `price` 相同。

### `capability`

地址示例：

`delegance-business-insurance-48dfd0c4@capability?state=NY&coverage=gl`

输入：

- `state`：必填，两字母州代码。
- `coverage`：必填，上游文档给出的险种简称，如 `gl`、`wc`、`bop`、`cyber`、`property`、`auto`、`umbrella`、`professional`、`bond`、`flood`。
- `naics`：可选，六位 NAICS 代码。
- `size`：可选，`small` 或 `mid`。
- `employees`：可选，非负整数。
- `revenue`：可选，美元年收入，非负数字。

输出：`{ type: "capability", data }`，`data` 为上游 `check_capability` 返回的对象，通常给出即时报价、持牌经纪人放置或暂不支持的判断及下一步提示。不需要 API Key。

上游工具与转换：直接调用 `check_capability`，适配器校验并降为小写 `coverage`，其余可选参数按上游字段名传递。

### `policy-book`

地址示例：

`delegance-business-insurance-48dfd0c4@policy-book?status=active`

输入：

- `status`：可选，`active`、`expired` 或 `all`，缺省为 `active`。

输出：`{ type: "policy-book", data }`，`data` 保留上游列表响应中的其他字段，并规范化为包含 `status`、`count` 和 `policies` 数组的对象。`policies` 内是上游返回的保单行，行内标识仅用于 Agent 展示或后续自行处理，本适配器不生成不可解析的单保单引用。

上游工具与转换：调用 `list_policies`，参数为 `{ status }`。若上游返回数组则包装为保单集合对象；若返回 `{ policies: [...] }` 则补充 `status` 与 `count`。凭证由 `gateway.yaml` 中该工具实例的 `DELEGANCE_API_KEY` 环境变量提供；未配置或 Key 无效时，上游错误 `api_key_required` 会映射为 `OBJECT_AUTH_REQUIRED`。

## 错误与校验

- 地址不是 `<type>?<query>`、缺少必填参数、州代码不是两位、NAICS 不是六位、数值非法、险种不在支持列表、保单状态非法：抛出 `OBJECT_INVALID_REF`。
- `policy-book` 未配置有效 API Key：抛出 `OBJECT_AUTH_REQUIRED`。
- 上游返回 `isError`：读取错误文本中的 `error.message` 并抛出读取失败；若文本不是 JSON，则使用原始文本。
- 上游响应没有 `structuredContent` 时，从第一条 `text` 内容解析 JSON；解析失败则报错。
- 不把上游错误的 `isError` 结果当作业务对象返回。

## 上游工具清单

网关私有源逐个绑定原生工具，每个工具一个独立的 stdio 实例：

- `check_appetite`
- `check_capability`
- `indicative_quote`
- `list_policies`

未暴露的工具及原因：

- `get_api_key` 只返回注册命令和环境变量说明，不返回实际 Access Token，因此不伪造 `access-token` 对象。
- `start_quote`、`submit_quote_answers` 会创建或提交真实报价并依赖本机保存的报价令牌，不属于只读冷启动读取。
- `quote_status` 依赖 `start_quote` 在本机保存的令牌，无法仅凭地址冷启动。
- `generate_coi` 和 `licensing_*` 工具会写入、提交或要求专门的许可账户权限，不是本次业务对象所需的只读查询。
- 托管远端可能还有更多账户动作工具，但材料只足以确认上述 stdio 工具的参数和返回约束，因此不猜测未提供的工具名与 Schema。

## 部署

将四个文件放入 ASG 扩展目录，入口为 `index.mjs`，清单 `id` 为 `delegance-business-insurance-48dfd0c4`。`gateway.yaml` 的 `extensions` 键与清单 `id` 完全一致，`mcp_sources` 均属于 `search.sources`。每个源使用 `npx -y @delegance/cli@0.5.2 mcp` 启动上游 stdio MCP 服务；运行环境需要 Node.js 与 npm，首次调用需要能访问 npm 仓库并下载该固定版本包。单次工具调用超时为 30 秒。

## 凭据要求

- `price`、`appetite`、`capability`：不需要 API Key，但受上游无 Key 限额约束；超限或网络失败会作为读取失败返回。
- `policy-book`：需要 `DELEGANCE_API_KEY`。可在网关进程环境中设置，网关会把它传给 `delegance_list_policies` 实例；不要写入仓库或 README。材料给出两种取得方式：通过 `npx -y @delegance/cli signup --email <工作邮箱> --first <名> --last <姓> --accept-terms` 完成邮箱验证后取得 Key，或使用已有 Key。浏览器登录和本机凭据文件属于 CLI 的本机行为，本适配器不依赖它们。
- 公开工具不要求登录；`policy-book` 的登录条件是有效 API Key。

## 未实测情况

没有在真实网络中执行这些工具调用，也没有可用的 `DELEGANCE_API_KEY`。已验证的是地址解析、参数校验和错误分支的代码结构；上游响应字段未硬编码，只原样传递或规范化 `policies` 数组。`indicative_quote` 的保费区间、`check_appetite` 和 `check_capability` 的具体嵌套字段以实际返回为准；`list_policies` 的集合形状依据上游 stdio 工具及 CLI 中的 `{ policies }` 解构推断，若实际响应结构不同会明确报错。无 Key 限额、网络超时和 API Key 权限范围也未实测。
