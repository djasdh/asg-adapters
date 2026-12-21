# SEC EDGAR 备案与 XBRL 财务数据适配器

适配器身份为 `sec-edgar-filings-xbrl-financials-8-13566317`。上游是 Apify 托管 MCP 服务，平台身份为 Apify，业务工具为 `albamediagroup--alba-sec-edgar-radar`，对应 Apify Actor `albamediagroup/alba-sec-edgar-radar`。

## 上游与地址

- 上游 MCP 地址：`https://mcp.apify.com?tools=albamediagroup/alba-sec-edgar-radar`
- 传输方式：Streamable HTTP
- 原生工具：`albamediagroup--alba-sec-edgar-radar`
- 上游说明：按股票代码或 CIK 返回美国上市公司的 SEC 备案，包括 8-K 条目、10-K、10-Q、S-1、Form D，并附带关键 XBRL 财务数据。

## 部署与凭据

`gateway.yaml` 已绑定该原生工具。部署时需为网关进程设置环境变量 `APIFY_TOKEN`，其值为 Apify API Token；上游也支持支持 OAuth 的客户端，但本适配器只配置了通过环境变量传递 Bearer Token 的方式。配置中仅保存 `env:APIFY_TOKEN` 占位，不包含任何实际凭据。

## 当前能力与限制

本适配器目前没有声明任何业务对象，也没有提供搜索能力。原因是材料只给出了工具名称、用途和示例提示，没有提供该 MCP 工具的输入参数 Schema、真实返回结构或示例记录字段。无法据此确定备案记录的唯一标识、公司标识、备案日期、表单类型和文档地址等字段，也无法确定调用时必须传入哪些参数。

SEC 备案是材料中最相关的业务对象，但仅凭现有证据无法构造可冷启动解析的真实引用，因此没有声明 `filing` 对象，也没有伪造示例地址。`api` 不是独立业务对象；`music-track` 和 `product` 与 SEC EDGAR 工具无关。任何地址解析都会返回 `OBJECT_INVALID_REF` 并说明原因，避免把工具错误或空数据冒充为业务记录。

要补齐能力，需要上游工具的完整输入 Schema、真实输出样例和稳定的记录标识字段；之后才能增加对象、分页及必要的搜索入口。

## 未实测情况

未进行在线调用验证：缺少实际 Apify 凭据，且材料未提供可验证的工具参数与响应结构。因此不能确认该工具的实际调用参数、超时表现、结果分页方式或字段稳定性。上游说明显示该 Actor 按结果计费，并可能产生每次运行费用，接入前应自行确认计费与权限。
