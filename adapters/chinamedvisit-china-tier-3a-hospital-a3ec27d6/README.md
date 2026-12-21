# ChinaMedVisit 医疗费用参考适配器

## 上游与地址

- 上游：ChinaMedVisit MCP，仓库 `ChinaMedVisit/chinamedvisit-mcp`。
- 远端 MCP 地址：`https://chinamedvisit.com/api/mcp`，Streamable HTTP，只读。
- 本适配器使用的原生工具：`estimate_china_medical_cost`。
- 业务对象：`price`，地址格式为 `chinamedvisit-china-tier-3a-hospital-a3ec27d6@price=<procedureId>`。

## 数据与定位方式

`price` 直接以上游 `procedureId` 定位。`resolve` 将地址中的 `procedureId` 原样传给 `estimate_china_medical_cost`，并把上游返回的费用参考对象作为 `price` 数据返回。

材料只说明 `procedureId` 是 11 项枚举，未给出枚举值，也没有提供其他可用于发现这些值的工具。因此：

- manifest 中的示例仅展示地址格式，`REPLACE_WITH_UPSTREAM_PROCEDURE_ID` 不是已核实的上游 ID，不能视为可成功读取的示例。
- 部署前应以上游工具 Schema 或官方文档中的真实 `procedureId` 替换示例。
- 本适配器不提供搜索能力，避免猜测枚举值或伪造费用条目。
- 上游返回工具错误时不会把它包装成 `price` 对象；未知或无效的 `procedureId` 归类为 `OBJECT_NOT_FOUND`，其他工具错误归类为 `OBJECT_UPSTREAM_ERROR`。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 按 ASG 0.6.2 部署。网关为 `estimate_china_medical_cost` 绑定一个 `adapter_only` 的 HTTP MCP 源，并只将该源分配给本扩展。无需本地进程或 npm 包。

## 凭据要求

上游 README 声明该远端 MCP 为无 API 密钥的只读端点，因此 `gateway.yaml` 未配置认证头。若上游以后启用认证，应通过 `env:变量名` 注入请求头，不得在配置或文档中写入实际凭据。

## 未实测情况

本次交付未联网调用上游，未验证 `https://chinamedvisit.com/api/mcp` 的当前可用性、`estimate_china_medical_cost` 的实际响应结构，也未验证任何 `procedureId`。费用数值、币种、适用医院和报价边界均以上游实时返回为准。
