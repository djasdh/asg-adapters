# ai-prices-b4885cad

## 职责

本包把上游 AI API 价格 MCP 封装为两类业务原子能力：

- 搜索：按模型名、slug 或关键词返回候选模型引用。
- 对象读取：按模型引用返回该模型在全部已定价供应商处的标准美元列表价。

不暴露月度费用估算、两个模型对比或分类最低价排行；这些由 Agent 根据已读取的报价数据在 Python 中计算。对象读取不依赖先搜索，也不依赖会话历史。

## 业务输入

### 搜索

调用导出的 `engine.runtime.search(query, options, ctx)`。

- `query`：必填字符串，模型名、slug 或关键词，例如 `gpt-oss`、`claude sonnet`、`flux`。
- `options.category`：可选，取值为 `text`、`image`、`video`、`transcription`、`tts`、`search`、`embedding`。
- `options.recallLimit`：可选召回条数。上游最多返回 10 条，本包将其限制在 1 至 10，缺省为 10。

### 对象读取

对象类型为 `model`，地址格式：

`ai-prices-b4885cad@model=<category>/<encodeURIComponent(model-name)>`

示例：

- `ai-prices-b4885cad@model=text/gpt-oss-120b`
- `ai-prices-b4885cad@model=image/dall-e-3`

地址中的模型名必须是上游返回的模型显示名。读取时只需要该引用，不需要先调用搜索或读取工具列表。

## 业务输出

### 搜索

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 123,
  "results": [
    {
      "ref": "ai-prices-b4885cad@model=text/gpt-oss-120b",
      "text": "gpt-oss-120b (text): from $0.065 ..."
    }
  ]
}
```

`results[].text` 为单行候选摘要，来自上游搜索行，包含模型名、分类、最低起价、供应商数量及页面链接。没有匹配时返回 `ok: true` 和空数组；上游调用或参数错误时返回 `ok: false`，并给出 `error.kind` 与 `error.message`。

### 对象读取

成功时返回 `{ type: "model", data }`，其中：

- `model`：上游规范化后的模型显示名。
- `category`：模型分类。
- `ref`：规范化对象引用。
- `offers`：按价格升序排列的报价数组。
  - 文本模型报价包含 `rank`、`seller`、`inputUsdPer1mTokens`、`outputUsdPer1mTokens`、`pricingUrl`，以及上游存在时的 `cachedInputUsdPer1mTokens`、`contextTokens`。
  - 非文本模型报价包含 `rank`、`seller`、`priceUsd`、`unit`、`pricingUrl`。上游打印的 `seller` 可能包含规格或质量变体说明。
- `compareUrl`：上游输出的价格页链接，存在时返回。
- `updated`：上游数据集更新日期，存在时返回。

读取失败时抛出带 `code` 的错误：地址格式错误为 `OBJECT_INVALID_REF`，未找到或未精确匹配模型为 `OBJECT_NOT_FOUND`，上游传输或格式异常分别为 `UPSTREAM_UNAVAILABLE`、`UPSTREAM_FORMAT`。这些价格是标准列表价，不包含批量、缓存协商或承诺用量折扣。

## 上游工具与中间转换

### `find_models` -> 搜索

绑定键为 `ai_prices_find_models`，真实上游工具为 `find_models`。

- 输入转换：将业务 `query` 与可选 `category` 直接传给上游。
- 输出转换：丢弃页脚，只解析以 `- ` 开头的候选行；从每行的 `模型名 (分类):` 提取分类和显示名，生成 `ai-prices-b4885cad@model=<分类>/<编码后的显示名>` 引用。
- 若上游返回 `No model matches ...`，转为空结果。
- `recallLimit` 由本包在上游最多 10 条的结果上截取，不向上游伪造更大的限制。

### `model_prices` -> 读取 `model`

绑定键为 `ai_prices_model_prices`，真实上游工具为 `model_prices`。

- 输入转换：解析对象地址，将 `category` 与解码后的模型显示名传给上游。
- 精确性检查：仅当上游响应首行的模型名和分类与地址中的目标完全一致时才返回对象；若上游按模糊匹配选中了其他模型，则停止并抛出 `OBJECT_NOT_FOUND`，不把近似第一项当作目标。
- 输出转换：解析首行标题，解析编号报价行。文本模型从 `input / output per 1M tokens` 行提取输入、输出、缓存输入和上下文；其他分类从 `价格 单位` 行提取 `priceUsd` 与 `unit`。同时从页脚提取 `Compare with your volume:` 链接和 `updated YYYY-MM-DD` 日期。
- 若上游返回 `No model matches ...`，抛出 `OBJECT_NOT_FOUND`。

### 未绑定的上游工具

`estimate_monthly_cost`、`compare_models`、`cheapest_models` 未映射为业务能力。它们分别是月度费用计算、两模型比较和分类排行，可由 Agent 使用 `model` 对象中的 `offers` 在本地完成。

## 部署与凭据

- `gateway.yaml` 为两个上游工具各创建一个私有、仅适配器可见的 MCP 实例，分别绑定 `find_models` 和 `model_prices`。
- 启动方式：`npx -y ai-api-prices@1.0.2`，stdio 传输，超时 30 秒。需要 Node.js 18 或更高版本、可用的 npm 网络与首次下载权限。
- 上游数据由服务端从公开数据文件读取，无需登录、API Key、Cookie 或其他凭据；本包也不包含任何实际凭据。
- 若运行环境需要代理，应在网关进程环境中配置网络代理；凭据占位符在本任务中不需要。

## 未实测情况

本包依据给定上游文档、服务端源码与测试静态编写，未在当前环境启动 `npx`、连接上游 stdio 服务或实际请求在线数据。网络可达性、首次包下载耗时、当日数据内容以及未来上游文本格式变化均未实测。示例模型 `gpt-oss-120b` 和 `dall-e-3` 来自上游文档或测试；若上游当日数据删除了对应模型，读取会按设计返回 `OBJECT_NOT_FOUND`。
