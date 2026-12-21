# CutPro 单源适配器（cutpro-0e137b61）

## 概览

- 上游平台身份：MCP Registry 名称 `io.github.getcutpro/cutpro`，上游包 `@cutpro/mcp`，托管地址 `https://mcp.cut.pro`。
- 适配器身份：`cutpro-0e137b61`。平台身份与适配器身份分开，对象地址统一使用适配器 ID 作为前缀。
- 本适配器只暴露只读业务原子能力：搜索模型、读取指定模型、读取指定生成任务。不会创建生成、报价、扣积分、发布、转写、上传、删除或修改任何数据。
- 所有上游访问只通过 `ctx.mcp.call` 调用 `gateway.yaml` 中声明的私有 `adapter_only` source，不直接访问上游 HTTP API。
- 不把上游 165 个工具逐个照搬成业务能力；上游的 `search_tools` 只用于发现工具，不对外暴露为业务搜索。

## 搜索能力

### 引擎身份

- `engine.group`：`gateway.search`
- `engine.name`：`cutpro`
- `engine.id`：`gateway.search:cutpro`
- manifest 中 `search_engines[0].id` 与导出的 `engine.id` 完全一致。

### 业务输入

- `query`：非空搜索词。上游 `list_models` 的 `q` 按模型名称和描述匹配，实际使用英文关键词更容易命中，例如 `Veo`、`Suno`、`image generation`。
- `options.recallLimit`：可选召回数量；缺省为 10，最大按 50 截断。截断在适配器内完成，因为上游 `list_models` 没有已知的 limit 参数。
- `options.signal`：仅检查调用前是否已取消；若已取消则返回失败，不向上游转发取消信号，因为 `ctx.mcp.call` 的契约只提供名称和参数。

### 上游工具及中间转换

1. 调用私有 source `cutpro_list_models`，该 source 绑定上游工具 `list_models`，参数为 `{ q: query }`。
2. 从返回对象的 `models` 数组读取模型；数组不存在时视为上游格式异常。
3. 过滤掉没有非空字符串 `id` 的条目。
4. 按 `options.recallLimit` 截断。
5. 每条模型转换为一条候选：`ref` 为 `cutpro-0e137b61@model=<模型ID>`，`text` 为单行摘要，包含名称、ID、类型、厂商、是否精选和价格摘要。摘要会合并空白，避免换行拆成多个候选。

### 业务输出

成功时：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "cutpro-0e137b61@model=google/veo-3.1-lite",
      "text": "Veo 3.1 Lite | ID google/veo-3.1-lite | 类型 video | 厂商 google | 精选 | 价格 20 积分/second (text 720p)"
    }
  ]
}
```

失败时返回：

```json
{
  "ok": false,
  "latencyMs": 1,
  "error": { "kind": "api", "message": "失败原因" }
}
```

## 对象：model

### 业务输入

- 地址格式：`cutpro-0e137b61@model=<模型ID>`。
- 示例：
  - `cutpro-0e137b61@model=google/veo-3.1-lite`
  - `cutpro-0e137b61@model=suno/music-generate`
- 模型 ID 允许包含斜杠、点、冒号、加号、连字符等字符，不允许空白、`@`、`#`，长度不超过 200。
- 已知模型 ref 可以冷启动直接 `resolve`，不需要先搜索、先列工具或保留会话。

### 上游工具及中间转换

1. 校验模型 ID；非法时抛 `OBJECT_INVALID_REF`。
2. 调用 `cutpro_list_models` 对应的 `list_models`，参数为 `{}`，读取完整模型目录；不使用 `q` 做近似定位，避免把模糊匹配的第一项当成指定模型。
3. 在 `models` 数组中按 `id` 做严格相等查找。
4. 找不到时抛 `OBJECT_NOT_FOUND`；上游 401/403 映射为 `OBJECT_AUTH_REQUIRED`。

### 业务输出

- `type`：`model`
- `data`：上游返回的原始模型对象，字段包括 `id`、`name`、`maker`、`kind`、`pricing`、`parameters`、`modes`、`resolutions`、`seconds`、`aspect_ratios`、`voices` 等，不裁剪、不改名。
- 该对象不返回 `links`。

## 对象：generation

### 业务输入

- 地址格式：`cutpro-0e137b61@generation=<数字任务ID>`。
- 示例：`cutpro-0e137b61@generation=112500000000000001`。
- ID 必须是纯数字字符串；非法时抛 `OBJECT_INVALID_REF`。
- 已知 generation ref 可以直接读取，不依赖搜索或先前会话。

### 上游工具及中间转换

