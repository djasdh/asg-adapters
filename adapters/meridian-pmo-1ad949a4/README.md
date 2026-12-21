# Meridian PMO 项目查询适配器

适配器标识：`meridian-pmo-1ad949a4`。本扩展只暴露 Meridian PMO 的“项目”业务对象，以及一个面向项目的搜索入口。

## 业务能力

### 1. 搜索项目

搜索入口位于 `index.mjs` 的 `engine` 导出，对应清单中的 `gateway.search:meridian-pmo-1ad949a4`。

- 业务输入：关键词 `query`，必填；可选召回数量 `options.recallLimit`，默认 10，最大 50。
- 业务输出：成功时返回 `{ ok: true, latencyMs, results }`，每个结果包含 `ref` 和单行 `text`。`ref` 可用于后续读取项目对象。
- 匹配方式：先调用上游 `list_projects`，再把返回的每个项目规范化为 `{ id, name, description, raw }`，在本地按关键词匹配项目标识、名称和描述。多词查询要求每个词都出现在候选文本中。
- 空关键词返回 `{ ok: false, latencyMs, error }`；上游调用或解析失败时返回 `ok: false` 和错误说明。

### 2. 读取项目对象

对象地址格式：`meridian-pmo-1ad949a4@project=<project-id>`。

- 业务输入：地址中的项目标识；也支持 URL 编码后的标识。
- 业务输出：`{ type: 'project', data }`，其中 `data` 是上游 `list_projects` 返回的原始项目记录。
- 读取流程：解析项目标识，调用上游 `list_projects`，将返回记录规范化为候选项目，再按项目标识精确匹配。找不到时报 `OBJECT_NOT_FOUND`；地址格式错误时报 `OBJECT_INVALID_REF`；凭据或授权问题报 `OBJECT_AUTH_REQUIRED`；其他读取失败报 `OBJECT_READ_FAILED`。

## 上游工具与中间转换

实际绑定的上游工具只有 `list_projects`，通过 `ctx.mcp.call` 只读调用，不传业务参数以外的猜测参数。搜索和对象读取都使用该工具，区别只在于搜索做关键词过滤，对象读取做精确标识匹配。

中间转换包括：

- 从 MCP 响应中读取 `structuredContent`，或从 `content[].text` 解析 JSON。
- 从数组或 `projects`、`items`、`data`、`results`、`records` 包装字段中提取项目数组。
- 项目标识优先取 `id`，兼容 `projectId`、`project_id`、`uuid`、`key`、`slug`；名称优先取 `name`，兼容 `title`、`projectName`、`project_name`、`key`；描述取 `description` 或 `summary`。
- 对搜索文本做空白折叠，保证每条候选为单行文本。

说明：文档列出了 `get_project` 工具名，但没有提供其输入参数 Schema。为避免猜测参数名，本实现没有绑定或调用 `get_project`，而是通过 `list_projects` 精确定位项目。文档中也没有可核实的 `agency` 或 `product` 工具接口，因此本清单未声明这两类对象。

## 部署

1. 将本扩展包中的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和 `README.md` 放入网关可加载的扩展目录。
2. 在网关环境变量中设置 `MERIDIAN_MCP_AUTHORIZATION`。值为 Meridian 个人访问令牌对应的完整请求头值，例如 `Bearer <token>`；不要把真实令牌写入仓库或 YAML。
3. 网关按 `gateway.yaml` 将源 `meridian_projects` 绑定到上游 MCP 工具 `list_projects`，传输地址为 `https://www.meridian4pm.com/api/mcp`。
4. 重新加载网关后，可通过项目搜索入口检索项目，再以返回的 `ref` 调用对象解析读取指定项目。

## 凭据与使用条件

- Meridian MCP 是托管远程服务，无需安装或启动本地包。
- 使用前，组织需处于支持 MCP 的付费计划；组织管理员需在 Meridian 的 Settings、Integrations 中启用 MCP 连接；连接用户不能是 Guest。
- 本部署通过 `Authorization` 请求头使用个人访问令牌。令牌需由用户在 Meridian 的 Settings、Integrations 中创建，并只保存到网关环境变量 `MERIDIAN_MCP_AUTHORIZATION`。
- Meridian 也支持 OAuth 2.1；但本网关配置使用静态请求头，因此需要先在 Meridian 创建个人访问令牌。OAuth 交互式授权不由本适配器的静态 YAML 完成。

## 未实测与限制

- 本次实现未使用真实凭据连接线上 Meridian 服务，未实测 `list_projects` 的实际响应字段、权限错误文本和分页行为。
- 适配器对常见包装字段和字段别名做了保守兼容解析；如果上游实际结构与这些形式不同，读取会返回解析失败。
- 当前只消费 `list_projects` 返回的项目集合，没有实现分页游标；若上游对项目列表分页，搜索结果和对象定位可能只覆盖响应中返回的那一页。
- 当前只实现了可核实的项目搜索与项目读取，未实现 `agency` 和 `product` 对象。
