/** 动态加载依赖：优先仓库自身，缺失时回退到 ASG_ROOT 自带 node_modules。 */

import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { VerifyError } from "./errors.mjs";

function isModuleNotFound(error) {
  return error?.code === "ERR_MODULE_NOT_FOUND" || error?.code === "MODULE_NOT_FOUND";
}

async function importFromAsgRoot(specifier, asgRoot) {
  let require;
  try {
    require = createRequire(join(asgRoot, "package.json"));
  } catch {
    throw new VerifyError("NODE_DEPENDENCY_MISSING", "untested");
  }
  let resolved;
  try {
    resolved = require.resolve(specifier);
  } catch {
    throw new VerifyError("NODE_DEPENDENCY_MISSING", "untested");
  }
  return import(pathToFileURL(resolved).href);
}

export async function importDependency(specifier, asgRoot) {
  try {
    return await import(specifier);
  } catch (error) {
    if (!isModuleNotFound(error)) throw error;
  }
  return importFromAsgRoot(specifier, asgRoot);
}
