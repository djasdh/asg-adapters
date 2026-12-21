import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { findGatewayRoot, supportsIsolatedValidation, validatePackage } from '../factory/validation.mjs';
import { validationReport } from '../factory/check.mjs';
import { buildAdapterJson, buildIndexEntry } from '../factory/repository.mjs';
import { rebuild } from '../factory/rebuild.mjs';
import {
  evaluateVerification,
  packageIdentityForDirectory,
} from '../factory/verification-identity.mjs';

let gatewayRoot = null;
try {
  gatewayRoot = findGatewayRoot();
} catch {
  gatewayRoot = null;
}
const formalSkip = !gatewayRoot || !supportsIsolatedValidation();

function packageFiles(id, version = '0.1.0') {
  const source = `${id.replaceAll('-', '_')}_read`;
  const manifest = {
    id,
    name: `${id} 名称`,
    version,
    api_version: 2,
    entry: 'index.mjs',
    provides: [],
    services: ['mcp'],
    objects: [
      {
        type: 'item',
        description: '条目',
        ref_syntax: `${id}@item=<id>`,
        examples: [`${id}@item=1`],
        schema: { type: 'object' },
      },
    ],
  };
  const gateway = [
    'search:',
    '  sources:',
    `    ${source}:`,
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get_item',
    '      transport: {type: stdio, command: npx, args: ["-y", "demo@1.0.0"]}',
    'extensions:',
    `  ${id}:`,
    `    mcp_sources: [${source}]`,
    '',
  ].join('\n');
  return {
    'asg-extension.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'index.mjs': 'export async function resolve() { return { type: "item", data: {} }; }\n',
    'gateway.yaml': gateway,
    'README.md': `# ${id}\n`,
  };
}

function writeFiles(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
}

function validatedFixture(dir, id) {
  const validation = validatePackage(dir, id, { validateExistingAdapter: false });
  assert.equal(validation.ok, true, JSON.stringify(validation.errors));
  return {
    validation,
    report: validationReport(validation),
    packageSha256: validation.packageSha256,
    adapterText: validation.adapterText,
    adapter: validation.adapter,
  };
}

function writeAdapterPackage(root, id, version = '0.1.0') {
  const dir = join(root, 'adapters', id);
  writeFiles(dir, packageFiles(id, version));
  const fixture = validatedFixture(dir, id);
  writeFileSync(join(dir, 'adapter.json'), fixture.adapterText);
  return { dir, ...fixture };
}

function writeOutPackage(cwd, id, version = '0.1.0') {
  const dir = join(cwd, '.out', id);
  writeFiles(dir, packageFiles(id, version));
  const fixture = validatedFixture(dir, id);
  writeFileSync(join(dir, 'validation.json'), `${JSON.stringify(fixture.report, null, 2)}\n`);
  return { dir, ...fixture };
}

function indexEntry(id, pkg, status) {
  return buildIndexEntry({
    adapterId: id,
    platforms: ['demo'],
    domain: 'test',
    objects: ['item'],
    status,
    version: pkg.validation.manifest.version,
    name: pkg.validation.manifest.name,
    gatewayMin: '0.7.0',
    packageSha256: pkg.packageSha256,
    requires: pkg.validation.requires,
    capabilities: pkg.validation.capabilities,
  });
}

function writeCatalog(root, entries) {
  mkdirSync(join(root, 'catalog'), { recursive: true });
  writeFileSync(join(root, 'catalog', 'index.json'), `${JSON.stringify(entries, null, 2)}\n`);
}

function writeSeeds(root, ids) {
  mkdirSync(join(root, 'batches/001'), { recursive: true });
  writeFileSync(
    join(root, 'batches/001/seeds.jsonl'),
    ids.map((adapterId) => JSON.stringify({ adapterId })).join('\n'),
  );
}

