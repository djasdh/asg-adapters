# SOMA AI 排放因子（SAEF）适配器

适配器 ID：`soma-ai-emission-factors-saef-99ccc517`。

上游是 `guillermollopis/soma-ai-emission-factors` 仓库中的 SAEF MCP 服务，PyPI 包为 `saef`，版本固定为 `3.15.0`。本适配器只通过 `ctx.mcp.call` 只读访问上游，不保存会话状态，不写文件，不需要搜索历史或前置工具调用。

SAEF 给出的是基于公开基准、电网平均与生命周期数据构建的估算值，不是对某家云厂商基础设施的实测值。数据集与代码还带有非商业许可限制；公司或自由职业者用于内部 ESG/CSRD 等商业用途前，应按上游说明取得商业许可。

## 业务对象

### 1. emission：一次推理的排放与资源估算

`emission` 对象有两种地址形式，地址中自带全部输入，因此已知 ref 即可冷启动读取。

**文本模型按计费 token 估算**

地址：

```text
soma-ai-emission-factors-saef-99ccc517@emission=footprint?model=<模型标识>&tokens=<非负整数>&region=<区域>
```

示例：

```text
soma-ai-emission-factors-saef-99ccc517@emission=footprint?model=gpt-4o&tokens=1000000&region=eu-west-1
```

- 业务输入：`model` 为模型标识；`tokens` 为计费 token 总数（输入加输出），必须是非负整数；`region` 可选，缺省为 `global`，可传云区域 ID、ISO-3 国家代码、eGRID 子区域、`eu-27` 或 `global`。
- 上游工具：`estimate_footprint`。
- 中间转换：解析查询参数并校验 token 为非负安全整数；把 `region` 缺省补为 `global`；按上游参数名调用 `{tokens, model, region}`。上游需要整数 token，适配器不会把小数或非法字符串转成数字后继续调用。
- 输出：上游返回的估算对象，包含 `carbon`（中心值、高估情形、克与千克单位等）、`model_class`、`class_basis`、`region_used`、`grid_kg_co2e_per_kwh`、`billed_tokens`、`energy`、`water`、`warnings`、`provenance`、`dataset_version`、`note`。水字段在无水资源因子的区域可能为空，这表示不可用而不是零。
- `links.model`：对文本模型估算返回指向 `model` 对象的引用。非文本模型的路由结果若包含 `model_type`，则不生成该链接，因为 `model` 对象只表达文本模型类别。

**非文本模型按计费单位估算**

地址：

```text
soma-ai-emission-factors-saef-99ccc517@emission=modality?model=<模型标识>&unit=<计费单位>&count=<非负数>&region=<区域>&megapixels=<正数>
```

示例：

```text
soma-ai-emission-factors-saef-99ccc517@emission=modality?model=text-embedding-3-small&unit=input_tokens&count=2000000&region=eu-west-1
```

- 业务输入：`model`；`unit` 为上游计费单位，例如 `input_tokens`、`image_output_tokens`、`images`、`audio_minutes`、`characters`、`search_units`、`calls`、`video_seconds_1080p` 等；`count` 为非负数；`region` 可选，缺省 `global`；`megapixels` 可选，仅对按图像计费的扩散模型高于 1024×1024 时使用，必须大于 0。
- 上游工具：`estimate_modality`。
- 中间转换：查询参数解析为 `{unit_count: count, unit, model, region}`，有 `megapixels` 时转为数字后加入；执行非负与正整数校验。
- 输出：与文本估算同属 `emission` 类型，但上游返回的 `carbon` 带 `low_kg_co2e`、`high_kg_co2e` 等范围，另含 `model_type`、`usage`、`energy` 的范围字段。
- 该形式不生成 `links.model`，因为 `model_class` 工具只接受文本模型。

### 2. carbon：多区域碳排比较

地址：

```text
soma-ai-emission-factors-saef-99ccc517@carbon=compare?model=<模型标识>&tokens=<非负整数>&region=<区域>&region=<区域>
```

示例：

```text
soma-ai-emission-factors-saef-99ccc517@carbon=compare?model=gpt-4o&tokens=1000000&region=eu-north-1&region=us-east-1
```

