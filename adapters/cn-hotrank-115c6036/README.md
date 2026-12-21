# CN HotRank 中文热榜适配器

- 适配器 ID：`cn-hotrank-115c6036`
- 上游身份：`io.github.Aiearn-lab/cn-hotrank`（CN HotRank）
- 上游仓库：https://github.com/Aiearn-lab/cn-hotrank
- 上游版本证据：仓库登记版本 `0.2.2`，固定修订 `565c944832c82bcfd43407c8a8e106a220a026a6`
- 上游远端地址：`https://cn-hotrank.7388603.workers.dev/http`（Streamable HTTP）

## 提供的能力

本适配器提供一种对象 `trend`，表示某个中文内容平台的实时热榜。地址格式：

```text
cn-hotrank-115c6036@trend=<platform>
```

可用平台与示例：

| 平台参数 | 示例地址 | 说明 |
| --- | --- | --- |
| `toutiao` | `cn-hotrank-115c6036@trend=toutiao` | 今日头条热榜 |
| `douyin` | `cn-hotrank-115c6036@trend=douyin` | 抖音热榜 |
| `weibo` | `cn-hotrank-115c6036@trend=weibo` | 微博热搜 |
| `baidu` | `cn-hotrank-115c6036@trend=baidu` | 百度热搜 |

返回数据包含平台标识、平台名称、抓取时间、响应生成时间、上游降级缓存标记 `stale`，以及按排名排列的 `items`。每个条目包含 `rank`、`title`、`heat`，上游提供时还会包含 `tag` 与 `url`。对象顶层的 `links` 指向同服务其他平台的热榜，便于跨平台对照。

未提供搜索能力：上游只有按平台读取热榜的工具，没有按关键词检索的接口，因此本适配器不声明 `search`，也不提供搜索入口。

## 调用链与参数

1. 适配器从地址中解析平台参数，仅接受 `toutiao`、`douyin`、`weibo`、`baidu`。
2. 通过网关绑定的上游工具 `get_hot_rank` 读取数据，参数固定为 `platform=<平台>`、`count=50`，不传 `force`，沿用上游默认缓存策略。
3. 上游响应按 `structuredContent` 或 `content` 中的文本 JSON 解析，并校验 `results`、对应平台结果、`ok` 与 `items`。
4. 返回的 `items` 直接来自上游，不做排序、拼接或补造；`stale=true` 表示上游抓取失败后返回了旧缓存。
5. 没有分页：单一平台最多返回 50 条，全部内嵌在 `trend` 对象中。

错误码：

- `OBJECT_INVALID_REF`：地址格式错误或不支持的平台。
- `OBJECT_NOT_FOUND`：上游响应中没有所请求平台的结果。
- `OBJECT_UNAVAILABLE`：上游调用失败、工具报错、响应格式异常或该平台 `ok=false`。

## 网关配置与部署

将 `gateway.yaml` 片段合并到网关配置。片段只绑定 `get_hot_rank` 一个原生工具实例 `cn_hotrank_get_hot_rank`，并以 `adapter_only: true` 限定为适配器内部调用；扩展键为适配器 ID。`list_platforms` 未被本适配器使用，因此未绑定。

上游是公网 Streamable HTTP 远端，不需要本地 `npx` 启动，也不需要请求头。当前远端公开读取，不需要凭据；如果后续上游改为需要认证，只能在网关配置中用 `env:NAME` 引用环境变量，不要把实际密钥写入仓库或本文件。

上游 README 说明其生产域名 `workers.dev` 在中国大陆可能受 DNS 污染或 SNI 阻断影响。适配器本身不改变网络路径，部署网关时应确保运行环境能够访问该地址；无法直连时应通过可用的网络出口访问，而不是改用其他未声明的上游地址。

## 凭据要求

- 读取当前远端不需要任何凭据。
- 不需要配置 `Authorization` 或其他密钥。
- 仓库、示例和网关片段均不包含实际凭据。

## 未实测与边界说明

- 本次交付未实际调用上游：没有验证该远端此刻的可用性、TLS、DNS 或返回内容。实现依据是任务给出的仓库登记信息、上游 README、`src/types.ts` 与工具参数说明。
- `get_hot_rank` 的 `platform` 参数在 README 中仅列出 `toutiao`、`douyin`、`weibo`、`baidu`、`all`；适配器只暴露前四个具体平台，不提供 `all` 聚合地址，避免把多个平台混成一个不可独立寻址的对象。
- 仓库登记的平台列表包含 `zhihu` 与 `github`，但上游 README 明确知乎暂缓，且工具参数未列出这两个平台或 GitHub。没有充分接口证据，因此未提供对应地址。
- 上游 README 提到 B 站也处于暂缓状态，本适配器同样未提供。
- 若上游后续修改字段、错误结构或工具参数，适配器会按校验失败处理并返回 `OBJECT_UNAVAILABLE`，不会用伪造数据填充。
