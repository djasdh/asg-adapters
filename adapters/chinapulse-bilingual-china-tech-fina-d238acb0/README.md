# ChinaPulse 适配器

## 上游与地址

- 适配器 ID：`chinapulse-bilingual-china-tech-fina-d238acb0`
- 上游服务：`cn.cnpulse.pulse/chinapulse`，版本 `1.0.1`
- 上游仓库：`https://github.com/bbscs/chinapulse-api`
- 上游 MCP 地址：`https://pulse.cnpulse.cn/mcp`（Streamable HTTP）
- 使用的原生工具：`get_china_pulse`
- 本适配器只读，不调用任何写操作。

## 对象与引用

- `news=<category>`：分类新闻快照。当前仅开放文档可对应的分类：`finance`、`tech`、`dev`。
  - 示例：`chinapulse-bilingual-china-tech-fina-d238acb0@news=finance`
- `trend=<category>`：热点趋势快照。当前开放 `trending`。
  - 示例：`chinapulse-bilingual-china-tech-fina-d238acb0@trend=trending`

返回对象的 `data.content` 保留上游原始响应，可能是对象、数组或文本；`category` 和 `lang` 是适配器补充的调用上下文。未生成 `links`，因为现有材料没有给出可验证的对象间稳定关联关系。

## 凭据要求

上游 MCP 要求在请求头中携带 `X-API-Key`。请在部署环境设置 `CHINAPULSE_API_KEY`，`gateway.yaml` 中只使用 `env:CHINAPULSE_API_KEY` 占位，不包含实际密钥。上游公开文档提到存在只读演示密钥，但本交付不写入该密钥；未配置有效密钥时，上游可能拒绝请求。适配器会尝试把可识别的认证错误映射为 `OBJECT_AUTH_REQUIRED`，其余上游错误映射为 `UPSTREAM_ERROR`。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录。
2. 设置环境变量 `CHINAPULSE_API_KEY`。
3. 将 `gateway.yaml` 片段合并到网关配置，确保扩展 ID 与 manifest 一致。
4. 网关按首个 `@` 分发到扩展，随后由 `resolve` 解析 `news=...` 或 `trend=...`。

适配器仅通过 `ctx.mcp.call('get_china_pulse', { category, lang: 'both', limit: 20 })` 读取上游。未实现 `search` 能力：现有证据只列出 `search_china_pulse` 工具名，未提供其输入输出 Schema，因此不猜测查询参数或结果字段。

## 未实测情况

本交付未进行实时联网调用。工具名、MCP 地址、请求头名称以及 REST 示例参数来自提供的公开文档；`tech`、`dev`、`trending` 分类值是根据文档中的功能标签推断的，尚未逐项验证。上游响应的 JSON 字段结构也未在材料中给出，因此适配器对 `structuredContent` 以及 `content[].text` 中的 JSON 或文本均做兼容解析。若上游实际分类值、参数名或响应格式不同，需要在实测后调整实现。当前未开放单篇文章级引用，因为缺少可验证的文章 ID 格式；未使用 `search_china_pulse`、`get_daily_digest` 和 `list_pulse_sources`。
