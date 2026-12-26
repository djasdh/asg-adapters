import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { pack } from "../factory/pack.mjs";

const PYTHON = process.env.ASG_PYTHON || "python3";
const CLI = fileURLToPath(new URL("../factory/pack.mjs", import.meta.url));

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "asg-pack-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

async function writeTree(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

function runPython(args) {
  return execFileSync(PYTHON, args, { encoding: "utf8" });
}

function makeWheel(file) {
  const script = `
import base64, hashlib, pathlib, sys, zipfile
path = pathlib.Path(sys.argv[1])
path.parent.mkdir(parents=True, exist_ok=True)
files = {
    "demo_dep/__init__.py": "VALUE = 'from-private-deps'\\n",
    "demo_dep-1.0.0.dist-info/METADATA": "Metadata-Version: 2.1\\nName: demo-dep\\nVersion: 1.0.0\\n",
    "demo_dep-1.0.0.dist-info/WHEEL": "Wheel-Version: 1.0\\nGenerator: pack-test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",
}
record = []
with zipfile.ZipFile(path, "w") as archive:
    for name, text in files.items():
        data = text.encode()
        archive.writestr(name, data)
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
        record.append(f"{name},sha256={digest},{len(data)}")
    record.append("demo_dep-1.0.0.dist-info/RECORD,,")
    archive.writestr("demo_dep-1.0.0.dist-info/RECORD", "\\n".join(record) + "\\n")
`;
  runPython(["-c", script, file]);
}

test("node 构建、组装并仅凭 runtime 打成根目录压缩包", async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    "src/msg.ts": 'export const msg = "node-ok";\n',
    "src/index.ts": 'import { msg } from "./msg";\nconsole.log(msg);\n',
  });
  const built = await pack({ op: "node", entry: "src/index.ts" }, dir);
  assert.equal(built.op, "node");
  assert.equal(built.file, join(dir, "runtime", "app.mjs"));
  assert.equal(execFileSync(process.execPath, [built.file], { encoding: "utf8" }).trim(), "node-ok");

  const assembled = await pack({ op: "assemble", kind: "node", entry: "app.mjs" }, dir);
  assert.equal(assembled.file, join(dir, "runtime", "runtime.json"));
  assert.deepEqual(JSON.parse(await readFile(assembled.file, "utf8")), {
    schema_version: 1, kind: "node", entry: "app.mjs", args: [],
  });

  await rm(join(dir, "src"), { recursive: true, force: true });
  const bundled = await pack({ op: "bundle", target: "linux-x64" }, dir);
  assert.deepEqual(Object.keys(bundled).sort(), ["file", "sha256", "size", "target"]);
  const archive = join(dir, "dist", "runtime-linux-x64.tar.gz");
  assert.equal(bundled.file, archive);
  assert.equal(bundled.target, "linux-x64");
  const raw = await readFile(archive);
  assert.equal(bundled.size, raw.length);
  assert.equal(bundled.sha256, createHash("sha256").update(raw).digest("hex"));
  const listing = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  assert.ok(listing.includes("runtime.json"));
  assert.ok(listing.includes("app.mjs"));
  assert.ok(listing.every((name) => !name.startsWith("/") && !name.startsWith("./")));

  const extracted = await tempDir(t);
  execFileSync("tar", ["-xzf", archive, "-C", extracted]);
  const runtime = JSON.parse(await readFile(join(extracted, "runtime.json"), "utf8"));
  assert.equal(execFileSync(process.execPath, [join(extracted, runtime.entry)], { encoding: "utf8" }).trim(), "node-ok");
});

