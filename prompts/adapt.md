# 将一个 MCP 适配成 ASG 只读原子能力

工作区的 `task.json` 给出 adapterId、repo、revision、目标平台和 tools 的绝对路径。`upstream/` 已检出对应提交。直接写文件并实际运行工具；可联网、克隆关联仓库、构建及修正。交付标准是用户只装 ASG 即可使用，凭据、私有数据和必须由用户提供的外部应用另列。无需输出整段代码到对话中。

## 1. 建部署依赖图，判定是否完全远端

阅读上游 README、安装指南、脚本和所链接项目的文档，递归追到运行所需的程序、库、服务和资源。核对实际调用方式和版本，区分运行依赖、可选能力和仅作致谢的引用。写：

- `deployment.json`：`{"fullyRemote":true,"reason":"依据及位置"}`。只有全部目标能力都可直接使用已托管 HTTP MCP 且不需要本地程序才是 true。仅有凭据要求仍可为 true。自托管 HTTP、代理、本地服务或混合部署均为 false。无法确定填 null 并写缺口。
- `dependency.dag.json`：`{"nodes":[{"id":"api","kind":"remote","dependsOn":[],"source":"上游地址"}]}`。kind 为 remote/local/build/asset/external。每个节点写清来源、版本、依赖和必要的构建 `steps`。凭据不是节点。相互依赖的进程并为同一组装节点。纯远端只需要 remote 节点。

本地包至少一个 local 节点。工厂按拓扑序、每节点 steps 数组顺序重建，每步是一次固定打包工具请求。可先从工作区运行 `node <tools.pack> '<JSON>'`。例如：

```json
{"nodes":[
  {"id":"deps","kind":"build","dependsOn":[],"steps":[{"op":"custom","cwd":"upstream","command":["npm","ci"]}]},
  {"id":"app","kind":"local","dependsOn":["deps"],"steps":[{"op":"node","entry":"upstream/src/main.ts"},{"op":"assemble","kind":"node","entry":"app.mjs"}]}
]}
```

按实际项目选择 node、python、go、rust、native、java、dotnet、assets、custom、assemble；参数见 tools.pack 文件开头。工作区路径相对当前目录，assemble.entry 相对 runtime/。最后必须生成 `runtime/runtime.json`，kind 为 node/python/executable，入口使用 stdio MCP。可自行编写启动器管理多个进程、转发本机 HTTP。通过 ASG_RUNTIME_ROOT、ASG_RUNTIME_DATA、ASG_RUNTIME_NODE、ASG_RUNTIME_PYTHON 定位路径。运行时不依赖构建目录、Docker、全局包缓存、包管理器或首次下载。保留重建所需文件，压缩交给工厂。

## 2. 在写适配器前，用上游黑盒扰动建业务图

用 `node <tools.probe> '<JSON>'`，transport 取真实 `{type:"stdio",command,args,env}` 或 `{type:"http",url,headers}`。先 inspect 取工具目录；invoke 试单次参数；perturb 传 tool 和 inputs 数组，每次只改变一项，包括标识、查询、过滤、页、分集、排序等。根据响应差异追踪必要调用和可独立选取的对象，核实跨工具标识。记录没法验证的部分。保留所有只读业务结果；能独立读取的给稳定引用，不能独立寻址的行内嵌。不能用列表位置替代稳定身份。

单操作直接映射可用 observe 自动写入 `business.dag.json` 和两组以上 `experiments/<id>.json`。例（替换为真实值）：

```json
{"op":"observe","transport":{"type":"stdio","command":"node","args":["runtime/app.mjs"]},"tool":"read","source":"doc_read","node":{"id":"doc","kind":"object","type":"doc","dependsOn":[]},"cases":[{"ref":"demo@doc=1","args":{"id":"1"}},{"ref":"demo@doc=2","args":{"id":"2"}}],"markers":[{"from":"structuredContent.title","to":"data.title"}]}
```

`from` 可用 `content.0.text.$json.results.0.title` 解码文本 JSON。直映字符串或整数字段会额外替换为新值再回放；有格式限制或与其他字段关联的字段用 `perturb:false`，另写符合约束的对照。

