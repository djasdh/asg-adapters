# ScrapeBeaver 适配器

## 上游与地址

- 适配器 ID：`scrapebeaver-86e46b03`
- 上游：ScrapeBeaver MCP，`com.scrapebeaver/mcp`，版本 `1.0.1`
- 地址：`https://api.scrapebeaver.com/mcp`
- 传输：远端 Streamable HTTP，无需本地安装或启动进程
- 上游仓库：<https://github.com/ScrapeBeaver/mcp>
- 文档中的站点：<https://scrapebeaver.com>

## 部署与凭据

在网关运行环境中设置 API Key：

```bash
export SCRAPEBEAVER_API_KEY="你的 ScrapeBeaver API Key"
```

网关通过请求头 `X-API-Key: env:SCRAPEBEAVER_API_KEY` 向上游认证。不要把真实密钥写入配置文件。按上游 README，密钥需要在 scrapebeaver.com 注册后创建；免费计划每月 100 credits，失败请求不扣费。具体额度和计费以站点为准。

该上游没有无需凭据即可读取的公开示例，因此本适配器不提供免登录示例。没有有效密钥时，解析地址会得到 `OBJECT_AUTH_REQUIRED`，不会把认证错误当成业务数据。

## 对象与地址

所有查询词都使用 `encodeURIComponent` 编码后放在等号后；地址中的查询词就是该结果集的定位依据，可直接冷启动读取，不依赖先前的搜索、工具列表或会话。

| 类型 | 地址格式 | 示例 | 读取的上游工具 |
|---|---|---|---|
| `news` | `scrapebeaver-86e46b03@news=<查询词>` | `scrapebeaver-86e46b03@news=espresso` | `google_news` |
| `image` | `scrapebeaver-86e46b03@image=<查询词>` | `scrapebeaver-86e46b03@image=espresso` | `google_images` |
| `video` | `scrapebeaver-86e46b03@video=<查询词>` | `scrapebeaver-86e46b03@video=espresso` | `google_videos` |

含空格或非 ASCII 字符的查询词需要编码，例如：

```text
scrapebeaver-86e46b03@news=best%20espresso%20machine
```

解析结果统一为：

```json
{
  "query": "解码后的查询词",
  "result": "上游对应工具返回的完整 JSON"
}
```

`result` 保留上游的原始结构。本适配器不解析或重写结果行，也不生成额外链接，因此不会产生无法再次解析的引用。三个对象均只读，不调用任何写操作。

## 未包含的能力

- 未提供 `answer` 对象：材料只说明了 `llm_ask` 和 `llm_get_task` 的用途，没有给出模型/提供方参数、任务提交参数、任务 ID 字段和轮询条件；在这些接口未明确前不实现，避免猜测。
- 未实现网关搜索入口：材料没有给出各 Google 工具的结果字段和稳定单条记录标识，无法可靠地把结果行转成可再次解析的业务引用。
- 未使用 `google_search`、`google_search_advanced` 和 `google_ai_overview`。

## 未实测说明

- 本适配器未对真实服务执行在线请求，也未验证账户额度、地区/语言默认值或上游实际返回结构。
- 交付材料未包含上游工具的输入 Schema 和完整响应 Schema。实现只依据 README 中明确列出的工具用途，使用单个查询参数 `query` 调用 `google_news`、`google_images`、`google_videos`，并原样返回响应 JSON。若上游实际参数名或响应包装与文档节选不同，需要按实际 Schema 调整后再使用。
- 上游工具错误会映射为 `OBJECT_FETCH_FAILED`；检测到认证类错误时映射为 `OBJECT_AUTH_REQUIRED`。`OBJECT_INVALID_REF` 表示地址格式或查询词无效。
</parameter>
