# EntityReach Corporate Group Intelligence 适配器

适配器身份为 `entityreach-corporate-group-intellig-7d50e376`，上游是 `com.entityreach/public-resources`（EntityReach Corporate Group Intelligence）。平台身份与适配器身份分开，不把上游注册名当作本适配器 ID。

## 上游与地址

上游公开 MCP 地址为 `https://entityreach.com/api/public-mcp`，使用 Streamable HTTP 和 JSON 响应，公开端点无需账户或 API Key。适配器只读，不调用写操作，仅通过 `ctx.mcp.call` 访问以下上游工具：

- `get_entityreach_product_information`：产品能力、定价、访问要求和覆盖限制。
- `get_entityreach_group_sample_analysis`：静态 Alphabet 企业集团样本的可复现分析。
- `list_entityreach_public_resources`：公开文档、账户研究指南、方法和支持链接。

公开仓库说明该端点不搜索实时公司记录，因此适配器没有实现搜索能力，也没有添加搜索提供者。上游没有公开实时公司工具的参数与响应 Schema，所以未猜测实现。

## 对象与定位

- `entityreach-corporate-group-intellig-7d50e376@product=entityreach`：公开产品信息单例。
- `entityreach-corporate-group-intellig-7d50e376@group=alphabet-sample`：公开静态集团样本分析单例。样本中的记录包含分支机构和地点，不能表述为法定子公司或潜在买方，也不是当前所有权声明或全球覆盖基准。
- `entityreach-corporate-group-intellig-7d50e376@resources=public`：公开资源目录整体对象。上游未提供单条资源的稳定 ID，因此不伪造逐条地址。

以上引用均为固定冷启动地址，可直接 `fetch`，不依赖之前的搜索、工具列表或会话。响应整体透传上游 `structuredContent`，没有时解析首个文本内容中的 JSON；若上游报错、返回非对象或无效 JSON，则抛出错误。无效地址返回 `OBJECT_INVALID_REF`，未定义的固定对象返回 `OBJECT_NOT_FOUND`。

## 凭据与未接入能力

公开端点无需凭据，网关配置未设置认证头。上游另有需要认证的实时数据端点 `https://entityreach.com/api/mcp`，使用 `Authorization: Bearer <EntityReach API Key>`，并要求已激活工作区、相应作用域、权限和额度。该实时端点需要登录凭据，且现有材料没有给出 `search_companies`、`get_company_profile`、`get_corporate_group`、`find_company_contacts` 等工具的具体参数和响应 Schema，因此本适配器没有接入这些工具，也没有声明 `user` 对象或实时公司对象。

## 部署

将 `index.mjs` 与 `asg-extension.json` 放入扩展包，把 `gateway.yaml` 片段并入网关配置。三个原生工具各自绑定一个独立 MCP 源，均由适配器独占使用，并统一指向公开端点。本适配器不需要注入任何密钥环境变量。

## 实测情况

以上内容依据提供的公开仓库说明和注册信息编写，未在运行环境中实测公开端点的实际响应字段。适配器不假设未在材料中出现的字段结构，只做整体 JSON 对象透传；如后续获得各工具正式参数与响应 Schema，可再按实际结构补充字段校验、删除处理和更细粒度的对象拆分。
