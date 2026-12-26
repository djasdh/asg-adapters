# ASG 能力交付契约

本文件记录工厂生成适配器时的生产约束、验收边界和兼容要求。权威输入是[生成提示词](../prompts/adapt.md)与 `factory/pipeline.mjs` 的实际行为；本文不替代提示词，也不把工具检查描述为线上业务证明。

## 1. 命名与发现元数据

- 适配器展示 `name` 使用正式业务名，不照抄 MCP 仓库名或工具名，不把仓库标识、协议名当作业务名称。
- 每个对象类型和搜索能力都要有独立的业务说明 `description`：说明用途、必填参数的含义和获取方式、返回内容以及可继续读取的后续能力。不能用“通用网页搜索”“根据 ID 查询对象详情”或仅重复标识/类别名代替。
- 每个对象与搜索能力都要声明 `aliases`（中英文业务别称、用户口语和同义词）和 `examples`（可直接理解或试用的例子）。别名是发现用的增量元数据，不是业务身份，核心读取不能依赖别名。
- 对象类型、关系、自定义数据键、来源键使用小写蛇形 `snake_case`，原始上游字段原样保留，不自行改名。

## 2. 对象语法与引用

- 对象引用格式固定为 `adapterId@type=稳定身份`。需要多个参数时优先写成 `adapterId@type=稳定身份?key=value&key2=value2`，动态值必须做 URL 编码。
- 身份必须来自业务上稳定的标识（编号、代码、规范 URL、语言/版本/轨道等），不得用结果序号、数组下标或临时会话位置充当身份。版本、语言、轨道等区分维度要在引用中保留。
- 所有声明、业务图节点和 `adapterId` 引用都要与 `task.json`、`asg-extension.json`、`business.dag.json` 及实现一致；每个引用必须能够独立冷读。
- 只有缺少独立阅读能力的行内对象才可内嵌。集合 `data.items` 每项给出可读 `ref`，分页给 `links.next`/`links.prev`；可独立读取的关联对象给 `links`，不要为了“补全”而预取、代选首条或替用户做下一步业务选择。
- 新 GitHub URL 的 `adapterId` 保留所有者并去掉 `mcp`/`server` 等通用协议词，例如 `https://github.com/cmer81/open-meteo-mcp` 生成 `cmer81-open-meteo`；已公布名单的 ID 视为稳定引用前缀，不重新生成。

## 3. 参数来源与凭据

- 描述和 README 必须写清参数从哪里获得：通常由搜索/列表候选返回的 `ref`、对象字段、分页链接或明确的上游标识提供。业务节点的 `inputSources` 以参数名为键，记录 `kind`（`user`、`internal` 或 `node`）与中文 `description`；`node` 来源必须注明上游节点 `node` 与 `path`，同时列入 `dependsOn`。旧图缺少结构化来源时不能推断已验证。
- 凭据通过 `gateway.yaml` 的 `env:NAME` 或 `headers` 的 `env:NAME` 声明，由部署方提供。生成阶段不读取个人账号、浏览器配置或本机其他目录的密钥；缺凭据记录为缺项，不伪造调用。
- 上游失败、权限不足、空结果和格式变化要作为错误或明确的缺项处理，不能当作成功业务、模拟响应或已覆盖能力。工具的检查结果只覆盖实际观测到的输入输出。

## 4. 引用完整不等于可读成功率

- **对象引用完整**是结构契约：声明的类型和引用语法合法、图中节点齐全、每个 `ref` 可独立解析、链接和集合成员可继续读取、示例与实现一致。`--strict`、DAG 校验和安装发现检查主要验证这部分。
- **可读成功率**是运行统计：在真实平台、真实凭据、真实网络和指定样本下成功读取的比例。它必须单独实测和统计，不能用引用完整、回放通过、安装加载或示例 `--smoke` 代替；引用完整也不等于发现命中率或端到端任务正确率。
- 报告要分开记录：生成完成、样本回放结论、正式安装/加载、能力目录发现、可选正式 `--smoke` 调用及独立抽测。`unknown`、缺少凭据、模拟实验和未执行项都不是通过。
- 离线基准和抽测的口径见[发现基准说明](../bench/README.md)与[第二批统计与实测](../batches/002/README.md)。前者只测候选发现，后者区分留存报告与真实抽测，不能合并成一个“成功率”。