function runPublish(cwd, ids, env = {}) {
  return execFileSync(process.execPath, [resolve('factory/publish.mjs')], {
    cwd,
    env: { ...process.env, TASKS: JSON.stringify(ids), ...env },
  });
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

test('验收身份仅信任完整 adapterId/version/packageSha256，旧索引同身份状态单独保留', () => {
  const identity = { id: 'demo', version: '0.2.0', packageSha256: 'a'.repeat(64) };
  const sameOld = { adapterId: 'demo', version: '0.2.0', packageSha256: identity.packageSha256, status: 'partial' };
  const changedOld = { adapterId: 'demo', version: '0.1.0', packageSha256: 'b'.repeat(64), status: 'passed' };
  const strong = {
    adapterId: 'demo',
    version: '0.2.0',
    packageSha256: identity.packageSha256,
    status: 'passed',
  };
  assert.deepEqual(
    evaluateVerification({ identity, report: strong, oldEntry: changedOld }),
    { status: 'passed', applicable: true },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { adapterId: 'demo', status: 'failed' },
      oldEntry: sameOld,
    }),
    { status: 'partial', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { adapterId: 'demo', status: 'passed' },
      oldEntry: undefined,
    }),
    { status: 'untested', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { ...strong, adapterId: 'other', status: 'failed' },
      oldEntry: sameOld,
    }),
    { status: 'partial', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { ...strong, version: '0.1.0' },
      oldEntry: changedOld,
    }),
    { status: 'untested', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { ...strong, packageSha256: 'c'.repeat(64), status: 'failed' },
      oldEntry: sameOld,
    }),
    { status: 'partial', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { gateway: '0.6.2', status: 'failed' },
      oldEntry: sameOld,
    }),
    { status: 'partial', applicable: false },
  );
  assert.deepEqual(
    evaluateVerification({
      identity,
      report: { gateway: '0.6.2', status: 'partial' },
      oldEntry: changedOld,
    }),
    { status: 'untested', applicable: false },
  );
});

test('新验收报告可记录与当前包一致的摘要身份', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'id-demo');
  const files = packageFiles('id-demo');
  writeFiles(dir, files);
  const manifest = JSON.parse(files['asg-extension.json']);
  const identity = packageIdentityForDirectory(dir, manifest);
  const built = buildAdapterJson({
    id: 'id-demo',
    version: '0.1.0',
    requires: { commands: ['npx'], credentials: [] },
    files: Object.fromEntries(
      Object.entries(files)
        .filter(([name]) => ['asg-extension.json', 'index.mjs', 'gateway.yaml'].includes(name))
        .map(([name, content]) => [name, Buffer.from(content)]),
    ),
  });
  assert.deepEqual(identity, { version: '0.1.0', packageSha256: built.packageSha256 });
});

