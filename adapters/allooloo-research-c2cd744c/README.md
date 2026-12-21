# Allooloo Research 适配器

## 上游与地址

- 扩展 ID：`allooloo-research-c2cd744c`
- 上游服务：Allooloo Research（`io.github.allooloo/getresearch`，版本 `0.1.1`）
- 仓库：`https://github.com/allooloo/cm-kg`
- 源码修订：`5efe704e9f597880f6b25dc2d00d6a2ef3153692`
- MCP 地址：`https://mcp.getresearch.ai/mcp`（Streamable HTTP）
- 上游声明的工具：`get_research`、`resolve_issuer`、`list_nodes`

## 当前能力与限制

本材料只提供了服务元数据、工具名和对象类别（`company`、`listing`、`filing`、`product`），**没有提供任何工具的参数 Schema、返回结构、分页字段、错误样例或真实可用的对象标识符**。

因此本适配器目前不声明任何业务对象，也不提供搜索能力。`asg-extension.json` 的 `objects` 为空，`provides` 为空。`index.mjs` 不调用上游，所有地址解析均返回 `OBJECT_INVALID_REF`，避免用猜测的参数、伪造的 ID 或空壳数据冒充业务对象。

`gateway.yaml` 仅按上游公布的工具名声明三个只读 MCP 传输绑定，并设置 `adapter_only: true`，使其不被当作已完成的适配能力直接暴露。这些绑定不代表已经验证可通过适配器调用。

要补齐 `company`、`listing`、`filing`、`product` 等对象以及搜索能力，至少需要上游提供：

1. 各工具的完整输入 Schema 与必填参数；
2. 真实响应样例及错误结构；
3. 可作为冷启动 `ref` 的稳定标识符格式；
4. 列表结果、总数和分页字段；
5. 不同对象之间可验证的关联关系。

## 部署

将本目录交给 ASG 网关作为扩展 `allooloo-research-c2cd744c` 加载，并合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段。入口文件为 `index.mjs`，无需安装额外依赖。

## 凭据与只读约束

上游注册表元数据标注为无需认证、免费读取；另有可选的 x402 付费要约。本适配器没有配置任何凭据，也不使用 x402 要约。所有已声明的绑定均为只读工具，不调用写操作。

## 未实测情况

以上传输入口和工具列表来自所提供的注册表材料，**未在真实网关上启动或调用验证**。由于缺少工具级 Schema，传输绑定是否可成功握手、是否需要额外请求头、实际返回内容以及是否需要付费，均未实测。README 不包含也不要求任何实际凭据。
