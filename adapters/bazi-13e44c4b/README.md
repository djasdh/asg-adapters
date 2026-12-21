# bazi-13e44c4b

ASG 单源适配器，适配 **BaZi MCP Server（com.bazi-lab.www/bazi-mcp）**。上游仓库为 `Zsmboom/bazi-lab-mcp`，远端 MCP 地址为 `https://www.bazi-lab.com/mcp`，采用 streamable HTTP。

## 对象

适配器把六个只读上游工具映射为可独立寻址的对象：

- `chart`：`calculate_chart`，单人八字命盘。
- `luck`：`luck_pillars`，大运与重点年份。
- `trajectory`：`life_trajectory`，约九十六年逐年轨迹。
- `compatibility`：`match_compatibility`，两人合盘评分。
- `almanac`：`get_almanac`，指定日期范围的黄历。
- `knowledge`：`search_knowledge`，双语知识库条目，也可通过搜索能力检索。

出生资料写入地址时使用固定七段格式：`出生时间,solar 或 lunar,male 或 female,经度,国家代码,时区,出生地`，可选末尾 `u` 表示出生时辰未知。时区和出生地按 URL 编码处理。合盘地址用分号连接两个出生令牌。黄历地址为 `开始日期,天数,可选活动词`。知识库地址为 `查询词,语言`，并可附加经过 URL 编码的页面地址以定位具体条目。

## 部署

1. 将 `index.mjs` 与 `asg-extension.json` 放在同一适配器目录。
2. 将 `gateway.yaml` 合并到网关配置中，保证 source 键名唯一。
3. 扩展键 `bazi-13e44c4b` 引用六个 `mcp_sources`；网关按工具名将调用转发到远端 MCP。
4. 运行环境需允许出站 HTTPS 访问 `www.bazi-lab.com`。本适配器不需要安装 npm 包，也不使用 stdio 桥接。

## 凭据与限制

上游不需要 API key、注册或账号，`gateway.yaml` 未配置认证头；适配器不读取任何密钥环境变量。上游文档说明按 IP 限流约每分钟 30 次、每天 600 次，且出生资料仅用于计算、不持久化；本适配器自身不存储数据。

## 未实测说明

本次交付未对 `https://www.bazi-lab.com/mcp` 进行真实网络调用。示例 ref 均依据材料中的参数约束构造，没有虚构上游返回 ID。除知识库“返回摘要和绝对页面 URL”外，材料没有给出各工具的完整响应 Schema，因此命盘、大运、轨迹、合盘和黄历的 `data` 直接透传上游结果；知识库通过通用的结果数组查找和 URL 提取来生成可解析引用。上线前应使用示例 ref 实测连通性、限流行为和实际字段结构；如果知识库响应字段与常见 `title`、`excerpt`、`url` 命名不同，需要相应调整 `index.mjs` 中的提取逻辑。
