# Dusk Reborn 图鉴形态与市场价格适配器

适配器 ID：`dusk-reborn-rpg-b3bbd30d`

## 上游与地址

- 上游项目：`rdsdehal/dusk-reborn-mcp`，版本 `1.0.1`
- 上游 MCP 地址：`https://pkmnreborn.com/mcp`
- 传输方式：Streamable HTTP
- 游戏站点：`https://pkmnreborn.com`
- 凭据要求：无，公开只读服务，不需要登录、API Key 或 Cookie
- 上游性质：Dusk Reborn 爱好者项目的只读数据服务，与任天堂、The Pokémon Company 等官方主体无关

本适配器只通过 `ctx.mcp.call` 调用上游的两个只读工具：

| 网关源 | 上游工具 | 用途 |
|---|---|---|
| `dusk_reborn_get_pokedex_variants` | `get_pokedex_variants` | 查询某物种的全部已注册形态 |
| `dusk_reborn_get_pokemon_price` | `get_pokemon_price` | 查询单个市场形态的完整价格记录 |

## 业务对象

### `form`：已注册图鉴形态

地址格式：

```text
dusk-reborn-rpg-b3bbd30d@form=<species>/<name>
```

示例：

```text
dusk-reborn-rpg-b3bbd30d@form=Mew/Mew
dusk-reborn-rpg-b3bbd30d@form=Mew/ShinyMew
```

`<species>` 和 `<name>` 需进行 URL 编码。解析时先调用 `get_pokedex_variants` 获取该物种的 `variants` 数组，再按精确 `name` 匹配，返回形态字段并补充物种名与图鉴编号。未匹配时返回 `OBJECT_NOT_FOUND`。

### `price`：市场形态价格记录

地址格式：

```text
dusk-reborn-rpg-b3bbd30d@price=<name>
```

示例：

```text
dusk-reborn-rpg-b3bbd30d@price=Shadow%20Shellder
```

`<name>` 需进行 URL 编码。解析时调用 `get_pokemon_price`，并将上游返回的价格记录作为对象数据。上游返回缺少 `display_name` 时抛错。

## 未实现的对象与能力

- `game` 未声明：现有材料只能证明存在图鉴和市场查询工具，没有可独立读取的游戏实体接口或对应响应 Schema，因此不构造游戏对象。
- 搜索能力未声明：`search_pokemon` 的返回字段结构未在材料中给出，无法可靠提取引用，因此不提供搜索入口，也不猜测结果字段。
- `check_pokedex_forms`、`get_price_history`、`get_market_trends`、`get_market_summary` 未被本适配器使用。
- 上游没有写操作，本适配器也仅实现读取。

## 部署

1. 保证 ASG 网关版本支持 0.6.2 契约。
2. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 按平台要求部署，适配器入口为 `index.mjs`。
3. `gateway.yaml` 已为两个上游工具分别绑定 `mcp` 源，并挂载到扩展 `dusk-reborn-rpg-b3bbd30d`。
4. 不需要配置任何密钥或环境变量。

## 验证状态

- 文件中的示例形态来自上游 README 记录的实时输出，但本次编写未在运行环境中实际请求 `https://pkmnreborn.com/mcp`。
- 未实测网络可达性、网关真实调用链、限流行为及上游错误文案。
- 若上游调整工具名、响应字段或参数，需要按实际响应更新解析逻辑。
