# muart-0eda4612

Muart 创意模型目录的只读 ASG 适配器。适配器身份是 `muart-0eda4612`，与上游仓库 `ZheLogic/muart-mcp` 及平台 `io.github.ZheLogic/muart-mcp` 的身份分开；对象引用只使用适配器身份。

## 上游与地址

- 上游项目：<https://github.com/ZheLogic/muart-mcp>
- 上游 MCP 地址：`https://muart.ai/mcp`（Streamable HTTP）
- 上游 npm 包：`muart-mcp@1.0.0`。上游也提供 stdio 桥接，但本适配器使用远端 HTTP，不启动本地进程。
- 模型引用格式：`muart-0eda4612@model=<model_id>`
- 模型引用示例：`muart-0eda4612@model=kling-4-5`、`muart-0eda4612@model=nano-banana-3`。示例 ID 来自上游 README 的公开模型列表。

## 提供的能力

### 对象 `model`

`resolve` 每次冷启动调用上游只读工具 `models_list`（空参数），按模型 ID 精确匹配后返回原始模型记录。上游宣称该工具会返回图像、视频、音频模型的可用模式、接受参数和必需输入；适配器不拆解或补造这些字段。

- 地址格式无效：`OBJECT_INVALID_REF`
- 模型目录中没有该 ID：`OBJECT_NOT_FOUND`
- 上游报错或返回结构无法识别：`OBJECT_UPSTREAM_ERROR`
- 上游提示未授权、凭据无效或缺少令牌：`OBJECT_AUTH_REQUIRED`

### 搜索

搜索入口 `gateway.search:muart-0eda4612` 实时读取 `models_list`，对返回的模型记录做本地关键词过滤，返回 `muart-0eda4612@model=<实际模型 ID>` 形式的引用和单行摘要。查询为空时返回空结果。支持用空格分隔多个关键词。搜索不依赖之前的会话、搜索或对象读取。

## 凭据要求

- 网关通过 `MUART_API_KEY` 环境变量注入请求头：`Authorization: "env:MUART_API_KEY"`。
- 由于上游要求 `Authorization: Bearer <API Key>`，该环境变量的值必须是完整请求头值，例如 `Bearer <从 https://muart.ai/keys 获取的密钥>`，而不是裸密钥。
- 上游 README 将 `models_list` 标为 `$0`，但只明确说明 `initialize`/`tools/list` 可以在无密钥时运行，并称已认证的工具调用需要密钥。本适配器按“模型目录调用通常需要密钥”处理；没有验证过匿名调用。
- 未配置、配置错误或过期时，对象读取可能抛出 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok: false` 及含失败原因的 `api` 错误。
- 仓库和配置中不包含任何实际凭据。

## 部署

1. 将 `gateway.yaml` 片段合并到网关配置。
2. 为网关进程设置 `MUART_API_KEY`，值为完整的 `Bearer ...` 凭据。
3. 重启网关后使用对象引用或搜索入口。

当前配置只绑定一个原生工具实例 `muart_models_list`，对应只读工具 `models_list`。

## 未实测与限制

- 未使用真实凭据连接 `https://muart.ai/mcp`，因此没有实测模型列表的实际 JSON 外层结构、具体模型字段、错误文本或匿名访问行为。
- 解析器兼容顶层数组，以及 `models`、`items`、`data`、`results` 下的一层数组或经 `models`/`items`/`results` 再包一层的数组；若真实响应结构不同，会明确报 `OBJECT_UPSTREAM_ERROR`，不会返回空壳数据。
- 示例模型 ID 来自上游文档，未在线确认当前目录中仍全部存在。
- 仅实现模型目录读取与搜索。未实现定价、额度查询、任务状态或生成资产对象：材料没有给出这些对象的可用 ID 样例和完整响应 Schema；`generation_create` 属于计费写操作，适配器不调用。上游其他工具也未绑定。
- 搜索依赖 `models_list` 的返回内容，上游目录变化后结果随之变化；没有缓存，也不保证关键词与上游字段语言一致。
