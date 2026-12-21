# GoEnhance 模型目录适配器（goenhance-c54786f9）

## 上游

- 服务：GoEnhance MCP，注册表名称 `ai.goenhance/mcp`
- 仓库：https://github.com/GoEnhanceAI/goenhance-mcp
- 固定版本：`71eade84c60dd8f6754d01966207bcbb35855afe`
- 地址：`https://mcp.goenhance.ai/mcp`
- 传输：远端 Streamable HTTP，无状态，JSON 响应
- 本文档依据该版本的 README、`package.json`、`src/index.ts` 和 `src/tools.ts` 节选编写

## 地址与对象

- 模型：`goenhance-c54786f9@model=<model_id>`
  - 示例：`goenhance-c54786f9@model=gpt-image-2-5-flare`
  - 数据来自上游 `list_models`，包含 `id`、`name`、`kind`、`provider`、`description`、`capabilities`、`price`
- 模型目录集合：`goenhance-c54786f9@models`
  - 返回 `collection`，`data.items` 为可独立寻址的模型引用记录
- 模型对象通过 `catalog` 链接指向模型目录集合

模型 ID 会先经过 URL 编码，再放入 `model=` 地址；解析时再解码，因此搜索返回的引用可以直接冷启动读取。

## 搜索

- 搜索引擎 ID：`gateway.search:goenhance-c54786f9`
- 调用上游 `list_models` 的 `query` 参数
- 上游按单个子串对模型 ID、名称、提供方、简介和能力做不区分大小写的过滤；不是语义搜索，中文整句或组合词可能没有结果
- 返回结果使用模型引用，文本为单行模型摘要

## 凭据要求

- 本适配器只绑定上游公开的 `list_models`，该工具无需 API key，因此 `gateway.yaml` 未配置 `Authorization` 头，也不需要环境变量
- 上游其他工具（`quote`、`generate_*`、`get_job`、`get_account` 等）需要 GoEnhance API key，并以 `Authorization: Bearer <key>` 传递
- 本适配器不调用需要凭据的工具，不在仓库或配置中保存任何实际密钥
- 如需扩展需要登录的工具，应由部署方通过网关的 `env:` 占位注入密钥，不要把密钥写入文件

## 部署

`gateway.yaml` 的 `search.sources.goenhance_list_models` 将上游 `list_models` 单独绑定为远端 MCP 源，扩展 `goenhance-c54786f9` 通过 `mcp_sources` 引用该源。无需安装依赖或本地启动命令。

## 范围与只读性

- 只调用只读的 `list_models`
- 未适配 `quote`、`generate_image`、`generate_video`、`generate_audio`：生成属于写操作，且可能产生费用
- 未适配 `get_job`、`get_account`：节选未给出其完整参数与响应结构，不能据此准确建模
- 未适配 `get_model_schema`：节选未展示其完整响应结构，因此模型对象只返回 `list_models` 可确认的目录字段

## 未实测情况

- 本次交付未对线上端点发起真实调用，也未使用任何 API key
- 示例模型 ID `gpt-image-2-5-flare` 来自上游源码中的文档示例，未在本次交付中验证其当前是否仍存在于目录
- `list_models` 的响应结构依据源码中的 `{ count, models }` 包装解析；线上若发生不兼容变更，读取会明确报错，而不会把错误包装成对象
- 实际可用模型、价格、限流和响应字段以部署时的上游线上状态为准
