/** 加载 ASG 运行期、启动真实 HTTP /mcp、调用 python 探针并汇总检查项。 */

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { importDependency } from "./deps.mjs";
import { VerifyError, errorCode } from "./errors.mjs";
import { buildProbeScript } from "./probe.mjs";
import { addCheck } from "./report.mjs";

const CONNECT_TIMEOUT_MS = 15_000;
const TOOL_TIMEOUT_MS = 118_000;
const CALL_TIMEOUT_MS = 130_000;

function importFile(path) {
  return import(pathToFileURL(path).href);
}

function withTimeout(promise, ms, code) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new VerifyError(code)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function loadAsgModules(asgRoot) {
  const [server, settings, logger] = await Promise.all([
    importFile(join(asgRoot, "dist", "server.js")),
    importFile(join(asgRoot, "dist", "settings", "index.js")),
    importFile(join(asgRoot, "dist", "logger.js")),
  ]);
  return { server, settings, logger };
}

async function loadSdk(asgRoot) {
  const [clientModule, transportModule] = await Promise.all([
    importDependency("@modelcontextprotocol/sdk/client/index.js", asgRoot),
    importDependency("@modelcontextprotocol/sdk/client/streamableHttp.js", asgRoot),
  ]);
  const Client = clientModule.Client;
  const Transport = transportModule.StreamableHTTPClientTransport;
  if (typeof Client !== "function" || typeof Transport !== "function") {
    throw new VerifyError("NODE_DEPENDENCY_MISSING", "untested");
  }
  return { Client, Transport };
}

function silenceStdoutConsole() {
  const saved = {
    log: console.log,
    info: console.info,
    debug: console.debug,
    warn: console.warn,
    error: console.error,
    outWrite: process.stdout.write,
    errWrite: process.stderr.write,
  };
  const noop = () => {};
  const swallow = () => true;
  console.log = noop;
  console.info = noop;
  console.debug = noop;
  console.warn = noop;
  console.error = noop;
  process.stdout.write = swallow;
  process.stderr.write = swallow;
  return () => {
    console.log = saved.log;
    console.info = saved.info;
    console.debug = saved.debug;
    console.warn = saved.warn;
    console.error = saved.error;
    process.stdout.write = saved.outWrite;
    process.stderr.write = saved.errWrite;
  };
}

async function startGateway(asg) {
  let loaded;
  try {
    loaded = asg.settings.loadSettings();
  } catch {
    throw new VerifyError("GATEWAY_CONFIG_INVALID");
  }
  const { settings, secrets } = loaded;
  settings.gateway.host = "127.0.0.1";
  settings.gateway.port = 0;
  settings.ad_filter.enabled = false;
  const logger = new asg.logger.Logger("error");
  try {
    const http = await asg.server.startHttpServer({ settings, secrets, logger }, asg.server.createServer);
    return { http, secrets, logger };
  } catch {
    logger.close();
    throw new VerifyError("GATEWAY_START_FAILED");
  }
}

async function closeHttp(http) {
  if (!http) return;
  try {
    await http.close();
  } catch {
    /* ignore cleanup failure */
  }
}

async function closeRuntime(asg) {
  try {
    await asg.server.closeGatewayRuntime();
  } catch {
    /* ignore cleanup failure */
  }
}

function closeLogger(gateway) {
  try {
    gateway?.logger?.close();
  } catch {
    /* ignore cleanup failure */
  }
}

async function stopGateway(asg, gateway) {
  await closeHttp(gateway?.http);
  await closeRuntime(asg);
  closeLogger(gateway);
}

async function safeCloseSession(client, transport) {
  try {
    await transport?.terminateSession?.();
  } catch {
    /* ignore cleanup failure */
  }
  try {
    await client?.close?.();
  } catch {
    /* ignore cleanup failure */
  }
}

function gatewayToken(secrets) {
  const token = secrets?.gateway?.token;
  return typeof token === "string" ? token : "";
}

async function openSession(sdk, url, token) {
  const client = new sdk.Client({ name: "asg-adapter-verify", version: "1.0.0" });
  let protocolError = false;
  client.onerror = () => {
    protocolError = true;
  };
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const transport = new sdk.Transport(new URL(url), { requestInit: { headers } });
  try {
    await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, "MCP_CONNECT_TIMEOUT");
  } catch {
    await safeCloseSession(client, transport);
    throw new VerifyError("MCP_CONNECT_FAILED");
  }
  return { client, transport, hasProtocolError: () => protocolError };
}

async function callPython(client, code) {
  try {
    return await client.callTool(
      { name: "python", arguments: { code, timeout_ms: TOOL_TIMEOUT_MS } },
      undefined,
      { timeout: CALL_TIMEOUT_MS },
    );
  } catch {
    throw new VerifyError("PYTHON_CALL_FAILED");
  }
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return "";
  const parts = [];
  for (const block of result.content) {
    if (block && block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}

function isPythonMissingResult(result) {
  const text = resultText(result);
  return text.includes("PYTHON_MISSING") || text.includes("Python 解释器");
}

function parseProbeJson(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to last-line parsing */
  }
  const lines = trimmed.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index]);
    } catch {
      /* keep scanning backwards */
    }
  }
  return null;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(value, fallback) {
  return typeof value === "string" ? value : fallback;
}

