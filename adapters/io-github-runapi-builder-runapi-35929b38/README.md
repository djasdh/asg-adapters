# RunAPI 多模态模型目录适配器

## 上游与地址

- 上游服务：RunAPI MCP，仓库 `runapi-ai/mcp`，服务包 `@runapi.ai/mcp@0.19.1`。
- 远程 MCP 地址：`https://mcp.runapi.ai/mcp`。
- 本适配器直接绑定托管 MCP 的三个只读工具：`list_models`、`get_model_info`、`check_balance`。
- 适配器 ID：`io-github-runapi-builder-runapi-35929b38`。

## 提供的对象与检索

- `model`：独立模型对象，地址格式为 `io-github-runapi-builder-runapi-35929b38@model=<model-slug>`，可按需追加 `&service=<service>&action=<action>`。解析时调用 `get_model_info`；直接失败时会在 `list_models` 目录内做一次精确或包含匹配后再取详情。
- `user`：当前账户余额与消费概览，固定地址 `io-github-runapi-builder-runapi-35929b38@user=me`，解析时调用 `check_balance`。
- 搜索：导出 `gateway.search:io-github-runapi-builder-runapi-35929b38` 引擎，读取 `list_models` 后在本地按关键词过滤，返回 `model` 引用。未使用 `search_prompts`，因为上游材料没有提供按提示词 ID 反查的只读工具，无法生成可冷启动解析的独立对象引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入同一扩展目录并加载。
2. 合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 配置。
3. 如只需公开模型目录，无需设置凭据；使用 `user=me` 前设置环境变量 `RUNAPI_API_KEY`，配置中仅引用 `env:RUNAPI_API_KEY`，不包含实际密钥。
4. 远程工具通过网关的 MCP 客户端以只读方式调用，不执行创建任务、登录或报告等写操作。

## 凭据要求

- `list_models`、`get_model_info` 在托管 MCP 上为公开目录能力，通常无需 API Key。
- `check_balance` 需要 RunAPI 账户鉴权。本网关配置通过 Bearer API Key 提供鉴权，因此必须把有效 Key 放入 `RUNAPI_API_KEY` 环境变量。托管服务支持 OAuth，但本片段未配置交互式 OAuth，不假定网关会自动完成浏览器登录。
- 若未配置 Key 或 Key 失效，`user=me` 会失败并映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与边界

- 本交付未在联网环境中实际调用上游，模型 slug 示例、托管 MCP 鉴权行为、返回字段及限流均需在目标网关中联调确认。
- 上游目录响应可能使用 `models`、`items`、`results` 或 `data` 数组，模型标识可能使用 `slug`、`model_slug`、`model` 或 `id`；适配器对这些已出现的形态做了兼容归一化，调用详情时统一转换为 `model` 参数。
- 上游原始模型详情与余额结果会作为对象数据原样返回；未对价格、余额等数值做二次计算。
- 本适配器只读，不创建媒体任务，也不把 `audio`、`image`、`video` 等生成结果声明为对象，因为这些对象没有可由现有材料证明的独立读取地址。
