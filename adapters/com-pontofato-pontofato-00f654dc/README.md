# com-pontofato-pontofato-00f654dc

PontoFato 单源适配器。对外提供巴西 CEP 地址、某 CEP 的公司登记页、以 CEP 为圆心的周边 CEP 集合，以及一个街道搜索入口。

## 业务输入

### 搜索入口

- 引擎 ID：`gateway.search:pontofato`
- 输入：查询字符串，例如街道名 `Avenida Paulista`，或 8 位 CEP `70040010`。
- `options.recallLimit` 控制最多返回的候选数，默认 10，范围 1 到 50。
- 普通文本通过上游 `buscar` 工具查询；纯 CEP 通过上游 `cep` 工具直接定位。
- 返回候选 `ref` 和单行 `text`，不会替调用者选择第一项。

### 对象地址

- `com-pontofato-pontofato-00f654dc@address=<8位CEP>`：读取 CEP 地址摘要与普查区上下文。附加 `;view=unidades` 时读取该 CEP 的门牌与单元明细页。
- `com-pontofato-pontofato-00f654dc@company=<8位CEP>`：读取该 CEP 的公司登记页。
- `com-pontofato-pontofato-00f654dc@location=cep:<8位CEP>;radius=<米>`：读取以该 CEP 中心点为圆心、指定半径内的 CEP 集合；半径为 1 到 2000 米的整数。

示例地址：

- `com-pontofato-pontofato-00f654dc@address=70040010`
- `com-pontofato-pontofato-00f654dc@company=70040010`
- `com-pontofato-pontofato-00f654dc@location=cep:70040010;radius=1000`

这些示例使用上游公开的无账号样例 CEP，不需要凭据即可尝试读取。

## 输出

- `address`：返回 `data` 为上游 `cep` 结果；同时给出 `links.units`、`links.companies`、`links.nearby`，这些链接只生成地址，不预取。`;view=unidades` 返回 `{view:"unidades", cep, payload}`，其中 `payload` 为上游 `unidades` 结果。
- `company`：返回 `data` 为上游 `empresas` 结果。公司行内嵌在该对象中，不是独立可寻址对象；`links.address` 指回对应地址。上游没有按 CNPJ 读取单个公司的工具，因此未生成公司级引用，也未伪造分页参数。
- `location`：`data.origin` 为解析出的圆心 CEP 与坐标，`data.radius_m` 为半径，`data.items` 为指向 `address` 的引用记录数组，`data.meta` 保留 `raio` 原始响应；`links.origin` 指回圆心地址。
- 搜索：返回 `{ok:true,latencyMs,results:[{ref,text}]}` 或 `{ok:false,latencyMs,error:{kind:"api",message}}`。

## 上游工具与中间转换

| 上游工具 | 用途 | 必要的中间转换 |
|---|---|---|
| `cep` | 读取 CEP 地址；同时用于取得 `raio` 所需坐标 | 校验 8 位 CEP；从 `resumo` 或响应顶层按 `latitude/longitude`、`lat/lon`、`lat/lng` 提取数值坐标，找不到则报错 |
| `unidades` | 读取某 CEP 的门牌与单元明细 | 只透传，作为 `address` 的 `view=unidades` 变体返回 |
| `empresas` | 读取某 CEP 的公司登记页 | 只透传为 `company` 对象，并附加指回地址的链接 |
| `raio` | 读取某坐标半径内的 CEP | 由 `location` 地址解析 CEP、先读 `cep` 取坐标，再调用 `raio`；把记录中的 CEP 转为 `address` 引用，无法解析任何 CEP 时报错 |
| `buscar` | 按街道名称搜索候选 | 将查询文本作为街道名传入；从每条结果提取 CEP，转为 `address` 引用；无 CEP 的行不生成不可解析引用 |

参数对应关系按节选文档采用：`cep` 传 `{cep}`，`empresas` 传 `{cep}`，`unidades` 传 `{cep}`，`buscar` 传 `{rua}`，`raio` 传 `{lat,lon,raio}`。节选没有提供上游 MCP 的完整 inputSchema，因此这些参数名尚未实测。

## 部署

将 `gateway.yaml` 片段合并到网关配置，并为 `com-pontofato-pontofato-00f654dc` 注册本扩展包。五个上游原生工具各自绑定一个 `adapter_only` 实例；`extensions` 键与 manifest 的 `adapterId` 一致。远端传输为 Streamable HTTP，地址使用站点结算模式的 `https://pontofato.com/mcp?checkout=site`，不提供购买工具。

## 凭据要求

- 无账号时只开放固定样例 CEP：`70040010`、`70002900`、`01310100`，可用于地址查询、单元、半径以及公司首页。
- 街道搜索、其他 CEP 以及超出免费额度的调用需要账号。上游支持 MCP 客户端 OAuth 登录，或账号 API 调用中的 `X-Api-Key` / `Authorization: Bearer`。账号每日有免费额度，超出后由上游按调用计费或要求预付额度；本适配器不代为购买或支付。
- 当前 `gateway.yaml` 未静态注入认证头，匿名样例读取不依赖环境变量。需要账号能力时，应在支持 OAuth 的 MCP 客户端中部署，或由部署环境按上游要求注入认证；不要把凭据写进仓库。

## 未实测与边界

- 未实际连接 `pontofato.com` 验证；所有参数名、响应字段和坐标位置均依据节选文档推断，需要在真实网关上按实际 MCP Schema 复核。
- 未实现 `vizinhanca`：节选未给出其参数与返回 Schema，无法可靠映射活动代码、半径和计数结果。
- 未实现 `user` 对象：节选没有读取账号身份或配额的用户级工具，只有隐含的配额说明。
- `empresas` 只暴露上游一次调用返回的页面，未猜测分页参数；后续页需在上游 Schema 明确后补充。
- 公司距离是按 CEP 关联的距离，不是精确门店位置；地址与普查数据反映 2022 年基期。若上游返回 `lenta` 为真或公司计数缺失，应视为不完整结果，不能解释为零。
- 搜索响应和 `location` 中的 `text` 由上游记录紧凑序列化得到；字段结构随上游响应保留在引用文本或原始 `meta` 中。
