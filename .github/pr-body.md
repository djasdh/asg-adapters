## 摘要

`telegram-beautyfree` 之前只接了 `list_dialogs` / `list_messages` 两个只读工具，`provides: []`，只能按坐标读会话/消息，不能搜索。上游 `mcp-telegram@3.0.0` 实际暴露了 111 个工具，其中包括 `search_global`（跨会话搜消息）与 `get_message`（按 ID 精确取消息）。这个 PR 把这两条接上，并把包版本升到 `0.2.0`。

## 改动

- **`gateway.yaml`**：新增两个 `adapter_only` MCP 源
  - `telegram_search_global` → 工具 `search_global`
  - `telegram_get_message` → 工具 `get_message`
  - 并入 `extensions.telegram-beautyfree.mcp_sources`
- **`index.mjs`**
  - 新增 `engine` 导出（`gateway.search:telegram-beautyfree`），类别 `social_media`，`requiresQuery: true`，默认 10 条 / 上限 100
  - `search(query, options, ctx)` 调 `search_global`，把每条命中 `{id, peerId, date, text}` 映射成候选项 `ref: telegram-beautyfree@message=<peerId>:<id>`；同一消息因命中片段不同返回多条时合并文本、去重
  - `resolve(message=…)` 先经 `get_message` 按 ID 精确读（单次 spawn，避免 15s 对象超时），失败时回退到最近 100 条 `list_messages`
- **`asg-extension.json`**：版本 `0.2.0`；`provides: ["search"]` + `search_engines` 条目；`message` 对象描述更新
- **`adapter.json`**：版本 `0.2.0`，更新 `files` 摘要
- **`README.md`**：补“搜索能力”一节，更新工具列表、限制与未实测项
- **`catalog/*`**：`rebuild` 重新生成的索引

## 验证

在本地 ASG 0.7.0-rc.1 + 已登录的 `~/.telegram-agent/` 会话上：

```python
hits = search('niri', engines=['gateway.search:telegram-beautyfree'], categories=['social_media'], limit=3)
# → 3 条，例如 telegram-beautyfree@message=8981958449:40495
resolve('telegram-beautyfree@message=8981958449:40495')
# → type=message，get_message 直接命中
search('niri', categories=['social_media'], limit=3)  # 类别自动路由也命中
```

`node --test test/*.test.mjs`（Node 26）：42 passed / 0 failed。
