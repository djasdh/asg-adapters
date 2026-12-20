import test from 'node:test';
import assert from 'node:assert/strict';
import {decode} from '../factory/model.mjs';
import {splitFiles} from '../factory/generate.mjs';

test('合并流式文件并忽略思考、未知文件和越界路径',()=>{
  const stream=[['reasoning','错误'],['text','@@ gateway.'],['text','yaml\nsearch: {}\n@@ ../README.md\n不可写\n@@ README.md\n例子']];
  const stdout=stream.map(([type,text])=>JSON.stringify({type,part:{text}})).join('\n');
  assert.deepEqual(splitFiles(decode({status:0,stdout}).text),{'gateway.yaml':'search: {}\n','README.md':'例子\n'});
});

test('限流时记录暂停原因，不能提交半条输出',()=>{
  const stdout='{"type":"error","error":{"message":"HTTP 429"}}';
  assert.equal(decode({status:1,stdout}).reason,'quota');
});
