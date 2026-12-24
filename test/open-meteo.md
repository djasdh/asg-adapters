# 真实上游打包与扰动记录

这次验证使用 001 批旧适配器和真实上游，未计入新批次生成。环境：Linux x64，Node 26.15.0，ASG `8c15c4484595ec64ae307c78de27516376c78167`，上游 `cmer81/open-meteo-mcp@2df6d9673c82a8de0462d48591dff62bf8387e52`。原适配器可从 `git show 5121b70:adapters/open-meteo-cmer81/index.mjs` 等路径复核。

1. `prepare` 获取固定提交，复用原适配器的三个私有来源，transport 换为 `{type: stdio, runtime: upstream}`，业务图使用 manifest 中每个对象的首条示例。
2. 首次把 `src/index.ts` 编译到 `runtime/app.mjs`，打包成功，但解压后初始化失败。上游 [src/index.ts 第 82 行](https://github.com/cmer81/open-meteo-mcp/blob/2df6d9673c82a8de0462d48591dff62bf8387e52/src/index.ts#L82) 在运行时通过 `../package.json` 读取版本。改为以下依赖图：

```json
{"nodes":[
  {"id":"deps","kind":"build","dependsOn":[],"steps":[{"op":"custom","cwd":"upstream","command":["npm","ci","--omit=dev","--no-audit","--no-fund","--prefer-offline"]}]},
  {"id":"app","kind":"local","dependsOn":["deps"],"steps":[{"op":"node","entry":"upstream/src/index.ts","outfile":"runtime/dist/app.mjs"},{"op":"assets","from":"upstream/package.json"},{"op":"assemble","kind":"node","entry":"dist/app.mjs"}]}
]}
```

3. 重建后运行归档 778,074 字节。经 ASG 新安装根 `install()`、`discover()` 和 stdio `tools/list` 核对三个来源。正式读取 `forecast=52.52,13.41`、`weather_archive=52.52,13.41,2024-01-01,2024-01-07`、`geocoding=Berlin` 均返回声明的对象类型。
4. 使用以下 `observe` 请求。对柏林、东京分别观测到第一条结果 ID `2950159`、`1850147`，两条回放均通过，额外改变返回 ID 后输出随之变化。天气预报和历史天气仅检查执行与类型，未验证天气数值正确性。

```json
{
  "op":"observe", "transport":{"type":"stdio","command":"node","args":["runtime/dist/app.mjs"]},
  "tool":"geocoding", "source":"open_meteo_cmer81_geocoding",
  "node":{"id":"geocoding","kind":"object","type":"geocoding"},
  "cases":[
    {"ref":"open-meteo-cmer81@geocoding=Berlin","args":{"name":"Berlin"}},
    {"ref":"open-meteo-cmer81@geocoding=Tokyo","args":{"name":"Tokyo"}}
  ],
  "markers":[{"from":"content.0.text.$json.results.0.id","to":"data.results.0.id"}]
}
```
