# AceDataCloud 平台管理适配器

## 上游

- 上游服务：AceDataCloud MCP，仓库 `AceDataCloud/AceDataCloudMCP`。
- 远端 MCP 地址：`https://mcp.acedata.cloud/mcp`（Streamable HTTP）。
- 适配器 ID：`io-github-acedatacloud-acedatacloud-cd56542e`。
- 本适配器只读，仅调用查询工具，不执行创建、更新、删除、充值或支付操作。

## 暴露的对象

- `api`：通过 `acedatacloud_get_service` 查询服务或 API 的公开信息。地址中的键可以是服务别名或 UUID，例如 `io-github-acedatacloud-acedatacloud-cd56542e@api=suno`。
- `user`：通过 `acedatacloud_get_user_info` 查询当前认证账户资料，地址固定为 `io-github-acedatacloud-acedatacloud-cd56542e@user=me`。

未暴露 `document` 与 `order`：现有材料只给出了工具名称与概述，没有提供可验证的文档 UUID 示例、订单读取工具的参数结构或稳定地址，因此不猜测接口，也不伪造引用。

## 部署

- 将本目录作为 ASG 扩展部署，网关按 `asg-extension.json` 加载 `index.mjs` 并合并 `gateway.yaml`。
- 两个上游原生工具分别绑定为 `search.sources.acedatacloud_get_service` 与 `search.sources.acedatacloud_get_user_info`。
- 无需本地安装依赖；适配器通过网关的 MCP 客户端以远端 HTTP 方式访问上游。

## 凭据要求

- `api` 查询对应公开工具，配置中未附加认证头，通常无需凭据即可读取服务目录信息，但上游仍可能按策略要求认证。
- `user` 查询需要有效的 AceDataCloud 平台令牌，由环境变量 `ACEDATACLOUD_PLATFORM_TOKEN` 提供，并在网关配置中以 `env:ACEDATACLOUD_PLATFORM_TOKEN` 引用。
- 令牌可在 AceDataCloud 控制台的平台令牌页面创建。本文件不包含任何实际凭据。
- 上游返回未授权或权限错误时，适配器抛出 `OBJECT_AUTH_REQUIRED`；对象不存在时抛出 `OBJECT_NOT_FOUND`；其他读取失败抛出 `UPSTREAM_ERROR`。

## 未实测说明

- 本实现未连接真实上游进行联调，也未验证 `suno` 别名在目标环境中是否可用。
- 工具名称来自上游 README 的工具表；`get_service` 的 `service_id` 参数名及两个工具返回的 JSON 字段结构未在材料中给出完整 Schema，实现按上游文档语义假设并原样返回对象数据。若实际参数名或返回包装结构不同，需要在联调后调整。
- 未实现搜索能力，因为现有材料没有提供可验证的公开搜索工具及其输入输出 Schema。