test("CLI 接收 JSON 并返回 JSON，错误时非零退出", async (t) => {
  const dir = await tempDir(t);
  const request = { op: "custom", command: 'printf "%s" "$GREETING"', env: { GREETING: "cli-ok" } };
  const stdout = execFileSync(process.execPath, [CLI, JSON.stringify(request)], { cwd: dir, encoding: "utf8" });
  const result = JSON.parse(stdout);
  assert.equal(result.op, "custom");
  assert.equal(result.stdout, "cli-ok");
  assert.equal(result.exitCode, 0);

  const failed = spawnSync(process.execPath, [CLI, "{bad json"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /JSON/);
});

test("python 用 pip --target 安装私有依赖，启动器与包均可独立运行", async (t) => {
  const dir = await tempDir(t);
  const wheel = "vendor/demo_dep-1.0.0-py3-none-any.whl";
  await writeTree(dir, {
    "src/app.py": 'import json, sys\nimport demo_dep\nprint(json.dumps({"value": demo_dep.VALUE, "arg": sys.argv[1]}))\n',
  });
  makeWheel(join(dir, wheel));

  const built = await pack({ op: "python", entry: "src/app.py", packages: [wheel] }, dir);
  assert.equal(built.launcher, join(dir, "runtime", "launcher.py"));
  assert.deepEqual(JSON.parse(runPython([built.launcher, "hi"])), { value: "from-private-deps", arg: "hi" });
  await stat(join(dir, "runtime", "python", "site-packages", "demo_dep", "__init__.py"));

  const assembled = await pack({ op: "assemble", kind: "python", entry: "launcher.py" }, dir);
  assert.equal(assembled.runtime.kind, "python");
  await rm(join(dir, "src"), { recursive: true, force: true });
  await rm(join(dir, "vendor"), { recursive: true, force: true });
  const bundled = await pack({ op: "bundle", target: "linux-x64" }, dir);
  const extracted = await tempDir(t);
  execFileSync("tar", ["-xzf", bundled.file, "-C", extracted]);
  await stat(join(extracted, "launcher.py"));
  assert.deepEqual(
    JSON.parse(runPython([join(extracted, "launcher.py"), "packed"])),
    { value: "from-private-deps", arg: "packed" },
  );
});

test("go 构建可执行入口", async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    "go.mod": "module example.com/packdemo\n\ngo 1.24\n",
    "cmd/app/main.go": 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println("go-ok") }\n',
  });
  const built = await pack({ op: "go", entry: "cmd/app" }, dir);
  assert.equal(built.file, join(dir, "runtime", "app"));
  assert.notEqual((await stat(built.file)).mode & 0o111, 0);
  assert.equal(execFileSync(built.file, [], { encoding: "utf8" }).trim(), "go-ok");
});

test("rust 通过 cargo 构建 release 可执行入口", async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    "Cargo.toml": '[package]\nname = "packdemo"\nversion = "0.1.0"\nedition = "2021"\n',
    "src/main.rs": 'fn main() { println!("rust-ok"); }\n',
  });
  const built = await pack({ op: "rust" }, dir);
  assert.equal(built.file, join(dir, "runtime", "app"));
  assert.equal(built.binary, "packdemo");
  assert.equal(execFileSync(built.file, [], { encoding: "utf8" }).trim(), "rust-ok");
});

test('Java 使用 JDK 将 jar 与运行时一起封装', {skip: spawnSync('jpackage',['--version']).status !== 0}, async t => {
  const dir = await tempDir(t);
  await writeTree(dir, {'Main.java': 'public class Main { public static void main(String[] a) { System.out.print("java-ok"); }}'});
  await mkdir(join(dir,'jars'));
  execFileSync('javac', ['Main.java'], {cwd:dir});
  execFileSync('jar', ['--create','--file','jars/demo.jar','--main-class','Main','Main.class'], {cwd:dir});
  const app = await pack({op:'java', input:'jars', jar:'demo.jar', name:'Example'}, dir);
  assert.equal(execFileSync(join(dir,'runtime',app.entry), [], {encoding:'utf8'}), 'java-ok');
});

