/** 适配器清单校验、临时根复制、gateway.yaml 片段合并与前置条件检查。 */

import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { importDependency } from "./deps.mjs";
import { VerifyError, errorCode } from "./errors.mjs";
import { addCheck } from "./report.mjs";
import {parse} from 'yaml';

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ENV_REF_RE = /^env:([A-Za-z_][A-Za-z0-9_]*)$/;
const ALLOWED_PROVIDES = new Set(["search", "fetch"]);

const RUNTIME_BASE = {
  gateway: { host: "127.0.0.1" },
  ad_filter: { enabled: false },
  logging: { level: "error" },
};

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function hasDisallowedEntryChars(value) {
  return (
    value.startsWith(".") ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.includes("..") ||
    value.includes(":")
  );
}

function isValidEntryName(value) {
  if (!isNonEmptyString(value)) return false;
  if (hasDisallowedEntryChars(value)) return false;
  return value.endsWith(".mjs") || value.endsWith(".js");
}

function assertIdentity(manifest) {
  if (manifest.api_version !== 2) throw new VerifyError("MANIFEST_INVALID");
  if (typeof manifest.id !== "string" || !ID_RE.test(manifest.id)) {
    throw new VerifyError("MANIFEST_INVALID");
  }
  if (!isNonEmptyString(manifest.name)) throw new VerifyError("MANIFEST_INVALID");
  if (typeof manifest.version !== "string" || !VERSION_RE.test(manifest.version)) {
    throw new VerifyError("MANIFEST_INVALID");
  }
}

function assertProvides(manifest) {
  if (!Array.isArray(manifest.provides)) throw new VerifyError("MANIFEST_INVALID");
  if (!manifest.provides.every((item) => ALLOWED_PROVIDES.has(item))) {
    throw new VerifyError("MANIFEST_INVALID");
  }
  if (!isValidEntryName(manifest.entry)) throw new VerifyError("MANIFEST_INVALID");
}

function validateObjectExamples(item) {
  const examples = item.examples;
  if (examples === undefined) return;
  if (!Array.isArray(examples)) throw new VerifyError("MANIFEST_INVALID");
  for (const value of examples) {
    if (typeof value !== "string") throw new VerifyError("MANIFEST_INVALID");
  }
}

function isValidObjectDefinition(item, seen) {
  return isPlainObject(item) && isNonEmptyString(item.type) && !seen.has(item.type);
}

function assertObjectDefinitions(manifest) {
  if (manifest.objects === undefined) return;
  if (!Array.isArray(manifest.objects)) throw new VerifyError("MANIFEST_INVALID");
  const seen = new Set();
  for (const item of manifest.objects) {
    if (!isValidObjectDefinition(item, seen)) throw new VerifyError("MANIFEST_INVALID");
    validateObjectExamples(item);
    seen.add(item.type);
  }
}

function assertSearchEngines(manifest) {
  if (manifest.search_engines === undefined) return;
  if (!Array.isArray(manifest.search_engines)) throw new VerifyError("MANIFEST_INVALID");
  for (const item of manifest.search_engines) {
    if (!isPlainObject(item) || !isNonEmptyString(item.id)) {
      throw new VerifyError("MANIFEST_INVALID");
    }
  }
}

export function loadAdapterManifest(adapterDir) {
  const manifestPath = join(adapterDir, "asg-extension.json");
  if(!existsSync(manifestPath)) return configuredManifest(adapterDir);
  let text;
  try {
    text = readFileSync(manifestPath, "utf8");
  } catch {
    throw new VerifyError("MANIFEST_MISSING");
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new VerifyError("MANIFEST_INVALID");
  }
  if (!isPlainObject(raw)) throw new VerifyError("MANIFEST_INVALID");
  assertIdentity(raw);
  assertProvides(raw);
  assertObjectDefinitions(raw);
  assertSearchEngines(raw);
  const entryPath = join(adapterDir, raw.entry);
  let stat;
  try {
    stat = statSync(entryPath);
  } catch {
    throw new VerifyError("ENTRY_MISSING");
  }
  if (!stat.isFile()) throw new VerifyError("ENTRY_INVALID");
  return raw;
}

