/** 在 `node --permission` 子进程中运行的可信网关探针。
 *
 * 只读取 argv 传入的沙箱网关与暂存包，不访问网络、不写文件、不派生子进程、
 * 不继承父进程环境变量；结论只通过额外管道 fd 3 回传，避免被入口输出污染。
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [sandboxRoot, stageRoot, id, fragmentJson, gatewayText] = process.argv.slice(2);
const writeFd = fs.writeSync.bind(fs);
const stringify = JSON.stringify;
const out = { ok: false, errors: [] };
let sent = false;

function pushError(code, message) {
  out.errors.push({
    code,
    message: String(message ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
  });
}

function send() {
  if (sent) return;
  sent = true;
  try {
    writeFd(3, stringify(out));
  } catch {
    /* 父进程会因缺少结果而拒绝该包 */
  }
}

process.on('uncaughtException', (error) => {
  pushError('UNHANDLED_EXCEPTION', error?.message ?? error);
});
process.on('unhandledRejection', (error) => {
  pushError('UNHANDLED_REJECTION', error?.message ?? error);
});

function gatewayUrl(relativePath) {
  return pathToFileURL(path.join(sandboxRoot, relativePath)).href;
}

try {
  const [extensions, settingsModule, secretsModule, registryModule, capabilityTool] =
    await Promise.all([
      import(gatewayUrl('dist/extensions/index.js')),
      import(gatewayUrl('dist/settings/schema.js')),
      import(gatewayUrl('dist/settings/secrets.js')),
      import(gatewayUrl('dist/engines/registry.js')),
      import(gatewayUrl('dist/capabilities/tool.js')),
    ]);

  const manifestPath = path.join(stageRoot, 'data', 'extensions', id, 'asg-extension.json');
  let manifest;
  try {
    manifest = extensions.parseManifest(fs.readFileSync(manifestPath, 'utf8'), 'asg-extension.json');
  } catch (error) {
    pushError('MANIFEST_INVALID', error?.message ?? error);
    send();
    process.exit(0);
  }

  if (manifest.id !== id) pushError('MANIFEST_ID_MISMATCH', `manifest.id=${manifest.id}`);
  if (manifest.entry !== 'index.mjs') pushError('MANIFEST_ENTRY_INVALID', `entry=${manifest.entry}`);
  if (!Array.isArray(manifest.services) || !manifest.services.includes('mcp')) {
    pushError('MANIFEST_SERVICE_MISSING', 'manifest.services 必须包含 mcp');
  }
  if (out.errors.length > 0) {
    send();
    process.exit(0);
  }

  // 0.7.0 起网关提供统一 bindings 解析；旧版 dist 由父进程按同一语义派生。
  const bindingsPath = path.join(sandboxRoot, 'dist', 'extensions', 'bindings.js');
  if (fs.existsSync(bindingsPath)) {
    try {
      const bindingsModule = await import(pathToFileURL(bindingsPath).href);
      const parsed = bindingsModule.parseAdapterBindings(gatewayText, manifest, undefined, {});
      out.requirements = {
        commands: parsed.requirements.commands,
        credentials: parsed.requirements.credentials,
      };
    } catch (error) {
      pushError('GATEWAY_CONFIG_INVALID', `私有 gateway.yaml 校验失败：${error?.message ?? error}`);
    }
  }
  if (out.errors.length > 0) {
    send();
    process.exit(0);
  }

  let settings;
  try {
    settings = settingsModule.settingsSchema.parse(JSON.parse(fragmentJson));
  } catch (error) {
    pushError('GATEWAY_CONFIG_INVALID', error?.message ?? error);
    send();
    process.exit(0);
  }

  const secrets = secretsModule.defaultSecrets();
  const loaded = await extensions.loadExtensions(stageRoot, {
    extensionConfig: settings.extensions,
    extensionSecrets: {},
    env: {},
  });
  if (loaded.errors.length > 0) {
    for (const item of loaded.errors) {
      pushError('LOAD_FAILED', `${item.id}: ${item.error}`);
    }
    send();
    process.exit(0);
  }

  const manifestObjects = Array.isArray(manifest.objects) ? manifest.objects : [];
  const objectCapabilities = [];
  if (manifestObjects.length > 0) {
    const plugin = loaded.objects.get(manifest.id);
    if (!plugin) {
      pushError('OBJECT_EXPORT_MISSING', 'manifest 声明了 objects，但未注册 resolve');
    } else {
      if (!Array.isArray(plugin.objects) || plugin.objects.length !== manifestObjects.length) {
        pushError('OBJECT_DEFINITION_MISMATCH', '已加载对象定义数量与 manifest 不一致');
      }
      const result = await capabilityTool.searchCapabilityCatalog({
        settings,
        secrets,
        tool: 'object',
        query: manifest.id,
        match: 'exact',
        limit: 50,
        objectPlugins: loaded.objects,
      });
      const rows = result.structuredContent.results.filter(
        (row) => row.tool === 'object' && row.sourceId === manifest.id,
      );
      const byType = new Map(rows.map((row) => [row.capability?.type, row]));
      for (const definition of manifestObjects) {
        const row = byType.get(definition.type);
        if (!row) {
          pushError('OBJECT_CATALOG_MISSING', `正式能力目录缺少对象 ${definition.type}`);
          continue;
        }
        if (row.sourceId !== manifest.id) {
          pushError('OBJECT_SOURCE_MISMATCH', `${row.sourceId} != ${manifest.id}`);
          continue;
        }
        const capability = { type: definition.type, searchable: definition.searchable === true };
        if (definition.description !== undefined) capability.description = definition.description;
        if (definition.ref_syntax !== undefined) capability.refSyntax = definition.ref_syntax;
        if (definition.examples !== undefined) capability.examples = definition.examples;
        objectCapabilities.push({
          tool: 'object',
          sourceId: row.sourceId,
          capability,
        });
      }
    }
  }

  const searchCapabilities = [];
  if (Array.isArray(manifest.provides) && manifest.provides.includes('search')) {
    const engines = loaded.engines.filter((engine) => engine.pluginId === manifest.id);
    if (engines.length === 0) {
      pushError('SEARCH_EXPORT_MISSING', 'provides 含 search，但未注册引擎');
    } else {
      registryModule.setExternalEngineProviders(loaded.engines);
      for (const engine of engines) {
        const result = await capabilityTool.searchCapabilityCatalog({
          settings,
          secrets,
          tool: 'search',
          query: engine.id,
          match: 'exact',
          limit: 50,
        });
        const rows = result.structuredContent.results.filter(
          (row) => row.tool === 'search' && row.sourceId === engine.id,
        );
        if (rows.length === 0) {
          pushError('SEARCH_CATALOG_EMPTY', `正式能力目录未返回 ${engine.id} 的能力`);
          continue;
        }
        for (const row of rows) {
          searchCapabilities.push({
            tool: 'search',
            sourceId: row.sourceId,
            capability: row.capability,
          });
        }
      }
    }
  }

  const fetchCapabilities = [];
  if (Array.isArray(manifest.provides) && manifest.provides.includes('fetch')) {
    const providers = loaded.fetch.filter((provider) => provider.id === manifest.id);
    if (providers.length === 0) {
      pushError('FETCH_EXPORT_MISSING', 'provides 含 fetch，但未注册抓取实现');
    } else {
      const result = await capabilityTool.searchCapabilityCatalog({
        settings,
        secrets,
        tool: 'fetch',
        query: manifest.id,
        match: 'exact',
        limit: 50,
        fetchProviders: loaded.fetch,
      });
      const rows = result.structuredContent.results.filter(
        (row) => row.tool === 'fetch' && row.sourceId === manifest.id,
      );
      for (const provider of providers) {
        const declared = Array.isArray(provider.capabilities) ? provider.capabilities : [];
        if (rows.length !== declared.length) {
          pushError('FETCH_CATALOG_MISMATCH', `${rows.length}/${declared.length}`);
        }
        for (const capability of declared) {
          const clean = { name: capability.name };
          if (capability.description !== undefined) clean.description = capability.description;
          if (capability.aliases !== undefined) clean.aliases = capability.aliases;
          if (capability.examples !== undefined) clean.examples = capability.examples;
          fetchCapabilities.push({
            tool: 'fetch',
            sourceId: manifest.id,
            capability: clean,
          });
        }
      }
    }
  }

  out.manifest = {
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    ...(manifest.description !== undefined ? { description: manifest.description } : {}),
    provides: manifest.provides ?? [],
    services: manifest.services ?? [],
    objects: manifestObjects.map((item) => item.type),
  };
  out.capabilities = {
    objects: objectCapabilities,
    search: searchCapabilities,
    fetch: fetchCapabilities,
  };
  out.loaded = {
    fetch: loaded.fetch.map((item) => item.id),
    engines: loaded.engines.map((item) => item.id),
    objects: [...loaded.objects.keys()],
  };
  out.ok = out.errors.length === 0;
} catch (error) {
  pushError('PROBE_EXCEPTION', error?.stack ?? error?.message ?? error);
}

send();
process.exit(0);
