# CardMove 易经六十四卦·黄历·八字基准适配器

适配器 ID：`cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7`  
上游平台：CardMove（NextMove）MCP 服务 `io.github.lkj1998/cardmove-bazi-mcp`

## 上游与地址

- 上游仓库：<https://github.com/lkj1998/cardmove-bazi-mcp>
- 上游远程 MCP：`https://nextmove.im/mcp`
- 上游 npm 包：`cardmove-bazi-mcp@1.1.0`
- 上游文档入口：`https://nextmove.im/docs/en/features/open-api`
- 任务给定的上游版本：`1.2.0`，revision `9829fc3d5a2529390273f318f2de1b98aa164b0a`

适配器身份与上游平台、仓库及 server 名分开管理；对外对象引用统一使用本适配器 ID 作为前缀，由网关按首个 `@` 分发。

## 已暴露对象

| 对象类型 | 地址格式 | 上游工具 | 适用数据 |
| --- | --- | --- | --- |
| `iching_hexagram` | `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@hexagram=<1-64>` | `lookup_iching_hexagram` | 《易经》六十四卦，按文王卦序查询 |
| `almanac` | `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@almanac=<YYYY-MM-DD>` | `get_chinese_almanac` | 指定公历日期的农历、干支、节气与黄历宜忌 |
| `bazi_benchmark` | `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@benchmark=22` | `verify_bazi_test_vectors` | 22 条八字精确秒测试向量的实时校验报告 |

可直接冷启动查询的实际示例：

- `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@hexagram=1`
- `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@almanac=2025-01-29`
- `cardmove-bazi-qi-men-dun-jia-i-ching-2f491ba7@benchmark=22`

对象地址会在适配器内校验并转换：

- `hexagram=1` 至 `hexagram=64` 转为上游 `lookup_iching_hexagram` 的 `number` 参数；
- `almanac=YYYY-MM-DD` 先校验为真实有效的公历日期，再转为 `get_chinese_almanac` 的 `date` 参数；
- `benchmark=22` 调用无参数工具 `verify_bazi_test_vectors`。

## 范围与未实现能力

本适配器只暴露上述三个可独立寻址的只读对象，不提供搜索索引或搜索能力，因为上游工具列表中没有搜索工具。

`calculate_bazi_pillars` 与 `calculate_qimen_dunjia` 虽然出现在节选的工具说明中，但节选没有给出完整的输入 Schema，无法在不猜测字段名、时间格式、城市参数和经度时区组合的前提下可靠构造地址与调用参数，因此没有为它们生成不可验证的对象，也没有仅凭工具名称臆造八字或奇门盘数据。

## 调用链与错误处理

1. 网关按适配器前缀分发，将 `hexagram=...`、`almanac=...` 或 `benchmark=22` 交给 `index.mjs` 的 `resolve`。
2. `resolve` 在适配器内完成地址校验、ID 转换和参数构造。
3. 适配器仅通过 `ctx.mcp.call` 调用 `gateway.yaml` 中绑定的三个 `cardmove_bazi_*` 源。
4. 上游返回的 `structuredContent` 优先作为对象数据；没有该字段时解析文本内容中的 JSON，若不是 JSON 则返回 `{ text }`。
5. 上游 `isError` 响应不会被当成业务对象；适配器按错误文本映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR` 并抛错。非法地址抛出 `OBJECT_INVALID_REF`，空响应抛出 `UPSTREAM_EMPTY_RESULT`。

未添加 `links`，因为节选未给出可稳定解析的关联编号字段，避免生成不可解析的伪关联。

## 部署

`gateway.yaml` 已声明三个独立的 MCP 源，全部使用远端 Streamable HTTP 传输并设置 `adapter_only: true`：

```yaml
transport:
  type: http
  url: "https://nextmove.im/mcp"
```

无需本地安装 Node 依赖即可由网关连接远端服务。若部署环境必须使用本地进程，可将每个源的 `transport` 替换为上游包对应的真实启动方式：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "cardmove-bazi-mcp@1.1.0"]
```

该包要求 Node.js `>=20.0.0`。部署时同步放置 `asg-extension.json`、`index.mjs` 与 `gateway.yaml`。

## 凭据要求

节选文档给出的托管端点 `https://nextmove.im/mcp` 未声明必须登录或必须携带 API Key，因此默认配置没有设置认证头，也没有包含任何实际凭据。

如果实际部署时上游要求鉴权，应在网关配置中使用环境变量占位符，例如：

```yaml
headers:
  Authorization: "env:CARDMOVE_TOKEN"
```

令牌只通过部署环境的 `CARDMOVE_TOKEN` 注入，不写入仓库、README 或适配器代码。

## 未实测情况

本次交付未对 `https://nextmove.im/mcp` 发起真实线上调用，以下事项未实测并需在部署环境确认：

- 远程端点当前是否无需凭据、是否有 IP 限制、速率限制或地区限制；
- 上游工具实际输入 Schema 中 `number`、`date` 字段名及日期字符串格式是否与节选文档描述一致；
- `lookup_iching_hexagram`、`get_chinese_almanac`、`verify_bazi_test_vectors` 的真实响应结构及是否返回 `structuredContent`；
- `benchmark=22` 对应的测试向量数量是否随后续上游版本变化。

所有调用均为只读查询或校验，不调用写操作。
