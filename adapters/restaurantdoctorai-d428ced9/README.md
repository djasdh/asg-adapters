# RestaurantDoctorAI 配方成本适配器

## 上游

- 名称：RestaurantDoctorAI
- 注册表标识：`com.restaurantdoctorai/profit-check`
- 仓库：`FelixNovaNexus/restaurantdoctorai-mcp`
- 上游地址：`https://restaurantdoctorai.com/api/mcp`
- 传输方式：Streamable HTTP
- 本适配器仅绑定只读工具 `restaurantdoctor_cost_recipe`，用于计算配方食材成本草稿。

## 对象与地址

- 对象类型：`recipe`
- 地址格式：`restaurantdoctorai-d428ced9@recipe=<URL 编码的 JSON 配方参数对象>`
- 地址中的 JSON 原样作为 `restaurantdoctor_cost_recipe` 的调用参数，由上游完成计价并返回结构化结果。
- 配方参数必须是一个 JSON 对象；格式或编码错误返回 `OBJECT_INVALID_REF`，上游工具报错返回 `OBJECT_UPSTREAM_ERROR`。适配器不修改参数、不伪造 ID，也不把工具错误当成业务对象。

## 部署

`gateway.yaml` 已声明远端 HTTP 传输及工具绑定。部署时将该片段合并到网关配置中，并加载本扩展的 `index.mjs`。不需要本地 npm 包或启动进程。

## 凭据要求

上游文档说明无需登录、无需账号或 API Key，因此配置中没有认证头或密钥占位。若上游后续改为需要认证，应在网关传输配置中使用 `env:NAME` 占位补充凭据，不能写入明文密钥。

## 未实测情况

- 未进行联网实测，未验证 `https://restaurantdoctorai.com/api/mcp` 在当前环境中的可达性及 `restaurantdoctor_cost_recipe` 的实时响应。
- 所给节选只有工具名称与功能描述，没有该工具的完整输入、输出 Schema。因此适配器采用不透传猜测字段的通用方式：由地址携带完整参数对象并原样交给上游。示例中的 `servings`、`ingredients`、`name`、`quantity`、`unit`、`price` 仅用于展示地址格式，实际调用字段与类型须以上游工具 Schema 为准。
- 未实现搜索能力，因为现有材料没有提供可用搜索工具的参数和结果结构证据。
