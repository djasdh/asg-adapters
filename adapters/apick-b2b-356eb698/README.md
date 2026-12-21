# APICK B2B 销售线索适配器

## 上游与地址

- 适配器 ID：`apick-b2b-356eb698`
- 上游 MCP：`app.apick/biz-package-lead`（APICK B2B 영업 리드 패키지）
- 远端地址：`https://apick.app/mcp/biz-package-lead`
- 传输方式：Streamable HTTP
- 上游工具：仅绑定只读工具 `biz_package_lead`
- 仓库：`lead788/apick-mcp-servers`，子目录 `features/biz-package-lead`

上游说明该工具返回分页结果 `page`、`per_page`、`total`、`total_pages`、`items[]`，每条记录含 `biz_no`；调用时至少需要一个筛选条件，多个条件按 AND 组合。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入网关扩展目录，扩展 ID 使用 `apick-b2b-356eb698`。
2. 将 `gateway.yaml` 片段合并到网关配置，并确保扩展的 `mcp_sources` 包含 `apick_b2b_356eb698_biz_package_lead`。
3. 设置环境变量 `APICK_API_KEY`。上游要求请求头为 `Authorization: Bearer <APICK license key>`；网关只做 `env:NAME` 原样替换，因此变量值应包含 `Bearer ` 前缀，例如 `Bearer xxxxxxxx`，不要把真实密钥写入配置文件。
4. 重新加载网关配置。

## 凭据要求

- `biz_package_lead` 的查询调用需要 APICK 许可密钥；`tools/list` 可不带密钥，但本适配器不会只读工具列表，所有解析和搜索都会直接调用数据工具。
- 许可密钥可在 `https://apick.app` 获取，注册赠送 1,000 积分；实际调用会消耗积分，具体以调用响应和 APICK 说明为准。
- 未配置或配置错误时，适配器将上游认证类错误映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与能力

- `package`：通过 `apick-b2b-356eb698@package=<10位数字营业执照号>` 定位单条企业销售线索。实现会去掉连字符并校验 10 位数字，调用上游后按返回的 `biz_no` 精确匹配。
- `email`：通过 `apick-b2b-356eb698@email=<邮箱地址>` 定位线索。实现会规范化邮箱并作为查询条件调用上游，取返回的第一条记录；若记录含有效 `biz_no`，返回指向 `package` 的关联链接。
- 搜索：`gateway.search:apick-b2b-356eb698`，以搜索词作为企业名称条件调用上游，返回 `package` 引用。`recallLimit` 映射到 `per_page`，上限 50，默认 10。结果正文为单行 JSON 摘要，避免换行拆分候选。
- 所有调用均为只读；未调用任何写操作。

## 未实测与待核对

- 本次没有可用凭据，未对远端地址进行实际调用，也未执行 `tools/list` 核对输入 Schema。
- 已确认的信息来自上游 README：工具名 `biz_package_lead`、输出分页字段和 `items[].biz_no`。
- 输入参数名 `biz_no`、`email`、`biz_nm`、`page`、`per_page` 是根据上游输出字段和查询语义推断的，未在本次材料中给出正式 Schema；上线前应在获得密钥后用 `tools/list` 核对并按实际 Schema 调整。
- 上游返回项中除 `biz_no` 外的字段名未在材料中给出，因此适配器不假设邮箱字段名，也不从 `package` 生成指向 `email` 的链接；`email` 查询取首条结果，若上游对该条件并非精确过滤，可能需要按实际字段补充精确匹配。
- 若上游要求的是不带 `Bearer ` 的原始密钥，或网关支持自动拼接认证方案，应按实际网关行为调整 `APICK_API_KEY` 的值。
