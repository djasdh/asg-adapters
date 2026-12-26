import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkQuality } from '../factory/quality.mjs';

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'asg-quality-'));
  t.after(() => rm(cwd, {recursive:true, force:true}));
  await mkdir(join(cwd, 'adapter'));
  const id = 'demo-library';
  const sourceId = `gateway.search:${id}`;
  const object = { type:'book_v2', description:'按 ISBN 读取图书的作者和出版年份', aliases:['书籍','图书'],
    ref_syntax:`${id}@book_v2=<isbn>`, examples:[`${id}@book_v2=9787302000001`] };
  const node = { id:'read', kind:'object', type:object.type, ref:object.examples[0], examples:object.examples, dependsOn:[] };
  const search = { id:'find', kind:'search', type:object.type, query:'围城', sourceId, dependsOn:[] };
  const capability = { category:'general', requiresQuery:true, description:'按作者或标题检索图书目录',
    aliases:['查书'], examples:['围城'] };
  const write = (file, data) => writeFile(join(cwd, file), JSON.stringify(data));
  await write('task.json', {adapterId:id});
  return async ({definition, detail, engine, source = sourceId, includeSearch = true} = {}) => {
    await write('adapter/asg-extension.json', {id, objects:[{...object, ...definition}],
      provides:includeSearch ? ['search'] : [], search_engines:includeSearch ? [{id:sourceId}] : []});
    await write('business.dag.json', {nodes:[{...node, ...detail}, ...includeSearch ? [search] : []]});
    const rows = [{tool:'object', sourceId:id, capability:{type:object.type, searchable:false}}];
    if (includeSearch) rows.push({tool:'search', sourceId:source, capability:{...capability, ...engine}});
    return checkQuality(cwd, rows);
  };
}

test('checkQuality: 对象命名和每一个引用都要对应声明，允许仅含对象的适配器', async t => {
  const check = await fixture(t);
  await check({includeSearch:false});
  await check();
  const isbn = { kind:'node', node:'find', path:'results.0.ref', description:'从选中的搜索结果引用取得 ISBN' };
  await check({detail:{dependsOn:['find'], inputSources:{isbn}}});
  await assert.rejects(check({detail:{inputSources:{isbn}}}), /inputSources.isbn.*dependsOn/);
  await assert.rejects(check({detail:{inputSources:{isbn:{kind:'user'}}}}), /inputSources.isbn/);
  for (const type of ['Book', 'book-v2', 'book.v2', 'book__v2', '_book', 'book_', '1book']) {
    await assert.rejects(check({definition:{type}}), /objects\[0\].type/);
  }
  for (const ref of ['other@book_v2=1', 'demo-library@book=1', 'demo-library@book_v2=', 'demo-library@book_v2=  ']) {
    await assert.rejects(check({definition:{ref_syntax:ref}}), /objects\[0\].ref_syntax/);
    await assert.rejects(check({definition:{examples:['demo-library@book_v2=1', ref]}}), /objects\[0\].examples\[1\]/);
    await assert.rejects(check({detail:{ref}}), /nodes\[0\].*\.ref/);
    await assert.rejects(check({detail:{examples:[ref]}}), /nodes\[0\].*\.examples\[0\]/);
  }
});

test('checkQuality: 对象别名按 manifest，搜索能力逐项核实安装后的来源、业务描述、别名及示例', async t => {
  const check = await fixture(t);
  for (const field of ['aliases', 'examples']) {
    for (const invalid of [undefined, [], '图书', ['图书', '  '], [null]]) {
      await assert.rejects(check({definition:{[field]:invalid}}), new RegExp(`objects.*${field}`));
      await assert.rejects(check({engine:{[field]:invalid}}), new RegExp(`capabilities.search.*${field}`));
    }
  }
  for (const description of [undefined, '   ', 'TODO', 'book_v2', '获取数据', '根据 ID 查询对象详情']) {
    await assert.rejects(check({definition:{description}}), /objects.*description/);
  }
  for (const description of ['', '搜索', '通用网页搜索', 'general', 'Search results', '按关键词搜索']) {
    await assert.rejects(check({engine:{description}}), /capabilities.search.*description/);
  }
  await assert.rejects(check({source:'gateway.search:elsewhere'}), /capabilities.search.*未发现/);
});