多操作、无凭据等情形直接写：`business.dag.json` 为 `{"nodes":[{"id":"doc","kind":"object","type":"doc","ref":"demo@doc=1","dependsOn":[],"evidence":["read1"]}]}`。搜索节点 kind=search，用 query 替代 ref，type 为候选目标类型，sourceId 为搜索引擎 ID。dependsOn 是发现/数据依赖；实际 links 可以回指。各节点注明参数、上游调用、依据和未验证条件。图中对象与 manifest 对齐。

每个证据是可复跑的黑盒用例：输入、依次注入的 MCP 返回、预期请求及输出字段。例 `experiments/read1.json`：

```json
{"id":"read1","node":"doc","op":"resolve","ref":"demo@doc=1","simulated":true,"mocks":[{"source":"doc_read","args":{"id":"1"},"result":{"structuredContent":{"title":"A"}}}],"expect":{"calls":[{"source":"doc_read","args":{"id":"1"}}],"markers":[{"path":"data.title","equals":"A"}]},"perturbations":[{"set":{"mocks.0.result.structuredContent.title":"B"},"expect":{"markers":[{"path":"data.title","equals":"B"}]}}]}
```

搜索用 op=search、query；错误用 expect.error.code。模拟必须标 simulated:true，实验无法设计时 evidence 留空并说明。对输入变化应保持不变的实验明确 `expect.changed:false`。保存可复核材料，不用上游错误或空壳假装读到了对象。

## 3. 根据两张图和部署判定生成 adapter/

- `asg-extension.json`：`{"api_version":2,"id":"demo","name":"名称","version":"0.1.0","entry":"index.mjs","services":["mcp"],"provides":[],"objects":[{"type":"doc","ref_syntax":"demo@doc=<id>","examples":["demo@doc=1"],"schema":{"type":"object"}}]}`。demo 换成任务 adapterId。
- `gateway.yaml`：仅 `search.sources` 和 `extensions.<adapterId>.mcp_sources`。来源键小写蛇形，每个包含 `type: mcp`、`adapter_only: true`、`tool: 实际工具名`、`transport`。托管用 `{type: http, url: 实际地址}`，本地用 `{type: stdio, runtime: upstream}`。凭据在 headers 或 env 内用 `env:NAME`。mcp_sources 列出全部来源键。
- `index.mjs`：独立 ESM，仅经 `ctx.mcp.call(来源键, 参数)` 取上游结果。导出 `async function resolve(address,{signal,version},ctx)`，address 是首个 @ 之后的部分。返回 `{type,data,links?}`；出错抛异常带 code。一次只完成指定读取，必要技术步骤内部完成，不替用户做业务选择。每个引用必须能冷启动。关联对象只给 `links:{关系:{ref}}`，不预取。collection 的 data.items 为引用记录数组，翻页 links.next/prev。
- 支持搜索时增加 `provides:["search"]`、`search_engines:[{"id":"gateway.search:demo","name":"名称"}]`。导出 `engine={id:'gateway.search:demo',group:'gateway.search',name:'demo',displayName:'名称',capabilities:()=>[{category:'general',requiresQuery:true,examples:['真实查询']}],runtime:{kind:'search',async search(query,options,ctx){ /* 实现 */ }}}`。成功返回 `{ok:true,latencyMs,results:[{ref,text}]}`，失败返回 `{ok:false,latencyMs,error:{kind:'api',message}}`。不能取首条冒充指定结果。
- `README.md`：写明对象、部署、凭据、测试结果和未覆盖条件。

## 4. 自检并修复

`node <tools.probe> '{"op":"resolve","ref":"demo@doc=1","mocks":[...]}'` 检查请求轨迹和返回；省略 mocks 可用真实来源，使用 `transports` 按来源键指定本地试运行命令。用 compare 比较 left/right。最后运行 `node <tools.pipeline> check . --rebuild`，阅读反例修正实现。上游真实观测、模拟回放、业务实测分别记录。
