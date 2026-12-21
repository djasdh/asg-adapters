# Ludivin 星历适配器

适配器 ID：`com-ludivin-ephemeris-3090a24e`。上游发布者为 `com.ludivin`，npm 包为 `@cosmosos/mcp-ephemeris@0.4.3`；适配器身份与上游平台/发布者身份分开标识。

## 上游

- 仓库：https://github.com/kairosastro-sketch/mcp-ephemeris
- npm 包：`@cosmosos/mcp-ephemeris`，固定版本 `0.4.3`
- 托管 MCP 地址：`https://ludivin.com/api/mcp`（可选）
- 文档说明：基于 NASA JPL DE440 纯 TypeScript 计算星历，并声称与 JPL Horizons 校验；工具结果由上游计算，不由模型计算。

## 地址与对象

所有对象均通过 `com-ludivin-ephemeris-3090a24e@类型=值` 访问，`ref` 可直接冷启动解析，不依赖搜索或会话历史。

- `sky=<UTC 时刻>`：调用 `get_planet_positions`，返回指定时刻的行星位置。
- `moon_phase=<UTC 时刻>`：调用 `get_moon_phase`，返回月相、照亮比例、地月距离及近地点/远地点信息。
- `aspects=<UTC 时刻>`：调用 `get_aspects`，返回相位网格。
- `current_sky=<纬度>,<经度>`：调用 `get_current_sky`，返回该地点服务器当前时刻的天空数据。示例 `current_sky=48.8566,2.3522` 无需凭据即可读取，属于公开动态数据。

时刻可写为 `YYYY-MM-DD`（按 UTC 00:00:00 处理）或 `YYYY-MM-DDTHH:MM:SSZ`；坐标须在合法经纬度范围内。不带时区的本地时间、非 UTC 偏移和自由文本日期不会被猜测转换。

## 部署

使用本地 stdio 启动，每个原生工具在 `gateway.yaml` 中单独绑定一个 MCP 实例：

```yaml
transport: {type: stdio, command: npx, args: ['-y', '@cosmosos/mcp-ephemeris@0.4.3']}
```

需要本机可执行 `npx`、Node.js 20 或更高版本，并允许访问 npm 仓库以下载或解析包。首次启动可能较慢，因此超时设置为 45000 毫秒。上游文档提供无需额外基础设施的 `npx` 用法。

也可改用托管流式 HTTP 地址 `https://ludivin.com/api/mcp`，但本适配器交付配置采用固定 npm 版本的 stdio 方式；若改用远端，应自行确认其可用性、条款与是否需要额外请求头。

## 凭据要求

按上游 README 的 stdio 快速开始说明，本地 npm 包调用不需要 API 密钥或其他业务凭据，本适配器未配置任何实际凭据。若上游托管地址或未来版本增加限流、授权或密钥要求，需由部署方以 `env:变量名` 方式自行提供，不要把密钥写入仓库。本适配器为只读，仅调用上述四个计算类工具，不调用写操作。

## 未实测与边界

- 本次交付未联网启动上游服务，也未实际调用任何工具；`README.md` 中的工具名称和输入参数来自所提供材料，实际响应字段未经过现场验证。
- 适配器不猜测上游 JSON 字段结构：优先使用 `structuredContent`，否则解析文本内容中的 JSON 对象；若上游只返回人类可读文本、返回数组或返回错误结果，会明确失败而不是伪造数据。
- 仅暴露文档中参数明确且无需猜测枚举值的四个工具。`get_ingresses`、`get_retrograde_windows`、`get_next_eclipse` 等需要天体名称、食种类等未在材料中给出完整取值约束，因此未纳入；其余工具也未纳入。
- 不提供搜索能力：上游材料没有给出可验证的自由文本搜索工具或搜索响应结构。
- 托管端点的无凭据可用性、限流和响应差异未实测；本地 `npx` 首次下载依赖网络的可用性也未实测。