## 5. 回放证据、严格检查与预算

### 生产期反馈和正式验收

`factory/contract.mjs` 的 `rules` 为统一预检入口。规则声明依赖的输入，生产 `lint` 与 `check --strict` 分别从工作区独立执行相同规则。新增规则需要配套反例，CI 对照正常输入和各反例的状态、错误码、文件、字段路径与阻塞项。只有真实安装后产生的事实（实际能力投影、安装包启动、集合冷读和可选 smoke）在安装后核验。

| 工具 | 输入和结果 |
|---|---|
| `lint` | 每写完一组文件即可执行；缺文件仅阻塞依赖它的检查。配置错误不妨碍检查其他来源，入口可在清单完成前单独检查。检查已保存实验时使用回放数据。 |
| `build` | 只需 `task.json`、`deployment.json` 和 `dependency.dag.json`；若已有 `adapter/gateway.yaml` 则一起核对。构建后验证实际入口文件和可执行权限，启动本地 stdio、分页枚举工具、比对绑定名称。 |
| `runtime` | 以同样的方式检查既有运行包，不清空目录或重新执行构建命令。纯远端跳过本地启动。 |

诊断为 `issues:[{code,file,path,message}]` 和 `blocked:[{check,missing}]`。输入缺失时不能得到全量通过结论。`unknown` 列出证据或凭据不足的节点、来源，不能当成真实业务成功。CLI 返回完整 JSON 并写入 `<op>.report.json`。正式验收不会采信该文件；可修复的验收反例经独立子进程回传，按文件和错误码汇总并保留完整结构，写入 `failure.json`。

- `observe` 仅用于真实 MCP 调用，至少提供两组不同业务输入和字段 `markers`；会话信息、原始响应与字段映射写入 `observations/<节点ID>.trace.json`，摘要保存在业务图和实验文件。摘要只核对本地记录一致性，无法证明上游身份。模拟实验必须标记 `simulated`，不能冒充观测。
- 回放会核对摘要、观测结构和扰动断言；缺少文件、无法核对摘要、仅模拟或没有证据时保留 `unknown`。`unknown` 不等于 `failed`，可以在报告中保留并继续交付流程，但绝不计为通过；出现反例才进入修复反馈。
- `node factory/kit.mjs` 接收单条 JSON 或 `@requests.json` 数组，按顺序执行 `build`、`inspect`、`invoke`、`perturb`、`observe`、`resolve`、`search`、`compare`。默认只回显截断摘要；`save` 将完整结果写入 `observations/previews/<名称>.json`。批量执行不改变证据边界。
- `run` 的 `--retries` 是验收失败后的追加修复预算，不是无限制重试；基础设施错误不重试。`--timeout` 以秒计并覆盖生成和验收，超时会终止任务进程树；`flock` 保证同一工作目录不并发运行批次，中断时保存已统计部分。

### 回放、单字段扰动与来源诊断

`lint` 和严格验收用相同的 `replay` 规则读取保存的实验，不需要再请求上游。`observe` 的 `markers` 声明直接相等的映射：`from` 从上游 `CallToolResult` 起算，遇到 `$json` 解析一层字符串 JSON；`to` 从适配器的返回对象起算。两份内容相同的 MCP 响应不是同一个读取路径。例：适配器读取 `JSON.parse(result.structuredContent.result).title` 时，`from` 应为 `structuredContent.result.$json.title`，即使 `content.0.text` 也有完全相同的内容。

