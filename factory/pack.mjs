/**
 * 可重复的运行时打包工具组。所有 request 中的路径都相对 cwd；产物默认写入 cwd/runtime。
 *
 * pack(request, cwd = process.cwd()) -> Promise<JSON 可序列化对象>
 * request.op:
 *   node      { entry, outfile?, minify?, external?, define? }  esbuild 打包为 ESM
 *   python    { entry, requirements?, packages?, python?, launcher?, targetDir? }
 *   go        { entry?, outfile?, goos?, goarch?, ldflags? }
 *   rust      { manifest?, binary?, outfile?, targetDir? }
 *   native    { entry, sources?, outfile?, compiler?, cflags?, ldflags? }
 *   java      { input, jar, name, mainClass? }                 jpackage 生成自带运行时的应用目录
 *   dotnet    { project, rid, name }                           .NET 自包含发布
 *   assets    { from, to? }                                    复制文件/目录（保留权限）
 *   custom    { command, cwd?, env? }                          命令为字符串时走 shell，数组时直接执行
 *   assemble  { kind, entry, args? }                           写 runtime/runtime.json
 *   bundle    { target, outfile? }                             生成 dist/runtime-<target>.tar.gz
 *
 * runtime.json 固定为：{ schema_version: 1, kind: 'node'|'python'|'executable', entry, args }，
 * 其中 entry 相对 runtime 目录。也支持：node factory/pack.mjs '<JSON>'。
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { build } from 'esbuild';

const exec = promisify(execFile);
const KINDS = new Set(["node", "python", "executable"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inside(base, target) {
  return target === base || target.startsWith(base + sep);
}

function resolveInCwd(root, value, field = "path") {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} 必须是非空相对路径`);
  }
  if (isAbsolute(value)) {
    throw new Error(`${field} 必须是相对 cwd 的路径: ${value}`);
  }
  const target = resolve(root, value);
  if (!inside(root, target)) {
    throw new Error(`${field} 不能逃逸 cwd: ${value}`);
  }
  return target;
}

function runtimeRelative(value, field = "entry") {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} 必须是非空相对 runtime 的路径`);
  }
  const normalized = value.replaceAll("\\", "/");
  if (posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`${field} 必须是相对 runtime 的路径: ${value}`);
  }
  const clean = posix.normalize(normalized);
  if (clean === "." || clean === ".." || clean.startsWith("../")) {
    throw new Error(`${field} 不能逃逸 runtime: ${value}`);
  }
  return clean;
}

function relativePosix(fromDir, toPath) {
  return relative(fromDir, toPath).split(sep).join("/") || ".";
}

function stringArray(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${field} 必须是字符串数组`);
  }
  return value;
}

function stringEnv(value) {
  if (value === undefined) return undefined;
  if (!isPlainObject(value) || Object.values(value).some((item) => typeof item !== "string")) {
    throw new Error("env 必须是字符串键值对象");
  }
  return value;
}

function resolveExecutable(root, value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} 必须是非空命令`);
  }
  if (value.includes("/") && !isAbsolute(value)) {
    return resolveInCwd(root, value, field);
  }
  return value;
}

async function requireFile(file, label) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    throw new Error(`${label} 不存在或不是文件: ${file}`);
  }
  return info;
}

async function ensureParent(file) {
  await mkdir(dirname(file), { recursive: true });
}

async function run(command, args = [], { cwd, env, shell = false } = {}) {
  try {
    const child = exec(command, args, { cwd, env: { ...process.env, ...env }, shell, maxBuffer: 64 * 1024 * 1024 });
    child.child.stdin.end();
    return await child;
  } catch (error) {
    const detail = (error.stderr || error.stdout || error.message).trim().slice(-1800);
    throw Error(`${command} 失败 (exit ${error.code ?? error.signal}): ${detail}`);
  }
}

async function opNode(root, request) {
  const entry = resolveInCwd(root, request.entry, "entry");
  await requireFile(entry, "entry");
  const outfile = request.outfile === undefined
    ? join(root, "runtime", "app.mjs")
    : resolveInCwd(root, request.outfile, "outfile");
  await ensureParent(outfile);
  const options = {
    entryPoints: [entry],
    outfile,
    absWorkingDir: root,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22.13",
    banner: { js: `import { createRequire as __asgRequire } from 'node:module'; const require = __asgRequire(import.meta.url);` },
    logLevel: "silent",
    minify: Boolean(request.minify),
  };
  if (request.external !== undefined) {
    options.external = stringArray(request.external, "external");
  }
  if (request.define !== undefined) {
    if (!isPlainObject(request.define) || !Object.values(request.define).every((item) => typeof item === "string")) {
      throw new Error("define 必须是字符串键值对象");
    }
    options.define = request.define;
  }
  try {
    await build(options);
  } catch (error) {
    throw new Error(`esbuild 构建失败: ${error.message}`);
  }
  const info = await stat(outfile);
  return { op: "node", file: outfile, bytes: info.size };
}

function launcherSource(siteRel, appRel, entryRel) {
  return [
    "import runpy",
    "import sys",
    "from pathlib import Path",
    "",
    "BASE = Path(__file__).resolve().parent",
    `for rel in (${JSON.stringify(siteRel)}, ${JSON.stringify(appRel)}):`,
    "    path = (BASE / rel).resolve()",
    "    if path.is_dir():",
    "        sys.path.insert(0, str(path))",
    `ENTRY = (BASE / ${JSON.stringify(entryRel)}).resolve()`,
    "sys.argv[0] = str(ENTRY)",
    'runpy.run_path(str(ENTRY), run_name="__main__")',
    "",
  ].join("\n");
}

async function opPython(root, request) {
  const entry = resolveInCwd(root, request.entry, "entry");
  await requireFile(entry, "entry");
  const packages = stringArray(request.packages, "packages").map((item) => item.trim());
  for (const spec of packages) {
    if (!spec || spec.startsWith("-") || /[\0\r\n]/.test(spec)) {
      throw new Error(`packages 包含非法包规格: ${JSON.stringify(spec)}`);
    }
  }
  const requirements = request.requirements === undefined
    ? null
    : resolveInCwd(root, request.requirements, "requirements");
  if (requirements) await requireFile(requirements, "requirements");

  const launcher = request.launcher === undefined
    ? join(root, "runtime", "launcher.py")
    : resolveInCwd(root, request.launcher, "launcher");
  const sitePackages = request.targetDir === undefined
    ? join(root, "runtime", "python", "site-packages")
    : resolveInCwd(root, request.targetDir, "targetDir");
  const appDir = join(root, "runtime", "app");
  const appFile = join(appDir, basename(entry));
  const python = resolveExecutable(root, request.python ?? process.env.ASG_PYTHON ?? "python3", "python");

  await mkdir(sitePackages, { recursive: true });
  await mkdir(appDir, { recursive: true });
  if (resolve(appFile) !== entry) {
    await copyFile(entry, appFile);
  }
  if (requirements || packages.length > 0) {
    const args = [
      "-m", "pip", "install", "--target", sitePackages, "--upgrade",
      "--disable-pip-version-check", "--no-input",
    ];
    if (requirements) args.push("-r", requirements);
    args.push(...packages);
    await run(python, args, { cwd: root });
  }

  const launcherDir = dirname(launcher);
  const source = launcherSource(
    relativePosix(launcherDir, sitePackages),
    relativePosix(launcherDir, appDir),
    relativePosix(launcherDir, appFile),
  );
  await ensureParent(launcher);
  await writeFile(launcher, source, "utf8");
  return { op: "python", launcher, entry: appFile, dependencies: sitePackages };
}

async function opGo(root, request) {
  const cwd = resolveInCwd(root, request.cwd ?? ".", "cwd");
  const rawEntry = request.entry ?? ".";
  const entry = resolveInCwd(cwd, rawEntry, "entry");
  const info = await stat(entry).catch(() => null);
  if (!info) throw new Error(`entry 不存在: ${rawEntry}`);
  const outfile = request.outfile === undefined
    ? join(root, "runtime", "app")
    : resolveInCwd(root, request.outfile, "outfile");
  let target = rawEntry;
  if (info.isDirectory()) {
    const normalized = rawEntry.replaceAll("\\", "/");
    target = normalized === "." || normalized.startsWith("./") ? normalized : `./${normalized}`;
  }
  const args = ["build", "-o", outfile];
  if (request.ldflags !== undefined) {
    if (typeof request.ldflags !== "string") throw new Error("ldflags 必须是字符串");
    args.push("-ldflags", request.ldflags);
  }
  args.push(target);
  const env = {};
  for (const key of ["goos", "goarch"]) {
    if (request[key] === undefined) continue;
    if (typeof request[key] !== "string" || !/^[a-z0-9]+$/.test(request[key])) {
      throw new Error(`${key} 必须是合法的小写目标值`);
    }
    env[key.toUpperCase()] = request[key];
  }
  await ensureParent(outfile);
  await run(resolveExecutable(root, request.go ?? "go", "go"), args, { cwd, env });
  await chmod(outfile, 0o755);
  return { op: "go", file: outfile };
}

async function rustBinaryName(root, manifest, requested) {
  const meta = await run("cargo", [
    "metadata", "--no-deps", "--format-version", "1", "--manifest-path", manifest,
  ], { cwd: root });
  let parsed;
  try {
    parsed = JSON.parse(meta.stdout);
  } catch (error) {
    throw new Error(`cargo metadata 输出无法解析: ${error.message}`);
  }
  const packages = Array.isArray(parsed.packages) ? parsed.packages : [];
  const pkg = packages.find((item) => resolve(item.manifest_path) === manifest) ?? packages[0];
  const bins = (pkg?.targets ?? [])
    .filter((item) => Array.isArray(item.kind) && item.kind.includes("bin"))
    .map((item) => item.name);
  if (requested !== undefined) {
    if (typeof requested !== "string" || !bins.includes(requested)) {
      throw new Error(`binary 不存在: ${String(requested)}`);
    }
    return requested;
  }
  if (bins.length !== 1) {
    throw new Error(bins.length === 0 ? "Cargo 包没有可执行 bin" : `Cargo 包有多个 bin，请指定 binary: ${bins.join(", ")}`);
  }
  return bins[0];
}

async function opRust(root, request) {
  const manifest = request.manifest === undefined
    ? join(root, "Cargo.toml")
    : resolveInCwd(root, request.manifest, "manifest");
  await requireFile(manifest, "manifest");
  const binary = await rustBinaryName(root, manifest, request.binary);
  const outfile = request.outfile === undefined
    ? join(root, "runtime", "app")
    : resolveInCwd(root, request.outfile, "outfile");
  const args = [
    "build", "--release", "--manifest-path", manifest, "--bin", binary, "--message-format=json",
  ];
  if (request.targetDir !== undefined) {
    args.push("--target-dir", resolveInCwd(root, request.targetDir, "targetDir"));
  }
  const result = await run(resolveExecutable(root, request.cargo ?? "cargo", "cargo"), args, { cwd: root });
  let executable = null;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.reason === "compiler-artifact" && message.executable && message.target?.name === binary) {
      executable = message.executable;
    }
  }
  if (!executable) throw new Error(`未找到 cargo 构建产物: ${binary}`);
  await requireFile(executable, "cargo executable");
  await ensureParent(outfile);
  if (resolve(executable) !== resolve(outfile)) {
    await copyFile(executable, outfile);
  }
  await chmod(outfile, 0o755);
  return { op: "rust", file: outfile, binary };
}

async function opNative(root, request) {
  const entry = resolveInCwd(root, request.entry, "entry");
  await requireFile(entry, "entry");
  const extraSources = stringArray(request.sources, "sources");
  const sources = [];
  for (const source of extraSources) {
    const file = resolveInCwd(root, source, "sources");
    await requireFile(file, "sources");
    sources.push(file);
  }
  const outfile = request.outfile === undefined
    ? join(root, "runtime", "app")
    : resolveInCwd(root, request.outfile, "outfile");
  const cflags = stringArray(request.cflags, "cflags");
  const ldflags = stringArray(request.ldflags, "ldflags");
  const compiler = resolveExecutable(root, request.compiler ?? "cc", "compiler");
  await ensureParent(outfile);
  await run(compiler, [...cflags, entry, ...sources, "-o", outfile, ...ldflags], { cwd: root });
  await chmod(outfile, 0o755);
  return { op: "native", file: outfile };
}

async function opAssets(root, request) {
  const from = resolveInCwd(root, request.from, "from");
  const info = await lstat(from).catch(() => null);
  if (!info) throw new Error(`from 不存在: ${request.from}`);
  const destination = request.to === undefined
    ? join(root, "runtime", basename(from))
    : resolveInCwd(root, request.to, "to");
  let target = destination;
  const existing = await stat(destination).catch(() => null);
  if (!info.isDirectory() && existing?.isDirectory()) {
    target = join(destination, basename(from));
  }
  await cp(from, target, {recursive: true, verbatimSymlinks: true});
  return { op: "assets", from, to: target };
}

async function opCustom(root, request) {
  const workdir = request.cwd === undefined
    ? root
    : resolveInCwd(root, request.cwd, "cwd");
  const info = await stat(workdir).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`cwd 不存在或不是目录: ${workdir}`);
  const env = stringEnv(request.env);
  let result;
  if (typeof request.command === "string") {
    if (!request.command.trim()) throw new Error("command 不能为空");
    result = await run(request.command, [], { cwd: workdir, env, shell: true });
  } else if (Array.isArray(request.command) && request.command.length > 0
    && request.command.every((item) => typeof item === "string") && request.command[0]) {
    const [command, ...args] = request.command;
    result = await run(resolveExecutable(root, command, "command[0]"), args, { cwd: workdir, env });
  } else {
    throw new Error("command 必须是非空字符串或字符串数组");
  }
  return { op: "custom", cwd: workdir, exitCode: 0, stdout: result.stdout, stderr: result.stderr };
}

async function opAssemble(root, request) {
  if (!KINDS.has(request.kind)) {
    throw new Error("kind 必须是 node、python 或 executable");
  }
  const entry = runtimeRelative(request.entry, "entry");
  const args = request.args === undefined ? [] : stringArray(request.args, "args");
  const runtimeDir = join(root, "runtime");
  const entryInfo = await stat(join(runtimeDir, entry)).catch(() => null);
  if (!entryInfo?.isFile()) throw new Error(`runtime 入口不存在: ${entry}`);
  await mkdir(runtimeDir, { recursive: true });
  const runtime = { schema_version: 1, kind: request.kind, entry, args: [...args] };
  const file = join(runtimeDir, "runtime.json");
  await writeFile(file, `${JSON.stringify(runtime, null, 2)}\n`, "utf8");
  return { op: "assemble", file, runtime };
}

function validateRuntime(value) {
  if (!isPlainObject(value)) throw new Error("runtime.json 必须是对象");
  if (value.schema_version !== 1) throw new Error("runtime.json.schema_version 必须为 1");
  if (!KINDS.has(value.kind)) throw new Error("runtime.json.kind 非法");
  if (!Array.isArray(value.args) || !value.args.every((item) => typeof item === "string")) {
    throw new Error("runtime.json.args 必须是字符串数组");
  }
  return { ...value, entry: runtimeRelative(value.entry, "runtime.json entry") };
}

function sha256File(file) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolvePromise(hash.digest("hex")));
  });
}

async function opBundle(root, request) {
  const target = request.target;
  if (typeof target !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(target)) {
    throw new Error("bundle 的 target 必须匹配 [A-Za-z0-9][A-Za-z0-9._-]*");
  }
  const runtimeDir = join(root, "runtime");
  const runtimeText = await readFile(join(runtimeDir, "runtime.json"), "utf8").catch((error) => {
    if (error.code === "ENOENT") throw new Error("缺少 runtime/runtime.json，请先执行 assemble");
    throw error;
  });
  let parsed;
  try {
    parsed = JSON.parse(runtimeText);
  } catch (error) {
    throw new Error(`runtime.json 解析失败: ${error.message}`);
  }
  const runtime = validateRuntime(parsed);
  const entryPath = join(runtimeDir, runtime.entry);
  const entryInfo = await stat(entryPath).catch(() => null);
  if (!entryInfo?.isFile()) throw new Error(`runtime 入口不存在: ${runtime.entry}`);
  if (runtime.kind === "executable" && (entryInfo.mode & 0o111) === 0) {
    throw new Error(`可执行入口缺少执行权限: ${runtime.entry}`);
  }
  const outfile = request.outfile === undefined
    ? join(root, "dist", `runtime-${target}.tar.gz`)
    : resolveInCwd(root, request.outfile, "outfile");
  if (inside(runtimeDir, outfile)) {
    throw new Error("bundle 输出不能位于 runtime 目录内");
  }
  await ensureParent(outfile);
  const entries = (await readdir(runtimeDir)).sort();
  try {
    await run("tar", ["-czf", outfile, "-C", runtimeDir, "--", ...entries], { cwd: root });
  } catch (error) {
    await rm(outfile, { force: true });
    throw error;
  }
  const [sha256, info] = await Promise.all([sha256File(outfile), stat(outfile)]);
  return { file: outfile, sha256, size: info.size, target };
}

async function opJava(root, {input, jar, name, mainClass}) {
  const dest = join(root, 'runtime');
  const args = ['--type', 'app-image', '--name', name, '--input', resolveInCwd(root, input),
    '--dest', dest, '--main-jar', jar];
  if (mainClass) args.push('--main-class', mainClass);
  await run('jpackage', args, {cwd: root});
  const entry = process.platform === 'win32' ? `${name}/${name}.exe`
    : process.platform === 'darwin' ? `${name}.app/Contents/MacOS/${name}` : `${name}/bin/${name}`;
  await requireFile(join(dest, entry), 'Java 入口');
  return {op:'java', entry};
}

async function opDotnet(root, {project, rid, name}) {
  const dest = join(root, 'runtime', 'dotnet');
  await run('dotnet', ['publish', resolveInCwd(root, project), '-c', 'Release', '-r', rid,
    '--self-contained', 'true', '-o', dest], {cwd: root});
  const filename = rid.startsWith('win-') ? `${name}.exe` : name;
  await requireFile(join(dest, filename), '.NET 入口');
  return {op:'dotnet', entry:`dotnet/${filename}`};
}

const OPERATIONS = {
  node: opNode,
  python: opPython,
  go: opGo,
  rust: opRust,
  native: opNative,
  java: opJava,
  dotnet: opDotnet,
  assets: opAssets,
  custom: opCustom,
  assemble: opAssemble,
  bundle: opBundle,
};

export async function pack(request, cwd = process.cwd()) {
  if (!isPlainObject(request)) throw new Error("request 必须是对象");
  const handler = OPERATIONS[request.op];
  if (!handler) throw new Error(`不支持的 op: ${String(request.op)}`);
  if (typeof cwd !== "string" || !cwd.trim()) throw new Error("cwd 必须是非空目录路径");
  const root = resolve(cwd);
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`cwd 不是目录: ${cwd}`);
  return handler(root, request);
}

async function runCli(argv) {
  const [raw] = argv;
  if (!raw) throw new Error("用法: node factory/pack.mjs '<JSON>'");
  let request;
  try {
    request = JSON.parse(raw);
  } catch (error) {
    throw new Error(`请求 JSON 解析失败: ${error.message}`);
  }
  return pack(request);
}

if (import.meta.main) {
  runCli(process.argv.slice(2))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error?.message ?? String(error)}\n`);
      process.exitCode = 1;
    });
}