- 业务输入：`model`；`tokens` 为非负整数；至少一个 `region`，可重复出现。适配器去重后按原顺序传给上游。
- 上游工具：`compare_regions`。
- 中间转换：收集全部 `region` 参数，去除重复项，转成上游需要的数组 `regions`；校验每个区域非空。单个区域无法识别时由上游在 `errors` 中返回，不会当作有效行。
- 输出：上游返回的 `tokens`、`model`、`model_class`、`regions`（按 `kg_co2e` 升序的有效区域行，含 `region`、`region_used`、`kg_co2e`、`g_co2e`、`high_case_kg_co2e`、`water_ml`）、`errors`、`dataset_version`、`note`。这是对原始 `compare_regions` 返回结构的直接保留，适合 Agent 在 Python 中继续筛选、排序或导出。
- 该对象不预取各区域对应的 `emission` 对象，也不生成无法验证的附加链接。

### 3. model：文本模型类别

地址：

```text
soma-ai-emission-factors-saef-99ccc517@model=<URL 编码的模型标识>
```

示例：

```text
soma-ai-emission-factors-saef-99ccc517@model=gpt-4o
soma-ai-emission-factors-saef-99ccc517@model=claude-sonnet-4-5
```

- 业务输入：模型标识。含有斜杠、空格、加号等字符时应使用 URL 编码；地址解析时统一解码为原始模型标识。
- 上游工具：`model_class`。
- 中间转换：从地址中截取并解码模型名，调用 `{model}`。不经过搜索，不需要先获取内部 ID。
- 输出：`model`、`model_class`（A、B、C 或上游按规则给出的类别）、`description`、`dataset_version`。未匹配任何已知模式的文本标识由上游按保守类别 C 处理。
- 上游对嵌入、重排、图像、语音、视频等非文本模型会返回工具错误；适配器把这类错误作为 `OBJECT_NOT_FOUND` 抛出，不把错误包装成模型对象。完全未知的 MCP 调用失败仍抛错，不会返回空壳。

### 4. region：可寻址的区域对象

地址形式：

```text
soma-ai-emission-factors-saef-99ccc517@region=special:global
soma-ai-emission-factors-saef-99ccc517@region=special:eu-27
soma-ai-emission-factors-saef-99ccc517@region=country:ESP
soma-ai-emission-factors-saef-99ccc517@region=cloud:aws:eu-west-1
```

- 业务输入：区域种类及标识。`special` 为上游特殊值；`country` 为 ISO-3 国家/地区代码；`cloud` 为云厂商与云区域 ID，用冒号分隔。
- 上游工具：`list_regions`。
- 中间转换：解析区域地址后调用 `list_regions`，在 `special`、`country_codes` 或 `cloud_regions` 中精确匹配。云区域必须同时匹配 `provider` 和 `region`。未找到时抛 `OBJECT_NOT_FOUND`。
- 输出：`kind`、`id`、`dataset_version`；`special` 带 `description`，`country` 带 `name`，`cloud` 带 `provider` 与 `name`。这只是对 `list_regions` 返回记录的定位结果，不额外创造上游没有的区域。
- 上游 `list_regions` 只列出特殊值、云区域和 ISO-3 国家/地区；eGRID 子区域等虽然没有单独的 region 对象，仍可直接作为 `emission` 或 `carbon` 的 `region` 字符串参数传入。

## 搜索能力

搜索运行时身份：

```text
engine.id   = gateway.search:soma-ai-emission-factors-saef-99ccc517
engine.group = gateway.search
engine.name  = soma-ai-emission-factors-saef-99ccc517
```

`engine.id` 严格等于 `gateway.search:${engine.name}`；`search_engines[].id` 与导出的 `engine.id` 一致。

- 搜索输入：`query` 必填；`options.recallLimit` 控制返回条数，适配器限制在 1 到 50，缺省 10。
- 上游工具：`list_regions`。
- 中间转换：真实调用 `list_regions`，把特殊值、云区域和国家/地区代码展开为候选；把查询按空白切词，对候选的显示标签、区域 ID、云厂商和名称做不区分大小写的全部词匹配；返回单行 `text` 和可解析的 `region` 引用。
- 搜索输出：成功返回 `{ok: true, latencyMs, results: [{ref, text}]}`；`ref` 均指向上述 `region` 对象，可以直接再次调用 `resolve` 读取。上游失败或查询为空时返回 `{ok: false, latencyMs, error: {kind: 'api', message}}`。
- 搜索只覆盖区域，不伪造模型目录。上游没有列出全部模型或按名称搜索模型的工具，因此 `model` 对象只能通过已知模型标识直接读取。

## 上游工具与适配器职责