test('VERIFY_ONLY 身份不符时拒绝污染报告与索引', { skip: formalSkip }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-verifyonly-bad-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  const pkg = writeAdapterPackage(cwd, 'beta');
  const oldEntry = indexEntry('beta', pkg, 'partial');
  writeCatalog(cwd, [oldEntry]);
  const oldReport = `${JSON.stringify({ adapterId: 'beta', status: 'partial', checks: [] }, null, 2)}\n`;
  writeFileSync(join(pkg.dir, 'verification.json'), oldReport);
  const out = writeOutPackage(cwd, 'beta');
  const oldProgress = `${JSON.stringify({ adapterId: 'beta', state: 'generated', verification: 'partial' })}\n`;
  writeFileSync(join(cwd, 'batches/001/progress.jsonl'), oldProgress);
  const oldIndex = readFileSync(join(cwd, 'catalog/index.json'), 'utf8');
  const validReport = {
    adapterId: 'beta',
    version: '0.1.0',
    packageSha256: pkg.packageSha256,
    status: 'passed',
    checks: [],
  };
  const cases = [
    { report: { ...validReport, packageSha256: '0'.repeat(64) }, mutate: () => {} },
    { report: { ...validReport, version: '9.9.9' }, mutate: () => {} },
    { report: { ...validReport, adapterId: 'other' }, mutate: () => {} },
    {
      report: { adapterId: 'beta', version: '0.1.0', status: 'passed', checks: [] },
      mutate: () => {},
    },
    {
      report: { adapterId: 'beta', packageSha256: pkg.packageSha256, status: 'passed', checks: [] },
      mutate: () => {},
    },
    {
      report: validReport,
      mutate: () => writeFileSync(join(out.dir, 'index.mjs'), 'export const changed = true;\n'),
    },
    {
      report: validReport,
      mutate: () => {
        const path = join(out.dir, 'validation.json');
        const report = readJson(path);
        report.files['index.mjs'] = '0'.repeat(64);
        writeFileSync(path, JSON.stringify(report));
      },
    },
    {
      report: validReport,
      mutate: () => rmSync(join(out.dir, 'validation.json')),
    },
  ];
  for (const item of cases) {
    writeFileSync(join(out.dir, 'verification.json'), JSON.stringify(item.report));
    item.mutate();
    assert.throws(() => runPublish(cwd, ['beta'], { VERIFY_ONLY: 'beta' }));
    assert.equal(readFileSync(join(pkg.dir, 'verification.json'), 'utf8'), oldReport);
    assert.equal(readFileSync(join(cwd, 'catalog/index.json'), 'utf8'), oldIndex);
    assert.equal(readFileSync(join(cwd, 'batches/001/progress.jsonl'), 'utf8'), oldProgress);
    writeFileSync(join(out.dir, 'index.mjs'), packageFiles('beta')['index.mjs']);
    writeFileSync(join(out.dir, 'validation.json'), `${JSON.stringify(out.report, null, 2)}\n`);
  }
  writeFileSync(join(out.dir, 'verification.json'), JSON.stringify(validReport));
  const badEntry = { ...oldEntry, packageSha256: '0'.repeat(64) };
  writeCatalog(cwd, [badEntry]);
  assert.throws(() => runPublish(cwd, ['beta'], { VERIFY_ONLY: 'beta' }));
  assert.equal(readFileSync(join(pkg.dir, 'verification.json'), 'utf8'), oldReport);
  assert.equal(
    readFileSync(join(cwd, 'catalog/index.json'), 'utf8'),
    `${JSON.stringify([badEntry], null, 2)}\n`,
  );
});

test('VERIFY_ONLY 身份一致时更新报告与索引', { skip: formalSkip }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-verifyonly-ok-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  const pkg = writeAdapterPackage(cwd, 'beta');
  writeCatalog(cwd, [indexEntry('beta', pkg, 'partial')]);
  writeFileSync(
    join(pkg.dir, 'verification.json'),
    `${JSON.stringify({ adapterId: 'beta', status: 'partial', checks: [] }, null, 2)}\n`,
  );
  const out = writeOutPackage(cwd, 'beta');
  const newReport = {
    adapterId: 'beta',
    version: '0.1.0',
    packageSha256: pkg.packageSha256,
    status: 'passed',
    checks: [{ kind: 'object-resolve', status: 'passed' }],
  };
  writeFileSync(join(out.dir, 'verification.json'), JSON.stringify(newReport));
  runPublish(cwd, ['beta'], { VERIFY_ONLY: 'beta' });
  const index = readJson(join(cwd, 'catalog/index.json'));
  assert.equal(index[0].status, 'passed');
  assert.deepEqual(readJson(join(cwd, 'adapters/beta/verification.json')), newReport);
  assert.match(
    readFileSync(join(cwd, 'batches/001/progress.jsonl'), 'utf8'),
    /"verification":"passed"/,
  );
});

test('发布不把旧版本验收赋给新包并保留旧报告', { skip: formalSkip }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-publish-stale-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  const oldPkg = writeAdapterPackage(cwd, 'beta', '0.1.0');
  const oldReport = `${JSON.stringify(
    {
      adapterId: 'beta',
      version: '0.1.0',
      files: oldPkg.adapter.files,
      packageSha256: oldPkg.packageSha256,
      status: 'passed',
      checks: [],
    },
    null,
    2,
  )}\n`;
  writeFileSync(join(oldPkg.dir, 'verification.json'), oldReport);
  writeCatalog(cwd, [indexEntry('beta', oldPkg, 'passed')]);
  const out = writeOutPackage(cwd, 'beta', '0.2.0');
  writeFileSync(join(out.dir, 'generation.json'), JSON.stringify({ adapterId: 'beta', revision: 'r2' }));
  writeFileSync(join(out.dir, 'verification.json'), oldReport);
  runPublish(cwd, ['beta']);
  const index = readJson(join(cwd, 'catalog/index.json'));
  assert.equal(index[0].version, '0.2.0');
  assert.equal(index[0].status, 'untested');
  assert.equal(index[0].packageSha256, out.packageSha256);
  assert.equal(readFileSync(join(cwd, 'adapters/beta/verification.json'), 'utf8'), oldReport);
  assert.equal(readJson(join(cwd, 'adapters/beta/adapter.json')).version, '0.2.0');
});

