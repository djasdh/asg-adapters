# 校招宝 · 中国校园招聘岗位数据适配器

适配器 ID：`mcp-5ce5a89e`

## 上游

- 名称：校招宝 · 中国校园招聘岗位数据（`cn.com.xiaozhaobao/xiaozhaobao`）
- 上游地址：`https://xiaozhaobao.com.cn/mcp`
- 传输方式：远端 Streamable HTTP，无需本地启动进程
- 上游版本：`1.0.1`
- 仓库：`https://github.com/kknee-dev/recruit-hub`

## 凭据要求

上游声明免 API Key、免注册、只读，因此本适配器不配置任何请求头或密钥，也不提供 `access-token` 类对象。若上游后续调整访问策略，网关需按 `OBJECT_AUTH_REQUIRED` 错误补充处理；本文件不包含任何实际凭据。

## 提供的对象

- `mcp-5ce5a89e@job=<岗位ID>`：通过 `get_job_detail` 读取岗位详情；若结果含公司名，会附带指向企业档案的 `company` 链接。
- `mcp-5ce5a89e@company=<公司名称>`：通过 `get_company_profile` 读取企业校招档案。公司名需按 URL 编码放在地址中，适配器内部会解码，网关也会补全适配器前缀。
- `mcp-5ce5a89e@deadlines`：通过 `list_urgent_deadlines` 读取临近截止岗位，返回 `collection`，`data.items` 中只放入能定位到岗位 ID 的引用；无法定位的行会被过滤。
- `mcp-5ce5a89e@stats`：通过 `get_stats` 读取平台汇总统计。

这些对象均不依赖先前的搜索、会话或历史结果，已知引用即可冷启动读取。上游工具列表中的 `search_campus_jobs` 用于搜索能力，不单独作为对象暴露。

## 搜索

入口导出搜索引擎 `gateway.search:mcp-5ce5a89e`。搜索时调用 `search_campus_jobs`，将结果转为 `{ref, text}` 列表，文本压成单行，引用为可继续 `resolve` 的岗位地址。空查询返回失败，上游错误返回 `{ok:false, error:{kind:'api', message}}`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 的同名片段合并到网关配置，保留 5 个上游工具绑定，并将它们列入 `extensions.mcp-5ce5a89e.mcp_sources`。
3. 重启网关后，可通过岗位、企业、截止提醒和统计引用访问；搜索由 `search` 入口路由。

## 实现说明与未实测情况

- 本交付未在运行中的网关和上游上实测，未验证具体岗位 ID、公司名是否存在于当前线上库。
- 材料只给出上游工具名和简介，未附输入、输出 JSON Schema。实现按工具职责传参，并对常见参数名和常见响应包装字段做兼容尝试与解析；若线上真实字段或参数名不同，应以实际工具 Schema 和响应为准调整 `TOOLS` 与字段常量。
- 岗位 ID 示例 `10001` 仅表示地址格式，实际可用 ID 请以搜索或截止提醒返回的引用为准。
- `deadlines` 集合只输出可解析的岗位引用，不伪造缺失的岗位标识。
- 所有调用均为只读查询，不调用投递、登录、收藏等写操作。
