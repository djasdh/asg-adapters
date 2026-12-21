# GMapsScraper 适配器

## 上游与地址

- 上游：GMapsScraper 托管的 MCP 服务 `app.gmapsscraper/google-maps`，版本 `1.0.0`。
- 传输地址：`https://gmapsscraper.app/mcp`，Streamable HTTP。
- 仓库：`https://github.com/coodersio/gmapsscraper-mcp`，文档：`https://gmapsscraper.app/mcp-server/`。
- 适配器 ID：`gmapsscraper-216c330d`。
- 只调用三个只读工具：`get_place`、`find_place_id`、`extract_emails`。未调用 `start_area_search`，因为它会创建后台任务并可能计费。

## 可寻址对象

| 对象 | 引用示例 | 上游调用 |
|---|---|---|
| `place` | `gmapsscraper-216c330d@place=ChIJN1t_tDeuEmsRUsoyG83frY4` | `get_place({ place_id })` |
| `map` | `gmapsscraper-216c330d@map=Franklin%20Barbecue%2C%20Austin%2C%20TX` | `find_place_id({ query })` |
| `email` | `gmapsscraper-216c330d@email=https%3A%2F%2Ffranklinbbq.com%2F` | `extract_emails({ url })` |

`map` 的值是 URL 编码后的地点名称、Google Maps 链接或 Place ID；`email` 的值是 URL 编码后的网页 URL。地点有网站时，`place.data` 的 `links.emails` 会指向对应网站的邮箱对象；`map` 返回地点标识时，`links.place` 指向完整地点对象。所有对象都能仅凭 ref 冷启动读取，不依赖之前的搜索或会话。

## 凭据要求

- 上游要求 `Authorization` 请求头。`gateway.yaml` 默认使用文档公开的试用值 `Bearer demo`，不需要个人密钥；该模式只对 `get_place`、`find_place_id` 返回固定样例数据，不产生费用，因此适合验证 `place` 与 `map`。
- 文档未说明 `demo` 可用于 `extract_emails`。该工具在付费方案按结果计费，免费方案仅有每日额度，实际读取邮箱需要自己的 GMapsScraper API Key，并可能受套餐或额度限制；鉴权、套餐或额度错误会以 `OBJECT_AUTH_REQUIRED` 报出。
- 使用真实密钥时，把 `gateway.yaml` 中三个 `Authorization` 值改为 `env:GMAPSSCRAPER_AUTHORIZATION`，并在运行环境设置该变量为完整的 `Bearer <API_KEY>`。不要提交真实密钥。
- 本文件不包含任何真实凭据。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放到 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并进网关配置，保持源键名唯一。
3. 直接使用 HTTP 上游，无需 `npx` 或额外依赖。要读取真实数据时，按上文用环境变量替换试用请求头。
4. 适配器入口只导出 `resolve`；对象类型由 manifest 声明，不提供独立搜索入口。

## 未实测与限制

- 当前环境不能联网调用上游，且没有真实 API Key；因此所有工具调用、返回结构及示例均未对线上服务实测。参数名依据上游文档中“读取一个 Place ID”“从名称、Maps 链接或 Place ID 定位”“从一个网页提取邮箱”的说明实现。
- 未适配 `search_google_maps`：材料没有给出其完整的输入 Schema，无法准确实现自由文本拆分为关键词、地点和筛选条件，故不猜测参数，也没有声明搜索能力。
- `start_area_search` 与 `get_search_job` 未适配：前者会启动后台任务，不符合只读约束；后者离开任务 ID 无法独立冷启动。
- `get_place`、`find_place_id` 原样返回上游地点与定位数据；`extract_emails` 的结果归一化为 `{ url, emails }`。若上游实际返回结构或字段名与文档描述不同，适配器会报错而不会伪造数据。
- 上游失败不会作为对象返回：未找到通常映射为 `OBJECT_NOT_FOUND`，鉴权/套餐问题映射为 `OBJECT_AUTH_REQUIRED`，其余工具错误原样抛出。
