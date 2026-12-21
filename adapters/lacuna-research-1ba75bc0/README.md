# Lacuna Research 单源适配器

适配器 ID 为 `lacuna-research-1ba75bc0`，对接上游 **Lacuna Research MCP**（`io.github.tiptreesystems/lacuna-research-mcp`，材料标注版本 `0.6.20`）。Lacuna 是 Tiptree Systems 提供的机器学习研究图谱，覆盖论文、研究方向、作者、场馆、机构、模型及研究地图。

## 上游地址与部署

- 类型：远端 Streamable HTTP MCP。
- 地址：`https://lacuna.tiptreesystems.com/api/mcp`。
- 部署方式：网关通过 `type: http` 直连上述地址，不需要本地安装 Python 包，也不使用 `npx`。
- 网关为三个原生工具分别建立独立 MCP 源实例，再统一挂到 `lacuna-research-1ba75bc0` 扩展下：
  - `search_lacuna`：搜索入口。
  - `get_paper`：按论文标识读取论文。
  - `get_resource`：按统一资源标识读取研究方向、场馆、模型和研究地图。

## 凭据要求

根据所给公开文档，宿主 MCP 服务可直接连接，无需 Lacuna 账号或本地 Python 环境，因此当前 `gateway.yaml` 未配置认证头。若未来部署环境要求认证，应在网关头配置中使用 `env:变量名` 占位，不要把实际密钥写入配置文件或本仓库。

## 对象与地址

所有对象地址都以适配器 ID 开头，地址中的 `=` 右侧是上游资源标识：

| 对象 | 地址格式 | 说明 |
| --- | --- | --- |
| 论文 | `lacuna-research-1ba75bc0@paper=<paper-id>` | 调用 `get_paper`，参数为 `paper_id`。 |
| 研究方向 | `lacuna-research-1ba75bc0@route=<route-id>` | 通过 `get_resource` 读取。 |
| 场馆 | `lacuna-research-1ba75bc0@venue=<venue-id>` | 通过 `get_resource` 读取。 |
| 模型 | `lacuna-research-1ba75bc0@model=<model-id>` | 通过 `get_resource` 读取。 |
| 研究地图 | `lacuna-research-1ba75bc0@map=<map-id>` | 通过 `get_resource` 读取。 |

论文示例使用上游公开文档中 FlashAttention 页面给出的论文标识。其他对象的示例用于展示具体可用的地址格式，是否对应目标记录应以搜索或上游查询结果为准。`resolve` 不依赖搜索历史，只需要完整对象地址即可冷启动读取；上游对象不存在或未授权时分别抛出 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`。

## 搜索

搜索入口为 `gateway.search:lacuna-research-1ba75bc0`，调用上游 `search_lacuna`，参数为 `query` 与 `limit`。返回结果会从上游结构化结果中识别论文、方向、场馆、模型和地图，并生成单行结果文本与可解析对象地址；如果上游只返回文本，则从文本中可识别的 Lacuna 论文标识生成论文结果。搜索响应中的每个 `ref` 均来自当次上游结果，不跨会话缓存，也不会猜测不存在的标识。

## 未实测情况

本环境未对线上服务执行真实 MCP 调用，也没有拿到材料之外的完整工具级 JSON Schema。当前实现依据材料中出现的工具名及公开 README 的调用线索，采用 `get_paper.paper_id`、`get_resource.uri`、`search_lacuna.query`、`search_lacuna.limit` 参数；响应解析兼容 `structuredContent`、JSON 文本和普通文本结果。正式部署前应使用实际服务核对这三个工具的参数名与返回结构，并在需要时调整适配器。
