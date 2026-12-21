# Miramo 法国租房法规适配器

适配器 ID：`miramo-b7a2ea72`。Miramo 是上游平台身份，适配器 ID 是本适配器在网关中的独立身份，两者分开标识。

## 上游与地址

- 上游：Miramo 托管型 MCP 服务，仓库 `miramolabs/mcp`，版本 `0.7.0`。
- 服务地址：`https://mcp.miramo.fr/mcp`，采用 Streamable HTTP。
- 凭据：上游公开且只读，不需要账号、API Key 或额外请求头。
- 数据范围：本适配器只使用已提供文档中明确列出的工具 `lookup_reference_rent` 和 `check_rent_control_perimeter`，分别查询参考租金与租金上限、租金管制范围。

## 部署

将 `gateway.yaml` 合并到网关配置中，并部署 `asg-extension.json` 与 `index.mjs`。两个上游工具各自绑定一个独立的 `mcp` 实例，均直接访问上述 HTTPS 地址，不使用本地进程或依赖。

## 对象与寻址

声明的对象类型为 `law`，地址采用：

- `miramo-b7a2ea72@law=rent_cap?address=...&surface=...`：查询参考租金及适用的租金上限，可附加 `rooms`、`furnished`、`constructionPeriod`、`propertyType`。
- `miramo-b7a2ea72@law=rent_control?address=...`：查询某地址或地区的租金管制范围，也可以用 `commune` 或 `inseeCode` 查询。

参数在实现内转换为上游工具要求的字段类型；未知主题、重复参数或非法参数值会返回 `OBJECT_INVALID_REF`，上游业务错误会按内容归类为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_READ_FAILED`。

## 未实测与范围说明

- 本文件根据提供的公开文档和仓库信息编写，未实际调用上游进行联通性、返回字段或示例地址结果的实测；示例地址仅用于展示地址格式。
- 提供的文档节选在“房源列表（Rental listings）”工具表之前截断，没有给出该组工具的真实名称、输入结构和响应结构。为避免猜测上游接口，本版本未声明 `listing` 对象，也未启用搜索能力；待取得对应工具文档后再补充。
