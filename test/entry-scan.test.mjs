import test from 'node:test';
import assert from 'node:assert/strict';
import { scanEntrySource } from '../factory/entry-scan.mjs';

function assertAllowed(source) {
  assert.deepEqual(scanEntrySource(source), { ok: true, violations: [] }, source);
}

function assertViolation(source, code, specifier) {
  const result = scanEntrySource(source);
  assert.equal(result.ok, false, source);
  const matched = result.violations.some(
    (item) => item.code === code && (specifier === undefined || item.specifier === specifier),
  );
  assert.ok(matched, `${source} => ${JSON.stringify(result.violations)}`);
}

test('入口静态检查不把字面属性键、解构属性名和 import/export 普通属性误判为模块导入', () => {
  for (const source of [
    'export const x = { import: 1, label: "hello" };',
    'const x = { import: 1, label: "hello" };',
    'export const x = { export: "x", from: "hello" };',
    'export const cfg = { import: "./local.mjs", export: "x", require: "r", createRequire: 1, getBuiltinModule: 1 };',
    'const a = obj.import("./x.mjs"); const b = obj?.import("./x.mjs"); const c = obj.export; export { a, b, c };',
    'const arr = [...obj.import("./x.mjs")]; export { arr };',
    'export const x = obj.import, s = "hello";',
    'export const x = obj.import.meta;',
    'export const api = { import() {}, require() {}, createRequire() {}, getBuiltinModule() {} };',
    'export const api = {\n  import() {\n    return "hello";\n  },\n};',
    'export const x = { get import() { return "hello"; } };',
    'export class Api { import() {} require() {} createRequire() {} getBuiltinModule() {} }',
    'export class Fields { import = "hello"; export = "world"; }',
    'const { import: imp, export: exp, require: rq, createRequire: cr, getBuiltinModule: gm } = obj; export { imp, exp, rq, cr, gm };',
  ]) {
    assertAllowed(source);
  }
});

test('入口静态检查继续按策略允许内建模块并拦截本地和包外依赖', () => {
  for (const source of [
    'import { createHash } from "node:crypto"; export {};',
    'import "node:fs";',
    'export { createHash } from "node:crypto";',
    'export { "x" as y } from "node:fs";',
  ]) {
    assertAllowed(source);
  }
  const blocked = [
    ['import "./helper.mjs"; export {};', './helper.mjs'],
    ['import x from "left-pad"; export {};', 'left-pad'],
    ['export { x } from "../shared.mjs";', '../shared.mjs'],
    ['export { from } from "pkg";', 'pkg'],
    ['export * as from from "pkg";', 'pkg'],
    ['export * from "pkg";', 'pkg'],
    ['import { "node:fs" as y } from "pkg";', 'pkg'],
    ['import "=";', '='],
    ['import ":";', ':'],
    ['import "(";', '('],
  ];
  for (const [source, specifier] of blocked) {
    assertViolation(source, 'ENTRY_LOCAL_DEPENDENCY', specifier);
  }
});

test('入口静态检查继续拦截动态 import、import.meta、require 与动态模块加载', () => {
  assertViolation('const m = await import("./helper.mjs");', 'ENTRY_DYNAMIC_IMPORT');
  assertViolation('export const x = { import: import("./helper.mjs") };', 'ENTRY_DYNAMIC_IMPORT');
  assertViolation('const arr = [...import("./helper.mjs")];', 'ENTRY_DYNAMIC_IMPORT');
  assertViolation('import("./helper.mjs")\n{}', 'ENTRY_DYNAMIC_IMPORT');
  assertViolation('export const x = import.meta.url;', 'ENTRY_IMPORT_META');
  assertViolation('export const x = { import: import.meta.url };', 'ENTRY_IMPORT_META');
  assertViolation('const r = require("node:fs");', 'ENTRY_REQUIRE');
  assertViolation('obj.require("node:fs");', 'ENTRY_REQUIRE');
  assertViolation('obj?.require("node:fs");', 'ENTRY_REQUIRE');
  assertViolation('require("node:fs")\n{}', 'ENTRY_REQUIRE');
  assertViolation('function require() {}', 'ENTRY_REQUIRE');
  assertViolation('import { createRequire } from "node:module";', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('import mod from "node:module"; mod.createRequire("/a.js");', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('process.getBuiltinModule("node:fs");', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('const arr = [...process.getBuiltinModule("node:fs")];', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('const m = getBuiltinModule("node:fs");', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('const c = obj.createRequire;', 'ENTRY_DYNAMIC_MODULE');
  assertViolation('createRequire("x")\n{}', 'ENTRY_DYNAMIC_MODULE');
});