function normalizeProbeCheck(raw) {
  if (!isRecord(raw)) {
    return { kind: "python-probe", status: "failed", code: "PROBE_CHECK_INVALID" };
  }
  return {
    kind: stringField(raw.kind, "python-probe"),
    status: stringField(raw.status, "failed"),
    ref: stringField(raw.ref, undefined),
    code: stringField(raw.code, undefined),
  };
}

function addProbePayload(payload, report) {
  if (!payload || !Array.isArray(payload.checks)) {
    addCheck(report, { kind: "python-probe", status: "failed", code: "PROBE_OUTPUT_INVALID" });
    return;
  }
  if (payload.checks.length === 0) {
    addCheck(report, { kind: "python-probe", status: "failed", code: "PROBE_EMPTY" });
    return;
  }
  for (const raw of payload.checks) {
    addCheck(report, normalizeProbeCheck(raw));
  }
}

function addToolError(result, report) {
  const missing = isPythonMissingResult(result);
  addCheck(report, {
    kind: "python-probe",
    status: missing ? "untested" : "failed",
    code: missing ? "PYTHON_MISSING" : "PYTHON_TOOL_ERROR",
  });
}

function addStructuredProbe(structured, report) {
  if (!isRecord(structured)) {
    addCheck(report, { kind: "python-probe", status: "failed", code: "PYTHON_RESPONSE_INVALID" });
    return;
  }
  if (structured.exitCode !== 0) {
    addCheck(report, { kind: "python-probe", status: "failed", code: "PYTHON_PROBE_FAILED" });
    return;
  }
  addProbePayload(parseProbeJson(structured.stdout), report);
}

function processProbeResult(result, report) {
  if (result?.isError) {
    addToolError(result, report);
    return;
  }
  addStructuredProbe(result?.structuredContent, report);
}

function stringList(values) {
  if (!Array.isArray(values)) return [];
  return values.filter((value) => typeof value === "string" && value.trim());
}

function configuredSourceIds(config) {
  const search = config.search;
  if (!search || typeof search !== "object" || Array.isArray(search)) return [];
  const sources = search.sources;
  if (!sources || typeof sources !== "object" || Array.isArray(sources)) return [];
  return Object.keys(sources);
}

function fallbackQuery(manifest) {
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  return name ? name.slice(0, 200) : "test";
}

export function buildProbeConfig(manifest, config, skipCallsReason) {
  const expectedObjects = stringList(manifest.objects?.map((item) => item?.type));
  const expectedSources = stringList(manifest.search_engines?.map((item) => item?.id));
  const provides = stringList(manifest.provides);
  return {
    plugin_id: manifest.id,
    expected_objects: expectedObjects,
    expected_sources: expectedSources,
    exclude_source_ids: configuredSourceIds(config),
    expect_objects: expectedObjects.length > 0,
    expect_search: provides.includes("search") || expectedSources.length > 0,
    skip_calls_reason: skipCallsReason ?? null,
    fallback_query: fallbackQuery(manifest),
  };
}

function classifyModuleImport(error) {
  const code = errorCode(error, "GATEWAY_IMPORT_FAILED");
  const missing = code.includes("MODULE_NOT_FOUND") || code === "NODE_DEPENDENCY_MISSING";
  return { status: missing ? "untested" : "failed", code };
}

export async function runRuntimeProbe(options) {
  const { asgRoot, tempRoot, manifest, config, skipCallsReason, report } = options;
  let sdk;
  try {
    sdk = await loadSdk(asgRoot);
  } catch (error) {
    const info = classifyModuleImport(error);
    addCheck(report, { kind: "environment", ref: "dependency:sdk", status: info.status, code: info.code });
    return;
  }
  let asg;
  try {
    asg = await loadAsgModules(asgRoot);
  } catch (error) {
    const info = classifyModuleImport(error);
    addCheck(report, { kind: "environment", ref: "ASG_ROOT", status: info.status, code: info.code });
    return;
  }
  const restoreConsole = silenceStdoutConsole();
  const previousCwd = process.cwd();
  let gateway = null;
  let session = null;
  try {
    process.chdir(tempRoot);
    gateway = await startGateway(asg);
    session = await openSession(sdk, gateway.http.url, gatewayToken(gateway.secrets));
    const probeConfig = buildProbeConfig(manifest, config, skipCallsReason);
    const result = await callPython(session.client, buildProbeScript(probeConfig));
    processProbeResult(result, report);
    if (session.hasProtocolError()) {
      addCheck(report, { kind: "mcp", status: "failed", code: "MCP_PROTOCOL_ERROR" });
    }
  } catch (error) {
    addCheck(report, {
      kind: "runtime",
      status: error instanceof VerifyError ? error.status : "failed",
      code: errorCode(error, "RUNTIME_ERROR"),
    });
  } finally {
    if (session) await safeCloseSession(session.client, session.transport);
    await stopGateway(asg, gateway);
    process.chdir(previousCwd);
    restoreConsole();
  }
}
