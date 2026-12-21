# Zip-Codes.com 位置情报适配器

## 上游

- 上游服务：Zip-Codes.com Location Intelligence（`com.zip-codes/api`，版本 1.1.1）
- MCP 地址：`https://mcp.zip-codes.com/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/ZIP-Codes-API/zip-codes-mcp`
- 适配器标识：`zip-codes-com-location-intelligence-6361af9c`

本适配器只读使用上游的两个工具：

- `zip_lookup`：读取一个美国邮政编码的完整地点情报记录。
- `validate_address`：校验并标准化一个美国街道地址，返回其 ZIP+4 等信息。

未绑定 `buy_credits` 等任何购买或写入类工具。

## 对象与地址

- `location`：`zip-codes-com-location-intelligence-6361af9c@location=<5位ZIP>`
  - 实际示例：`zip-codes-com-location-intelligence-6361af9c@location=90210`
  - 对固定 ZIP 直接调用 `zip_lookup`，不依赖搜索、会话或工具列表。
- `address`：`zip-codes-com-location-intelligence-6361af9c@address=<街道地址>`
  - 实际示例：`zip-codes-com-location-intelligence-6361af9c@address=1600 Pennsylvania Ave NW, Washington, DC 20500`
  - 对固定地址直接调用 `validate_address`。
  - 若返回数据中可识别出 5 位邮政编码，会附带指向对应 `location` 的业务关联，例如校验 `1600 Pennsylvania Ave NW, Washington, DC 20500` 后可关联 `location=20500`（前提是上游返回中确实包含该 ZIP）。

没有实现搜索能力：上游虽然提供 `suggest_places` 类型提示式查询，但现有材料未给出其输入 Schema 和返回结构，无法保证候选结果能稳定转换为可解析的 `location` 引用，因此不声明 `search`。

## 部署

将本目录交给 ASG 网关。`gateway.yaml` 为每个原生工具分别声明一个 `mcp` 来源，均设置 `adapter_only: true`，远端使用 Streamable HTTP。

## 凭据要求

- 上游支持演示模式，官方说明称无密钥即可开始，免费密钥提供每日额度。
- 获取完整额度或达到演示模式限制后，需要设置 `ZIP_CODES_API_KEY` 环境变量，网关通过 `X-Api-Key` 请求头传给上游。
- 仓库不包含任何实际密钥。若部署环境完全不提供 `ZIP_CODES_API_KEY`，且网关要求 `env:` 占位符必须存在，可删除 `gateway.yaml` 中两个来源的 `headers` 配置，以无密钥演示模式连接。

## 未实测说明

本适配器在离线环境中编写，未向 `https://mcp.zip-codes.com/mcp` 发起真实调用，因此未验证：

- `zip_lookup` 的参数名是否为 `zip`、`validate_address` 的参数名是否为 `address`；
- 上游返回的 `structuredContent` 字段结构；
- 无密钥演示模式在 `zip_lookup`、`validate_address` 上的实际可用额度与响应内容。

实现按公开工具说明和 MCP 通用响应形式编写；`location=90210` 与上述地址示例是用于冷启动的预期无凭据示例，而非已实测结果。
