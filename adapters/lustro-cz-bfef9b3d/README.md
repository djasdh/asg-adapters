# Lustro.cz 适配器

适配器标识：`lustro-cz-bfef9b3d`。上游是 `https://lustro.cz/mcp` 的远程 MCP 服务。

本适配器只提供三类业务能力：按查询词检索企业候选；按 IČO 读取公司档案；按 IČO 和序号读取一条公共合同。它不把上游工具逐个暴露成业务能力，也不在服务端预取关联对象或后续分页。

## 对外输入与输出

### 1. 搜索

入口是 `engine`，身份固定为：

- `group`: `gateway.search`
- `name`: `lustro-cz`
- `id`: `gateway.search:lustro-cz`

输入是自由查询词 `query`。查询词按上游 `hledat` 的 `dotaz` 语义提交，可用于企业名称、IČO 或地址片段。`options.recallLimit` 控制最多返回多少条候选，默认 10，上限 30；候选按 IČO 去重。

输出为单行候选列表，每项包含：

- `ref`: `lustro-cz-bfef9b3d@company=<8位IČO>`
- `text`: 企业名称、IČO 和可取得的地址信息，单行文本

上游失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把错误伪装成候选。

### 2. 公司对象

地址格式：`lustro-cz-bfef9b3d@company=<8位IČO>`。

调用上游 `profil_firmy`，参数为 `{ ico }`。成功时返回 `type: "company"` 和上游档案数据。空响应、明确未找到或返回的 IČO 与请求不一致时抛出 `OBJECT_NOT_FOUND`。

### 3. 合同对象

地址格式：`lustro-cz-bfef9b3d@contract=<8位IČO>:<从0开始的序号>`。

调用上游 `smlouvy_firmy`，参数为 `{ ico }`。该工具返回指定 IČO 的公共合同列表，按最新优先排列；适配器取列表中的指定序号作为一条合同，返回 `type: "contract"`、该条合同数据，以及指回所属公司对象的 `links.company`。

合同地址中的序号是列表位置，不是上游合同主键。上游新增合同后，同一序号可能指向另一条记录，因此该地址适合一次性读取，不应作为长期稳定标识保存。

## 上游工具与必要转换

| 业务能力 | 上游工具 | 参数 | 转换 |
| --- | --- | --- | --- |
| 搜索候选 | `hledat` | `{ dotaz: query }` | 从结果行提取 8 位 IČO，生成公司 ref 和单行描述，按 IČO 去重并限制数量 |
| 读取公司 | `profil_firmy` | `{ ico }` | 校验非空和返回的 IČO，包装为 `company` 对象 |
| 读取合同 | `smlouvy_firmy` | `{ ico }` | 在最新优先的合同列表中按序号取一条，并生成 `company` 关联链接 |

上游响应优先读取 `structuredContent`；没有时读取文本内容并解析为 JSON。上游工具报错、空响应或非 JSON 响应都会转为适配器错误；包含认证、登录、订阅或 Premium 提示的错误标记为 `OBJECT_AUTH_REQUIRED`。

## 未实现的部分

材料只给出了 `najit_firmy` 的结构化筛选描述，没有给出自由文本搜索的直接参数映射，因此没有把它暴露为独立业务搜索能力。材料也没有给出可按地点标识冷读的地点工具或地点 Schema，因此未声明 `place` 对象，避免伪造地点 ID 或空壳数据。

合同没有文档化的独立详情工具，也没有可确认的合同主键字段，因此合同只能通过其所属 IČO 的合同列表位置定位。公司对象目前不返回合同列表链接，以免生成无法解析的集合引用。

## 部署与凭据

`gateway.yaml` 将 `hledat`、`profil_firmy`、`smlouvy_firmy` 分别绑定为三个私有 MCP 源，并全部加入扩展 `lustro-cz-bfef9b3d` 的 `mcp_sources`。

上游地址为 `https://lustro.cz/mcp`。根据上游说明，使用 Lustro 需要 Premium 账户，并通过 Lustro 的登录或连接流程授权。材料没有说明可用的静态 HTTP 认证方案，因此配置只预留了：

```text
LUSTRO_AUTHORIZATION
```

部署时需把该环境变量设置为网关可使用、且上游实际接受的完整 `Authorization` 请求头值。仓库和配置中没有实际凭据。如果上游只接受交互式 OAuth 而不接受静态请求头，需要由网关提供对应的 OAuth 能力，不能仅靠本文件中的占位头完成认证。

## 未实测说明

本次交付没有实际调用 `https://lustro.cz/mcp`，也没有可用的 Lustro Premium 凭据。因此以下内容未实测：

- 三个工具的精确参数名和响应字段是否与文档描述完全一致；
- 文本内容是否始终为可解析 JSON，还是可能返回纯文本格式；
- `profil_firmy` 对不存在 IČO 的返回形式；
- `smlouvy_firmy` 的结果字段、排序稳定性以及是否始终返回列表；
- 静态 `Authorization` 请求头是否能被上游接受。

清单中的示例地址使用公开 IČO 和位置序号说明地址格式，不构成对当前线上数据和账号权限的保证。