test('重建不跨 ID/版本继承验收并保留遗留同包状态', { skip: formalSkip }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-rebuild-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const changed = writeAdapterPackage(root, 'changed-demo', '0.1.0');
  const changedReport = `${JSON.stringify({ adapterId: 'changed-demo', status: 'passed', checks: [] }, null, 2)}\n`;
  writeFileSync(join(changed.dir, 'verification.json'), changedReport);
  const other = writeAdapterPackage(root, 'other-demo', '0.1.0');
  const otherReport = `${JSON.stringify({ adapterId: 'someone-else', status: 'passed', checks: [] }, null, 2)}\n`;
  writeFileSync(join(other.dir, 'verification.json'), otherReport);
  const legacy = writeAdapterPackage(root, 'legacy-bili', '0.1.0');
  const legacyReport = `${JSON.stringify(
    { gateway: '0.6.2', origin: '首次单源实验', status: 'partial', checks: [] },
    null,
    2,
  )}\n`;
  writeFileSync(join(legacy.dir, 'verification.json'), legacyReport);
  writeCatalog(root, [
    { adapterId: 'changed-demo', version: '0.0.9', packageSha256: '0'.repeat(64), status: 'passed' },
    {
      adapterId: 'other-demo',
      version: '0.1.0',
      packageSha256: other.packageSha256,
      status: 'partial',
    },
    {
      adapterId: 'legacy-bili',
      version: '0.1.0',
      packageSha256: legacy.packageSha256,
      status: 'partial',
    },
  ]);
  const report = await rebuild(root, { gatewayRoot, concurrency: 2 });
  assert.equal(report.published, 3);
  const index = new Map(readJson(join(root, 'catalog/index.json')).map((entry) => [entry.adapterId, entry]));
  assert.equal(index.get('changed-demo').status, 'untested');
  assert.equal(index.get('other-demo').status, 'partial');
  assert.equal(index.get('legacy-bili').status, 'partial');
  assert.equal(readFileSync(join(changed.dir, 'verification.json'), 'utf8'), changedReport);
  assert.equal(readFileSync(join(other.dir, 'verification.json'), 'utf8'), otherReport);
  assert.equal(readFileSync(join(legacy.dir, 'verification.json'), 'utf8'), legacyReport);
});

test('连续重建两次不会用无身份旧报告复活旧状态', { skip: formalSkip }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-rebuild-twice-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkg = writeAdapterPackage(root, 'revive-demo', '0.1.0');
  const staleReport = `${JSON.stringify({ adapterId: 'revive-demo', status: 'passed', checks: [] }, null, 2)}\n`;
  writeFileSync(join(pkg.dir, 'verification.json'), staleReport);
  writeCatalog(root, [
    { adapterId: 'revive-demo', version: '0.0.9', packageSha256: '0'.repeat(64), status: 'passed' },
  ]);
  const first = await rebuild(root, { gatewayRoot, concurrency: 1 });
  assert.equal(first.published, 1);
  assert.equal(readJson(join(root, 'catalog/index.json'))[0].status, 'untested');
  const second = await rebuild(root, { gatewayRoot, concurrency: 1 });
  assert.equal(second.published, 1);
  const entry = readJson(join(root, 'catalog/index.json'))[0];
  assert.equal(entry.status, 'untested');
  assert.equal(entry.version, '0.1.0');
  assert.equal(entry.packageSha256, pkg.packageSha256);
  assert.equal(readFileSync(join(pkg.dir, 'verification.json'), 'utf8'), staleReport);
});
