import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changes} from '../factory/maintain.mjs';

test('只检查已交付内容，原始 Registry 版本与 Git 提交分开比较，撤回优先',()=>{
  const a={id:'registry:a',adapterId:'aaa',revision:'1.2.3'};
  const b={id:'registry:b',adapterId:'bbb',revision:'1.1'};
  const progress=[{adapterId:'aaa',revision:'abcdef',state:'generated'}];
  assert.deepEqual(changes([a,b],progress,[{...a,version:a.revision},{...b,version:'2'}]),[]);
  const diff=changes([a],progress,[{...a,version:'1.3',status:'deleted'}]);
  assert.equal(diff[0].reason,'deleted');
  assert.equal(changes([a],progress,[{...a,version:'1.3'}])[0].reason,'version');
});
