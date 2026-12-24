'use strict';
const assert=require('node:assert/strict');
const {setLanguage}=require('./locale');
const {describe}=require('./quota');
const {countdown}=require('./dashboard');
const en=require('./package.nls.json'),cn=require('./package.nls.zh-cn.json');
assert.deepEqual(Object.keys(en).sort(),Object.keys(cn).sort());
const pkg=require('./package.json');
for(const [,k] of JSON.stringify(pkg).matchAll(/"%([\w.]+)%"/g))assert.ok(en[k]&&cn[k],k);
const q={windows:[{left:42,mins:10080,reset:10000}],at:0};
for(const lang of ['en','zh-CN','en-GB','zh-cn','fr']){
  setLanguage(lang);
  const zh=lang.startsWith('zh');
  assert.match(describe(q,true,0),zh?/周 42%.*采样/:/Weekly 42%.*Checked/);
  assert.equal(countdown(3600000),zh?'1时0分':'1h 0m');
  assert.match(describe(q,true,20000),zh?/待刷新/:/Refresh needed/);
}
console.log('PASS localized commands, fallback, timestamps, reset and countdown');