1. `phase: baseline`：使用原始样本核对调用参数、对象或搜索结构和断言。报告 `expected`、`actual` 与具体 `output`；整对象断言下钻到不同字段。`{"missing":true}` 表示字段缺失。此实验的基线失败时跳过后续扰动，继续检查其他实验。
2. `phase: perturbation`、`baseline: passed`：每次在原始响应的独立副本上只改一个叶子。严格检查遍历对象和数组的所有叶子，包括 `$json` 根、空字符串、布尔值、数字和 null；`perturb:false` 保留基线并显式跳过该映射的自动扰动。空对象和空数组没有叶子。自定义 `perturbations` 的 `set` 仍须只改一个变量。
3. 若直映输出没有随声明来源变化，机器逐个扰动原始响应中取值相同的字段，包括文本中的 JSON。只有唯一候选在保持调用和返回结构合法的同时让目标字段变成注入值，才报 `PERTURBATION_SOURCE_MISMATCH`；其他情况保留 `MARKER_MISMATCH` 和匹配列表。候选对照不算正式扰动通过，不修改观测，不用同时修改两个通道来掩盖错配。

例如以下反例表示原始数据正确，但修改文本通道没有影响目标，只有修改结构化通道时输出才跟随：

```json
{
  "code": "PERTURBATION_SOURCE_MISMATCH",
  "phase": "perturbation",
  "baseline": "passed",
  "declaredSource": "content.0.text.$json.title",
  "detectedSource": "structuredContent.result.$json.title",
  "output": "data.title",
  "original": "围城",
  "injected": "围城-asg-37",
  "expected": "围城-asg-37",
  "actual": "围城"
}
```

先看报告开头的 `sourceHints`，再按 `issues` 逐条核实。整对象错配时会给出 `markerFrom` 与对应的候选前缀 `candidateFrom`。修正读取实现，或修正 `observe` 映射并重新采集。候选仅说明本次对照的行为，不能代替真实观测。`lint.report.json` 和 `report.json.preflight` 中的 `replay` 汇总通过的基线数、正式扰动次数、额外来源对照次数和跳过的映射数。`kit.jsonl` 的 `checks` 保存对应计数与错误码频次，不包含响应正文。

### 两种实验复核

- `observe` 在 `session.keys` 保存显式配置键名。严格验收对比传输类型和交付声明；仅实验提供的环境变量或请求头会使对应节点记为 `unknown`。不比较值，旧记录无键名时无法核对。回放不证明默认部署可用。
- `kit` 的 `{"op":"contrast","node":"doc"}` 只读取已有 `.trace.json`。列出单变量样本对、仅与其他参数一起变动的参数、固定参数、服务身份与实际断言字段。不同输入得到相同响应需检查默认回退、错误正文和样本选择；差异本身不等于业务正确。
- 对同构集合，在集合对象节点加入 `"roundtrip":{"path":"items","identity":["id","version"]}`。`path` 相对集合的 `data`；`identity` 为成员与详情 `data` 共有的非空稳定标识路径（字符串或数字），需包含区分版本等维度。严格验收以节点 `ref` 读取集合，按 `limit`（默认 2）分别新进程冷读成员。对象类型、身份不符或引用未声明会产生反例；空样本、无法调用和来源身份字段缺失记 `unknown`。结果单列在 `report.json` 的 `roundtrips`，不计入回放。没有声明不代表已检查。可用 `{"op":"roundtrip","ref":"demo@list=all","identity":["id","version"]}` 单独复查。

## 6. 旧版兼容与网关版本

- 兼容旧交付包：`check` 默认不启用 `--strict`，旧包仍按图排序、安装和回放验收，不强制补齐全部发现元数据；新生产包在 `run` 中自动经过严格检查，需要补齐对象和搜索能力的描述、别名、示例与合法引用。
- 交付内容保持 `api_version: 2`、`entry: index.mjs`、标准 `gateway.yaml` 来源绑定和独立可解析的核心能力；发现元数据是增量投影。旧版网关可能不投影对象 `aliases`，核心功能不得依赖这些字段存在。
- 对象别名与混合发现需在新版网关中生效。基础词法检索不依赖向量服务；如需测试语义增强，按网关 `scripts/local-embedding/README.md` 启动本地服务，`bench/discovery.mjs --local-e5` 失败时终止，不能把降级结果记为语义增强成绩。
- 不得为了让检查变绿而修改观测、删除只读能力、伪造别名/说明或把 `unknown` 改成通过。