function configuredManifest(dir){
  const {config}=loadGatewayFragment(dir,{parse});
  const ids=Object.keys(searchSources(config));
  if(!ids.length) throw new VerifyError('MANIFEST_MISSING');
  return {id:ids[0],name:'Open source',configured:true,provides:['search'],search_engines:ids.map(id=>({id}))};
}

function tempBase() {
  const configured = process.env.ASG_VERIFY_TMP?.trim();
  if (configured) return configured;
  return existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();
}

function createTempRoot() {
  const base = tempBase();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, "asg-verify-"));
}

function normalizeFragment(raw) {
  if (raw === null || raw === undefined) return {};
  if (!isPlainObject(raw)) throw new VerifyError("CONFIG_INVALID");
  return raw;
}

export function loadGatewayFragment(adapterDir, yaml) {
  const file = join(adapterDir, "gateway.yaml");
  if (!existsSync(file)) return { present: false, config: {} };
  let raw;
  try {
    raw = yaml.parse(readFileSync(file, "utf8"));
  } catch {
    throw new VerifyError("CONFIG_INVALID");
  }
  return { present: true, config: normalizeFragment(raw) };
}

export function mergeConfig(base, overlay) {
  if (!isPlainObject(base) || !isPlainObject(overlay)) return structuredClone(overlay);
  const out = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const previous = out[key];
    if (isPlainObject(previous) && isPlainObject(value)) {
      out[key] = mergeConfig(previous, value);
    } else {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

function envAvailable(name) {
  return typeof process.env[name] === "string" && process.env[name].trim().length > 0;
}

function collectEnvRefs(value, out) {
  if (typeof value === "string") {
    const matched = ENV_REF_RE.exec(value.trim());
    if (matched) out.add(matched[1]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectEnvRefs(item, out);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const item of Object.values(value)) collectEnvRefs(item, out);
}

export function bindUpstream(config,raw){
  if(!raw) return;
  const allowed=new Set();
  collectEnvRefs(config.search?.sources,allowed);
  const values=JSON.parse(raw);
  for(const key of allowed){
    if(typeof values[key]==='string' && process.env[key]===undefined) process.env[key]=values[key];
  }
}

function searchSources(config) {
  if (!isPlainObject(config.search) || !isPlainObject(config.search.sources)) return {};
  return config.search.sources;
}

function isExecutableFile(file) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function isCommandAvailable(command) {
  if (!isNonEmptyString(command)) return false;
  const trimmed = command.trim();
  if (trimmed.includes("/")) return isExecutableFile(trimmed);
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return dirs.some((dir) => isExecutableFile(join(dir, trimmed)));
}

function addEnvironmentChecks(config, report) {
  const names = new Set();
  collectEnvRefs(config, names);
  for (const name of [...names].sort()) {
    const ok = envAvailable(name);
    addCheck(report, {
      kind: "environment",
      ref: `env:${name}`,
      status: ok ? "passed" : "untested",
      code: ok ? undefined : "ENV_MISSING",
    });
  }
}

function mcpStdioTransport(source) {
  if (!isPlainObject(source) || source.type !== "mcp") return null;
  const transport = isPlainObject(source.transport) ? source.transport : {};
  return transport.type === "stdio" ? transport : null;
}

function addSourceCommandChecks(config, report) {
  const sources = searchSources(config);
  for (const sid of Object.keys(sources).sort()) {
    const transport = mcpStdioTransport(sources[sid]);
    if (!transport) continue;
    const ok = isCommandAvailable(transport.command);
    addCheck(report, {
      kind: "environment",
      ref: `source:${sid}`,
      status: ok ? "passed" : "untested",
      code: ok ? undefined : "UPSTREAM_COMMAND_MISSING",
    });
  }
}

function missingTransportEnv(transport) {
  const names = new Set();
  collectEnvRefs(transport.headers, names);
  collectEnvRefs(transport.env, names);
  for (const name of names) {
    if (!envAvailable(name)) return true;
  }
  return false;
}

function transportSkipReason(source) {
  if (!isPlainObject(source) || source.type !== "mcp") return null;
  const transport = isPlainObject(source.transport) ? source.transport : {};
  if (transport.type === "stdio" && !isCommandAvailable(transport.command)) {
    return "UPSTREAM_COMMAND_MISSING";
  }
  return missingTransportEnv(transport) ? "ENV_MISSING" : null;
}

function sourceSkipReason(sid, sources) {
  if (!Object.hasOwn(sources, sid)) return "MCP_SOURCE_MISSING";
  return transportSkipReason(sources[sid]);
}

function mcpSourceIds(config, manifest) {
  const extensions = isPlainObject(config.extensions) ? config.extensions : {};
  const entry = extensions[manifest.id];
  if (!isPlainObject(entry) || !Array.isArray(entry.mcp_sources)) return [];
  return entry.mcp_sources.filter((item) => typeof item === "string");
}

function usesMcp(manifest) {
  return Array.isArray(manifest.services) && manifest.services.includes("mcp");
}

function analyzePrerequisites(config, manifest, report) {
  addEnvironmentChecks(config, report);
  addSourceCommandChecks(config, report);
  if (!usesMcp(manifest) && !manifest.configured) return null;
  return unavailableReason(config,manifest,report);
}

function unavailableReason(config,manifest,report){
  const sources = searchSources(config);
  const ids=manifest.configured ? Object.keys(sources) : mcpSourceIds(config, manifest);
  const missing=[];
  for (const sid of ids) {
    const reason = sourceSkipReason(sid, sources);
    if (!reason) continue;
    if (reason !== "UPSTREAM_COMMAND_MISSING") {
      addCheck(report, { kind: "environment", ref: `source:${sid}`, status: "untested", code: reason });
    }
    missing.push(reason);
  }
  return missing.length===ids.length ? missing.at(0) ?? null : null;
}

function copyWorkspaceFiles(tempRoot, adapterDir, manifest) {
  if(manifest.configured) return;
  const extDir = join(tempRoot, "data", "extensions", manifest.id);
  mkdirSync(extDir, { recursive: true });
  copyFileSync(join(adapterDir, "asg-extension.json"), join(extDir, "asg-extension.json"));
  copyFileSync(join(adapterDir, manifest.entry), join(extDir, manifest.entry));
}

async function prepareYaml(asgRoot, report) {
  try {
    return await importDependency("yaml", asgRoot);
  } catch (error) {
    addCheck(report, {
      kind: "environment",
      ref: "dependency:yaml",
      status: error?.status ?? "untested",
      code: errorCode(error, "NODE_DEPENDENCY_MISSING"),
    });
    return null;
  }
}

function writeWorkspace(tempRoot, adapterDir, manifest, yaml, config) {
  try {
    copyWorkspaceFiles(tempRoot, adapterDir, manifest);
    writeFileSync(join(tempRoot, "gateway.yaml"), yaml.stringify(config), "utf8");
    return true;
  } catch {
    return false;
  }
}

export async function prepareWorkspace(adapterDir, manifest, asgRoot, report) {
  const yaml = await prepareYaml(asgRoot, report);
  if (!yaml) return null;
  let fragment;
  try {
    fragment = loadGatewayFragment(adapterDir, yaml);
  } catch (error) {
    addCheck(report, {
      kind: "gateway-config",
      ref: "gateway.yaml",
      status: error?.status ?? "failed",
      code: errorCode(error, "CONFIG_INVALID"),
    });
    return null;
  }
  const config = mergeConfig(RUNTIME_BASE, fragment.config);
  const raw=process.env.ASG_UPSTREAM_ENV;
  delete process.env.ASG_UPSTREAM_ENV;
  bindUpstream(config,raw);
  const tempRoot = createTempRoot();
  if (!writeWorkspace(tempRoot, adapterDir, manifest, yaml, config)) {
    rmSync(tempRoot, { recursive: true, force: true });
    addCheck(report, { kind: "workspace", status: "failed", code: "WORKSPACE_WRITE_FAILED" });
    return null;
  }
  addCheck(report, {
    kind: "gateway-config",
    ref: "gateway.yaml",
    status: "passed",
    code: fragment.present ? undefined : "DEFAULT_CONFIG",
  });
  const skipCallsReason = analyzePrerequisites(config, manifest, report);
  return { tempRoot, config, skipCallsReason };
}
