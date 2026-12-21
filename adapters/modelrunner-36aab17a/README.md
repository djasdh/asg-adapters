# ModelRunner 模型适配器

适配器 ID：`modelrunner-36aab17a`。

## 用途与对象

本适配器只读地访问 ModelRunner 托管的 MCP 服务，暴露可独立寻址的 `model` 对象。地址格式为：

```text
modelrunner-36aab17a@model=<model_id>
modelrunner-36aab17a@model=kling
```

`kling` 仅用于示意地址格式，实际可用的模型 ID 应以 ModelRunner 模型目录为准。读取时会调用上游 `get_model` 工具，并将模型对象作为 `model` 类型返回。适配器不会调用 `run_model`、上传、创建或删除等会写入数据或产生费用的工具。

当前未提供生成请求对象，因为材料只给出了 `get_request` 的工具名，没有可核验的请求 ID 格式、返回结构或列表分页方式；没有凭空构造请求 ID，也没有把工具错误包装成业务对象。

## 上游与地址

- 上游：ModelRunner 官方 MCP 服务，注册名 `ai.modelrunner/mcp`。
- 远端地址：`https://mcp.modelrunner.run/mcp`，Streamable HTTP。
- 上游版本：`1.6.1`。
- 项目地址：`https://github.com/modelrunner/modelrunner-mcp`。
- 注册表来源修订：`982d28936102046508c68b024910c2287ab7c2d7`。

## 部署方式

`gateway.yaml` 使用上游 README 为纯 stdio 客户端提供的 `mcp-remote` 桥接启动方式：

```text
npx -y mcp-remote https://mcp.modelrunner.run/mcp
```

网关只绑定上游原生的 `get_model` 工具，并将其作为适配器内部来源使用。`mcp-remote` 没有在材料中给出固定版本，因此配置未固定其版本；生产环境应自行锁定经过验证的版本或镜像。

## 凭据与授权要求

ModelRunner 使用 OAuth 2.1，不需要把 API 密钥写入配置。首次通过 `mcp-remote` 访问时，通常需要在有浏览器的环境中打开授权页面并登录 ModelRunner。授权令牌由 `mcp-remote` 自行缓存，本适配器和仓库中不包含任何实际凭据。

网关运行环境必须允许首次 OAuth 交互，或提前准备好有效的令牌缓存。若运行在无浏览器、无回调访问或不可持久化令牌缓存的环境中，读取需要先完成授权，否则会返回 `OBJECT_AUTH_REQUIRED` 或连接阶段的授权错误。

模型目录读取本身不产生生成费用；上游账户仍需具备可用状态。生成类工具未被本适配器暴露。

## 未实测与限制

- 本适配器未连接真实 ModelRunner 服务进行端到端实测。
- 材料只列出了 `get_model` 工具名，没有附上该工具的输入输出 Schema；实现按 `model_id` 字段调用，并原样返回对象。若上游实际字段名或响应包装不同，需要依据真实 Schema 修正。
- 未实现搜索、模型列表分页或媒体生成请求对象，因为材料不足以确认其查询参数、分页游标、结果结构和可冷启动的请求 ID 格式。
- 错误分类依据工具错误消息文本中的常见授权或不存在提示；上游若使用其他错误格式，会落入 `OBJECT_UPSTREAM_ERROR`。
