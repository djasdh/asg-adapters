# SinoEV 中国车辆 VIN 与电池 SOH 适配器

## 上游服务

- 上游项目：`sinoev-net/sinoev-vin-mcp`，版本 `5.1.0`
- 上游 MCP 地址：`https://www.sinoev.net/api/vin/mcp`
- 传输方式：Streamable HTTP
- 上游资料：<https://www.sinoev.net/vin/ai>

本适配器只读调用上游公开的 `getPlans` 与 `checkVin` 两个工具，不调用任何写操作，也不代替用户完成支付或报告购买。

## 提供的业务对象

### 套餐目录 `plans`

地址示例：

```text
sinoev-china-ev-vin-battery-soh-707bfe10@plans=current
```

调用 `getPlans`，返回上游实时套餐报价、支持币种以及 L 前缀与 H 前缀 VIN 的覆盖规则。该对象不需要 VIN，也不需要凭据。

### VIN 免费预检 `vin_check`

地址示例：

```text
sinoev-china-ev-vin-battery-soh-707bfe10@vin_check=LFVVB9E60M5123456
```

调用 `checkVin`，按 17 位中国 L 前缀 VIN 返回工厂车型、年款、动力类型、电池容量、电芯化学体系、标称续航、中国大陆档案可查资格以及上游生成的私有结账交接链接等原始结果。输入 VIN 必须匹配 `^L[A-HJ-NPR-Z0-9]{16}$`；不匹配时适配器直接返回 `OBJECT_INVALID_REF`，不会请求上游。示例 VIN 仅用于演示地址格式，不代表真实车辆。

对象数据保留上游响应结构，适配器不猜测、不重写、不补充未返回的字段。

## 未提供的对象

上游还提供 `getReport`，用于持有已交付报告的用户通过付费报告链接或凭据读取匿名化理赔、全损、更换部件和电池 SOH 结果。由于现有材料没有给出该工具可核验的入参字段名和返回结构，本适配器未实现报告对象，也未猜测参数或伪造报告 ID。需要该能力时，应先补充 `getReport` 的输入、输出 Schema 再扩展。

## 部署配置

`gateway.yaml` 为每个上游原生工具分别绑定一个实例：

- `sinoev_plans` → `getPlans`
- `sinoev_check_vin` → `checkVin`

两个实例均连接同一个远端 Streamable HTTP MCP 地址，并挂载到扩展 `sinoev-china-ev-vin-battery-soh-707bfe10`。部署时将该片段合并到 ASG 网关配置并加载本目录的 `asg-extension.json` 与 `index.mjs` 即可。

## 凭据与权限

- `getPlans`、`checkVin` 在公开说明中为零安装、无需密钥的只读工具，因此本适配器当前不需要配置上游凭据。
- 如果上游后续要求认证，应通过网关的 `headers` 使用 `env:变量名` 注入，不要把真实密钥写入仓库或 README。
- `checkVin` 生成的结账链接可能指向付费套餐，但适配器只读取预检结果，不访问支付页面，也不执行购买。
- `plus`、`pro` 套餐中的中国大陆理赔记录、全损记录和电池 SOH 数据属于付费报告内容，不在免费预检结果中。

## 未实测情况

本次交付未实际联网调用上游，因此以下事项尚未验证：

- `getPlans` 是否可在无任何请求头、无会话预热的条件下直接成功返回；
- `checkVin` 的实际入参 Schema 是否仅需 `vin`，以及是否存在必填的币种、语言或来源字段；
- 上游 `structuredContent` 或文本 JSON 的确切字段结构与错误文案；
- H 前缀边界车辆、无效 VIN、限流或上游故障时的真实返回；
- 远程 MCP 服务当前可用性与延迟。

若实测发现 `checkVin` 需要额外必填参数，或上游响应不是 JSON，适配器会显式报错而不会返回空壳数据；此时应依据实测 Schema 调整实现。
@@
