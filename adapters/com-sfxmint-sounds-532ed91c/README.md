# SFXMint 音效适配器（com-sfxmint-sounds-532ed91c）

本扩展只暴露两类业务能力：

- 按自然语言描述搜索 SFXMint 免费 CC0 音效，返回候选引用。
- 通过引用直接读取单个音效或一个音效集。

不暴露下载、生成、听音页、连接账号等需要额外确认或登录的能力。上游原件均为只读元数据工具。

## 搜索

### 业务输入

- `query`：必填，非空字符串，描述想要的声音，例如 `short soft click for a UI button`。
- `options.recallLimit`：可选，正整数，限制返回候选数量；未提供时返回上游全部合规候选。

### 上游工具

调用 `search_sounds`，参数为：

```json
{ "query": "<去除首尾空白后的搜索词>" }
```

### 必要的中间转换

1. 从 MCP 返回的 `structuredContent` 读取结果；若为空，则读取第一个 `text` 内容并按 JSON 解析。
2. 只从 `results`、`candidates`、`sounds`、`items`、`matches` 中提取合规候选。`closest`、`near_matches` 等近似匹配不会被提升为候选。
3. 依次从候选的 `id`、`sound_id`、`soundId`、`slug`、嵌套 `sound.id` 或 `sound.slug` 提取音效标识；必要时从 `/dl/<name>.mp3|wav|ogg` 地址中提取标识。
4. 将标识编码后拼成 `com-sfxmint-sounds-532ed91c@sound=<id>`。
5. 将名称或标题、描述、时长和页面地址或文件地址合并为单行文本，作为候选说明。

### 业务输出

成功：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    {
      "ref": "com-sfxmint-sounds-532ed91c@sound=ui-click-30",
      "text": "UI Click — Short UI click sound — 120ms — https://sfxmint.com/..."
    }
  ]
}
```

失败：

```json
{
  "ok": false,
  "latencyMs": 12,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

上游调用错误、空搜索词或无法解析的 JSON 都会作为 `kind: "api"` 的错误返回。

## 对象：sound

### 业务输入

引用格式：

```text
com-sfxmint-sounds-532ed91c@sound=<id>
```

例如：

```text
com-sfxmint-sounds-532ed91c@sound=ui-click-30
```

`<id>` 可进行 URL 编码；解析时会解码并拒绝空值、空白和 `@`。

### 上游工具

调用 `get_sound`，参数为：

```json
{ "id": "<解码后的音效标识>" }
```

### 必要的中间转换

读取 MCP 返回的 `structuredContent` 或 JSON 文本。若返回对象只有唯一的 `sound` 字段，则取出该字段；否则保留原响应对象。结果必须是对象，否则按找不到对象处理。

### 业务输出

```json
{
  "type": "sound",
  "data": {
    "id": "ui-click-30",
    "name": "UI Click",
    "description": "Short UI click sound",
    "acoustics": {},
    "license": "CC0-1.0"
  }
}
```

错误码：

- `OBJECT_INVALID_REF`：地址不是 `sound=<id>` 或 `set=<id>`，或标识为空、含空白或 `@`。
- `OBJECT_NOT_FOUND`：上游返回未找到，或结果不是对象。
- `OBJECT_RATE_LIMITED`：上游返回限流或额度用尽。
- `OBJECT_AUTH_REQUIRED`：上游返回凭据或权限相关错误。
- `OBJECT_UNAVAILABLE`：其他上游调用或解析错误。

## 对象：set

### 业务输入

引用格式：

```text
com-sfxmint-sounds-532ed91c@set=<id>
```

例如：

```text
com-sfxmint-sounds-532ed91c@set=retro-game
```

文档列出的其他集合标识包括 `ui-crisp`、`checkout`、`platformer`、`fantasy-rpg`、`ai-coding-tool` 等。

### 上游工具

调用 `get_sound_set`，参数为：

```json
{ "id": "<解码后的集合标识>" }
```

### 必要的中间转换

读取 MCP 返回的 `structuredContent` 或 JSON 文本。若返回对象只有唯一的 `set` 字段，则取出该字段；否则保留原响应对象。结果必须是对象，否则按找不到对象处理。集合内包含的音效直接保留在返回数据中，不额外发起读取。

### 业务输出

```json
{
  "type": "set",
  "data": {
    "id": "retro-game",
    "name": "Retro Game",
    "sounds": []
  }
}
```

错误码与 `sound` 对象相同。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展包目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。三个上游工具各自绑定一个私有实例，`adapter_only: true`，只由 `com-sfxmint-sounds-532ed91c` 扩展引用。
3. 上游传输为 Streamable HTTP，地址为 `https://sfxmint.com/mcp?ref=registry`，超时 30 秒，不需要本地 Node 包、`npx` 或额外 npm 依赖。

## 凭据要求

- 搜索和读取音效或集合的元数据不需要 API Key，因此 `gateway.yaml` 未配置 `Authorization` 头。
- 免费账户的 API Key 仅用于下载等能力；本适配器没有暴露下载或生成工具，因此不需要提供该 Key。
- 无 Key 的免费额度按上游说明为每网络每天 20 次查询或工具调用；超限时上游可能返回 429，本适配器会转为错误结果。
- 仓库和配置中不包含任何实际凭据。

## 未实测情况

- 本实现仅依据所给仓库文档、技能说明和注册表信息编写，未在真实 SFXMint MCP 端点上执行在线调用。
- 上游入参 Schema 未随材料提供；`search_sounds`、`get_sound`、`get_sound_set` 的参数名按文档中的“搜索”“by id”“set ID”语义使用 `query`、`id`、`id`，未通过在线 `tools/list` 验证。
- 上游响应按 `structuredContent` 与 JSON 文本两种形式做了兼容解析，候选字段名、集合字段名和包装层级未逐一实测。
- 示例中的 `retro-game`、`ui-click-30` 来自文档列出的集合与音效地址，未在线确认当前目录是否仍保留这些标识；若上游目录变化，读取会返回对象错误。