| 能力 | 上游工具 | 本适配器职责 |
| --- | --- | --- |
| 文本 token 排放估算 | `estimate_footprint` | 解析 `emission=footprint` 地址，校验 token，补默认区域，调用并校验响应字段 |
| 非文本计费单位估算 | `estimate_modality` | 解析 `emission=modality` 地址，转换 `count` 到 `unit_count`，校验正数 megapixels |
| 多区域比较 | `compare_regions` | 解析重复的 `region` 参数，去重成 `regions` 数组 |
| 文本模型类别 | `model_class` | 解析 URL 编码模型名，直接调用并返回类别 |
| 区域集合与详情 | `list_regions` | 按 `special`、`country`、`cloud` 精确匹配，或按查询词筛选搜索候选 |

没有把 `estimate_chat_usage` 单独暴露成一个业务对象。它只是“按消息数乘以固定 token 假设”的封装，Agent 若需要该口径，可用 `emission=footprint` 明确传入对应的 token 总数；适配器不隐藏消息数到 token 的换算假设。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展包；入口为 `index.mjs`。
2. `gateway.yaml` 中每个原生工具都绑定为独立的 `adapter_only` 实例，并全部列入扩展键 `soma-ai-emission-factors-saef-99ccc517` 的 `mcp_sources`。扩展键与 manifest 的适配器 ID 完全一致。
3. 上游启动命令为：

   ```text
   uvx --from "saef[mcp]==3.15.0" python -m saef.mcp_server
   ```

   这依赖环境中存在 `uv`/`uvx`，并需要能够从 PyPI 安装 `saef` 及其可选 `mcp` extra。首次启动可能需要下载包，因此每个 MCP 源配置了 60000 毫秒超时。
4. 不需要任何 API Key、Token、Cookie 或账号登录。上游工具全部只读，不产生外部账号配额，也不包含写操作。不要把任何实际凭据写入扩展包或 `gateway.yaml`。
5. 可选设置上游环境变量 `SAEF_REGION` 只影响上游自己的默认区域，本适配器在每次 `emission` 调用中显式传入 `region`；搜索与 `list_regions` 不受该变量影响。
6. 上游 `estimate_footprint`、`estimate_modality` 和 `compare_regions` 没有 `provider` 参数。若同一云区域 ID 被多个厂商使用且网格不同，上游可能报区域歧义，这是上游接口限制，本适配器不会猜测提供商。

## 错误处理

- 地址不符合任何已声明形式、缺少参数、参数重复、出现未知查询参数或数值校验失败：抛 `OBJECT_INVALID_REF`。
- `model` 或 `region` 地址语法正确，但上游查不到对应模型类别或区域：抛 `OBJECT_NOT_FOUND`。
- 上游 MCP 调用抛异常、返回 `isError`、返回无法解析的内容、缺少必要字段，或 `structuredContent` 不是对象：抛错，通常带 `UPSTREAM_ERROR`。不会把错误文本当作对象数据返回。
- 搜索运行时捕获错误并返回 `{ok: false, latencyMs, error: {kind: 'api', message}}`，符合搜索契约。

## 未实测情况

- 本次只依据提供的仓库节选、`server.json`、`src/saef/mcp_server.py`、`src/saef/_core.py` 与 `_calc.py` 等实现证据编写，没有实际启动 `uvx`，也没有对真实 MCP 服务执行示例调用。
- `uvx --from "saef[mcp]==3.15.0" python -m saef.mcp_server` 是根据 `mcp_server.py` 的 `main()`、可选 `mcp` extra 的说明、PyPI 包 `saef@3.15.0` 与 stdio 传输元数据推导出的启动方式；未验证该命令在目标环境中的首次安装耗时、extra 解析结果或模块入口是否会被包版本调整。
- 未确认 FastMCP 在当前版本中返回值一定放在 `structuredContent`。代码按契约优先读 `structuredContent`，否则读取第一个 `text` 内容并 JSON 解析；如果上游改成返回非 JSON 的文本或不同的包装字段，适配器会按解析失败处理。
- 示例中的 `gpt-4o`、`claude-sonnet-4-5`、`text-embedding-3-small`、`eu-west-1`、`eu-north-1`、`us-east-1`、`ESP` 均来自提供的文档或上游错误提示示例，但未在本次环境中逐个验证返回结果。
- 搜索排序按上游 `list_regions` 的枚举顺序展开，再做词匹配和条数截断；没有额外相关性打分，也未实测真实召回效果。
- 未实测网络受限、PyPI 不可达、上游服务超时、MCP 会话中断等情况下的具体错误文本；适配器会保留为错误，不会降级为伪造数据。
