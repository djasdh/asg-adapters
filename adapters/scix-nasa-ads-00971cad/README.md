# scix-nasa-ads-00971cad

## 上游

- 上游服务器：`io.github.yipihey/scix`（SciX / NASA ADS）0.4.1。
- 仓库：`https://github.com/yipihey/scix-client`，修订 `aadcce4cda84eb0246612ce06bf8f42dd44fb7dd`。
- 启动方式：通过 `uvx --from scix-client==0.4.1 scix serve` 经标准输入输出启动 MCP 服务。
- 上游提供天文学、物理学文献检索，以及引用、指标、导出和文库管理能力；本适配器只使用只读搜索能力。

## 地址与对象

- 文献：`scix-nasa-ads-00971cad@paper=1999ApJ...517..565P`
  - 以 ADS bibcode 定位，返回上游文献记录。
  - `links.metric` 指向该文献的指标对象，`links.citations` 指向被引文献集合。
- 被引文献集合：`scix-nasa-ads-00971cad@citation=1999ApJ...517..565P`
  - 使用 ADS 的 `citations(<bibcode>)` 查询构造。
  - 支持 `;offset=<非负整数>` 分页，例如 `...@citation=1999ApJ...517..565P;offset=50`。
  - `data.items` 中每项都是可解析的 `paper` 引用，`links.next`、`links.prev` 均为可解析的集合引用。
- 指标：`scix-nasa-ads-00971cad@metric=1999ApJ...517..565P`
  - 当前只映射上游文献记录里可确认的 `citation_count`，不虚构其他计量字段。

## 搜索

- 引擎 ID：`gateway.search:scix-nasa-ads-00971cad`。
- 查询直接使用 ADS 查询语法，例如 `first_author:"Perlmutter" supernova`、`author:"Einstein" year:1905`、`citations(1999ApJ...517..565P)`。
- 每条结果返回 `scix-nasa-ads-00971cad@paper=<bibcode>` 引用及单行标题、作者、年份、被引信息和 bibcode。
- 搜索数量受 `recallLimit` 控制，内部上限为 50；空查询、上游错误和鉴权错误均返回 `{ok:false,...}`。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 一起放入 ASG 扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置；`search.sources` 中只有一个上游工具 `search`，实例键名为 `scix_nasa_ads_00971cad_search`。
3. 确保运行环境已安装 `uv`/`uvx`，并可访问 PyPI 与 NASA ADS。
4. 设置环境变量 `SCIX_API_TOKEN`。网关配置中只写 `env:SCIX_API_TOKEN` 占位，不保存实际令牌。
5. 重启网关后，可用已知 ref 冷启动 `resolve`，不依赖之前的搜索、工具列表、会话或对话。

## 凭据要求

- 必需凭据：SciX / NASA ADS API token，从 `https://ui.adsabs.harvard.edu/user/settings/token` 获取。
- 未配置令牌、令牌无效或权限不足时，上游调用会失败；适配器会将可识别的鉴权错误映射为 `OBJECT_AUTH_REQUIRED`，搜索返回 `{ok:false,error:{kind:'api',...}}`。
- 不需要也不应写入任何实际凭据；本文件、manifest 和网关片段均不含令牌。

## 实现说明与未实测情况

- 适配器只通过 `ctx.mcp.call('search', ...)` 访问上游，不直接访问 HTTP，不调用写操作。
- `paper`、`metric` 通过 `bibcode:"<bibcode>"` 查询定位；`citation` 先验证被引文献存在，再执行 `citations(<bibcode>)` 查询。
- 未在真实 `SCIX_API_TOKEN` 下实测，未验证真实网络连通性、令牌有效性和实际返回数据。
- 任务节选没有包含上游 MCP 的完整工具清单与输入、输出 Schema；因此上游工具名 `search`、参数 `rows`/`offset`，以及返回包装字段 `papers`/`results`/`items`、`total`/`numFound` 是依据节选中的 CLI/Python 用法与类型定义实现的兼容处理，部署前应核对上游 `docs/mcp-server.md` 或实际工具 Schema。
- `metric` 不是独立的上游指标接口，而是从文献记录的 `citation_count` 派生；上游未返回该字段时值为 `null`。