test("native 构建并经 assemble/bundle 保留可执行权限", async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    "main.c": '#include <stdio.h>\nint main(void) { puts("native-ok"); return 0; }\n',
  });
  const built = await pack({ op: "native", entry: "main.c" }, dir);
  assert.equal(execFileSync(built.file, [], { encoding: "utf8" }).trim(), "native-ok");

  await pack({ op: "assemble", kind: "executable", entry: "app" }, dir);
  await rm(join(dir, "main.c"));
  const bundled = await pack({ op: "bundle", target: "linux-x64" }, dir);
  const extracted = await tempDir(t);
  execFileSync("tar", ["-xzf", bundled.file, "-C", extracted]);
  await stat(join(extracted, "runtime.json"));
  const entry = join(extracted, "app");
  assert.notEqual((await stat(entry)).mode & 0o111, 0);
  assert.equal(execFileSync(entry, [], { encoding: "utf8" }).trim(), "native-ok");
});

test("assets 复制文件/目录并保留权限", async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    "public/data.txt": "asset-data",
    "public/bin/tool.sh": "#!/bin/sh\necho tool\n",
  });
  await chmod(join(dir, "public", "bin", "tool.sh"), 0o755);

  const copied = await pack({ op: "assets", from: "public", to: "runtime/static" }, dir);
  assert.equal(copied.to, join(dir, "runtime", "static"));
  assert.equal(await readFile(join(dir, "runtime", "static", "data.txt"), "utf8"), "asset-data");
  const tool = join(dir, "runtime", "static", "bin", "tool.sh");
  assert.notEqual((await stat(tool)).mode & 0o111, 0);
  assert.equal(execFileSync(tool, [], { encoding: "utf8" }).trim(), "tool");

  const single = await pack({ op: "assets", from: "public/data.txt" }, dir);
  assert.equal(single.to, join(dir, "runtime", "data.txt"));
  assert.equal(await readFile(single.to, "utf8"), "asset-data");
});

test("custom 支持 shell 字符串、命令数组与失败传播", async (t) => {
  const dir = await tempDir(t);
  const shell = await pack({
    op: "custom",
    command: 'printf "%s" "$GREETING" > note.txt && printf done',
    env: { GREETING: "hello" },
  }, dir);
  assert.equal(shell.exitCode, 0);
  assert.equal(shell.stdout, "done");
  assert.equal(await readFile(join(dir, "note.txt"), "utf8"), "hello");

  const sub = join(dir, "sub");
  await mkdir(sub);
  const array = await pack({
    op: "custom",
    cwd: "sub",
    command: [process.execPath, "-e", "process.stdout.write(process.cwd())"],
  }, dir);
  assert.equal(array.cwd, sub);
  assert.equal(array.stdout, sub);

  await assert.rejects(pack({ op: "custom", command: "exit 7" }, dir), /exit 7/);
});

test("拒绝非法路径、未知 op 和缺失入口", async (t) => {
  const dir = await tempDir(t);
  await assert.rejects(pack({ op: "assets", from: "../outside" }, dir), /逃逸/);
  await assert.rejects(pack({ op: "assets", from: "/etc/passwd" }, dir), /相对/);
  await assert.rejects(pack({ op: "unknown" }, dir), /不支持的 op/);
  await assert.rejects(pack({ op: "assemble", kind: "node", entry: "missing.mjs" }, dir), /入口不存在/);
  await assert.rejects(pack({ op: "bundle", target: "linux-x64" }, dir), /runtime\.json/);
  await assert.rejects(pack({ op: "bundle", target: "../bad" }, dir), /target/);

  await mkdir(join(dir, "runtime"), { recursive: true });
  await writeFile(join(dir, "runtime", "runtime.json"), JSON.stringify({
    schema_version: 1, kind: "node", entry: "../escape.mjs", args: [],
  }));
  await assert.rejects(pack({ op: "bundle", target: "linux-x64" }, dir), /逃逸/);
});
