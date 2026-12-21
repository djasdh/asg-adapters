# wavespeed-e14d827d：WaveSpeed 模型目录适配器

本扩展包把 WaveSpeed MCP（`@wavespeed/mcp@1.3.12`）的只读模型目录能力适配为两个业务原子能力：**模型搜索**与**模型对象读取**。不暴露任何生成、上传、删除等写入工具。

## 业务输入

### 1. 搜索（`engine.id = gateway.search:wavespeed-e14d827d`）

- `query`：字符串，关键词（必填）。上游按 `model_id`、`name`、`description` 做不区分大小写的子串匹配。
- `options.recallLimit`：期望召回条数。适配器将其收敛到 `1..200`，缺省或非法值按 `10` 处理。
- `options.signal`：保留字段，当前实现未透传给上游调用。

### 2. 读取模型（对象 `model`）

- 地址格式：`wavespeed-e14d827d@model=<model_id>`，例如 `wavespeed-e14d827d@model=bytedance/seedream-v5.0-pro`。
- `model_id` 必须匹配上游 `src/lib/ids.ts` 的 `MODEL_ID_PATTERN`（至少两级、以 `/` 分隔），否则返回 `OBJECT_INVALID_REF`。
- 已知 ref 可直接冷启动读取，不依赖先搜索、不依赖会话或工具列表。

## 业务输出

### 1. 搜索输出

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - `ref`：形如 `wavespeed-e14d827d@model=<model_id>`，仅由上游返回且通过 `MODEL_ID_PATTERN` 校验的 `model_id` 生成；不合法或缺失 `model_id` 的行会被跳过，不生成不可解析引用。
  - `text`：单行摘要，包含模型名、`model_id`、`type`、`base_price` 与截断后的 `description`；内部已把换行折叠为空格。
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`，不抛出异常。

### 2. 模型对象输出

- 成功：`{ type: 'model', data }`，`data` 直接来自上游 `get_model_schema` 的 `structuredContent`（若缺失则解析首段 JSON 文本），包含：
  - `model_id`、`type`、`base_price`
  - `required`（必填输入字段数组）
  - `properties`（各输入字段的 Schema）
  - `property_order`（字段展示顺序）
  - `playground_url`（模型体验页链接）
- 失败错误码：
  - `OBJECT_INVALID_REF`：地址或 `model_id` 格式无效。
  - `OBJECT_NOT_FOUND`：上游错误信息包含 `Unknown model`。
  - `OBJECT_AUTH_REQUIRED`：上游错误信息包含 API key、unauthorized、forbidden、401 或 403。
  - `UPSTREAM_ERROR` / `UPSTREAM_INVALID_RESPONSE`：其他上游错误或响应结构不符合预期。

## 上游工具与必要中间转换

| 适配器绑定 | 上游工具 | 用途 | 中间转换 |
|---|---|---|---|
| `wavespeed_e14d827d_list_models` | `list_models` | 搜索模型目录 | 传入 `{ query, limit }`，`limit` 收敛到 `1..200`；解析 `structuredContent` 或文本 JSON；校验 `models` 为数组；逐行校验 `model_id` 并拼接 `ref`；摘要压成单行。 |
| `wavespeed_e14d827d_get_model_schema` | `get_model_schema` | 按已知 `model_id` 读取模型详情与输入 Schema | 从地址中解析 `model=<model_id>` 并校验格式；校验响应的 `model_id`、`required`、`properties`、`property_order` 存在且请求/返回的 `model_id` 一致。 |

两个绑定均为 `adapter_only: true`，每个原生工具各自启动一个 `npx -y @wavespeed/mcp@1.3.12` 的 stdio 实例，超时 30 秒。上游 `list_models` 内部使用实时 `/api/v3/models` 目录（带 1 小时磁盘/内存缓存），首次调用可能较慢。

## 未暴露的能力与原因

- `run_model`、`generate_image`、`edit_image`、`generate_video`、`edit_video`、`extend_video`、`delete_predictions` 等属于生成或写入操作，违反只读约束，不暴露。
- `list_predictions`、`get_prediction`、`get_price`、`get_balance`、`list_billings`、`get_usage` 依赖账户数据或需要真实预测 ID 作为示例；现有证据中没有可验证的真实预测 ID，因此未声明为对象，避免伪造示例或把空壳当数据。
- 任务元数据中的 `audio`、`image`、`video` 分类未单独声明为对象类型：只读证据中可验证的业务实体是模型目录条目（`model`），其 `type` 字段已携带模态信息，重复声明会引入语义重叠。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一扩展目录。
2. 确保宿主已安装 Node.js，并能通过 `npx` 拉取 `@wavespeed/mcp@1.3.12`。
3. 在宿主环境中设置 `WAVESPEED_API_KEY`（WaveSpeed 控制台 Access Key）。`gateway.yaml` 只使用 `env:WAVESPEED_API_KEY` 占位，不包含任何真实凭据。
4. 将 `gateway.yaml` 的 `search.sources` 与 `extensions.wavespeed-e14d827d` 合并到网关配置，并确保扩展的 `mcp_sources` 与实际绑定名一致。

## 凭据要求

- 上游 `src/lib/api.ts` 中所有 API 请求都会调用 `authHeaders()`，没有 `WAVESPEED_API_KEY` 且未通过 `wavespeed login` 登录时，`list_models` 与 `get_model_schema` 均无法成功。因此本适配器的读取能力**需要 WaveSpeed API Key**。
- 上游包支持读取 CLI 登录配置作为回退，但本适配器只通过网关环境变量传入 `WAVESPEED_API_KEY`，不配置 CLI 登录态。
- 未发现上游提供无需凭据即可读取的公开接口，故所有示例均需在有效 Key 下读取。

## 未实测情况

- 本扩展未在真实 WaveSpeed 服务上实跑验证；所有实现依据仓库源码与测试节选。
- 示例中的 `bytedance/seedream-v5.0-pro` 来自上游工具说明与测试示例，`google/nano-banana-2.1/edit` 来自上游 `modelPlaygroundUrl` 测试示例；二者均未在线核对是否仍在实时目录中。
- 实时目录内容、`model_id` 集合、`type` 字段取值与 `base_price` 会随 WaveSpeed 更新变化，搜索结果以线上目录为准。
- 错误码映射基于上游源码和测试中的文案特征（如 `Unknown model`、API key/401/403 等）做启发式判断，未穷举上游全部错误文本。
- `options.signal` 当前未透传；长耗时请求仅受 30 秒网关超时保护。