1. 调用私有 source `cutpro_get_generation`，该 source 绑定上游工具 `get_generation`。
2. 参数为 `{ id }`，不传 `wait`，避免一次对象读取长时间阻塞；需要等待完成的上游轮询策略不由适配器代替 Agent 决定。
3. 校验返回对象包含非空字符串 `id`。
4. 若返回的 `model` 是合法模型 ID，则增加 `links.model`，指向可解析的 `model` 对象；不预取该模型。
5. 上游 404 映射为 `OBJECT_NOT_FOUND`，401/403 映射为 `OBJECT_AUTH_REQUIRED`。

### 业务输出

- `type`：`generation`
- `data`：上游生成任务对象，包含 `id`、`kind`、`status`、`model`、`prompt`、`credits_charged`、`output`、`outputs`、`edit_id`、`created_at` 等字段。图片、视频、音频等生成结果都在该对象的 `output` / `outputs` 中表达，不额外伪造 image/audio/video 子对象。
- 可选 `links.model`：`{ "ref": "cutpro-0e137b61@model=<模型ID>", "text": "生成所用模型 <模型ID>" }`。
- 未声明 generation 集合对象：上游 `list_generations` 的参数结构和返回分页结构未在提供的证据中给出，因此不猜测其接口，也不生成不可解析的列表或翻页引用。

## 上游工具与私有绑定

| 私有 source | 上游原生工具 | 用途 | 读/写 | 绑定参数 |
| --- | --- | --- | --- | --- |
| `cutpro_list_models` | `list_models` | 模型搜索、按 ID 精确读取模型 | 只读 | 搜索传 `{ q }`；对象读取传 `{}` |
| `cutpro_get_generation` | `get_generation` | 按任务 ID 读取生成任务 | 只读 | `{ id }` |

两个 source 均为 `adapter_only: true`，分别对应一个原生工具，并全部列入扩展 `cutpro-0e137b61` 的 `mcp_sources`。

## 部署

1. 网关宿主机需要能运行 `npx`，并能访问 npm registry 与 CutPro API。上游包声明 Node.js `>=18`。
2. `gateway.yaml` 固定使用 `@cutpro/mcp@3.10.1`，并通过 `CUTPRO_MCP_AUTO_UPDATE=0` 禁止本地服务器自动切到更新版本，保证适配器与已验证版本一致。
3. 部署前设置网关环境变量 `CUTPRO_API_KEY`；`gateway.yaml` 中只写 `env:CUTPRO_API_KEY` 占位，不写实际密钥。
4. 如需使用多工作区密钥，可在两个 stdio transport 的 `env` 中额外传入 `CUTPRO_WORKSPACE_ID`；当前片段未包含该可选变量，只使用默认工作区。
5. 不使用托管地址 `https://mcp.cut.pro` 的 OAuth 流程，因为网关片段未提供交互式 OAuth 配置；本部署使用本地 stdio 服务器加 API Key。

## 凭据要求

- `CUTPRO_API_KEY` 为必需密钥。在 `https://cut.pro/studio/me/api-keys` 生成后放入网关环境。
- 本仓库和 `gateway.yaml` 不包含任何实际凭据、Token 或工作区 ID。
- 上游错误中的 401、403、未授权、API Key 或 OAuth 相关消息会映射为 `OBJECT_AUTH_REQUIRED`。当前环境未配置凭据，因此没有进行真实联网调用。

## 未实测与限制

- 未实测：编写本适配器时没有 `CUTPRO_API_KEY`，没有启动网关，也没有实际调用 `@cutpro/mcp@3.10.1`。实现依据是上游 README、`src/index.ts`、`package.json`、`server.json`、SKILL 文档及仓库内的工具 mock。
- 模型示例 `google/veo-3.1-lite` 与 `suno/music-generate` 来自上游仓库 `plugin/evals/mocks/cutpro/list_models.md` 和 `list_featured_models.md`；模型目录由上游动态维护，实际可用模型可能变化。
- 生成任务示例 `112500000000000001` 来自上游仓库 `plugin/evals/mocks/cutpro/get_generation.md`，是官方测试夹具中的 ID，不保证在任意真实工作区存在；若真实工作区中没有该任务，读取会返回 `OBJECT_NOT_FOUND`，届时需要由 Agent 从其他合法来源取得任务 ID。
- 搜索依赖上游 `list_models` 的 `q` 行为，中文查询可能无法命中英文模型描述；适配器不自行翻译或扩大查询。召回上限由适配器在客户端截断。
- 对象的列表能力、视频库、图像/音频独立对象、编辑对象、发布和分析等均未在证据中提供足够稳定的读取 Schema，因此未实现。付费生成、上传、删除、发布等写操作也不在本只读适配器的职责内。
