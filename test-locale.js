'use strict';
const assert=require('node:assert/strict');
const {setLanguage}=require('./locale');
const {describe,clean,planSuffix}=require('./quota');
const {countdown}=require('./dashboard');
const en=require('./package.nls.json'),cn=require('./package.nls.zh-cn.json');
assert.deepEqual(Object.keys(en).sort(),Object.keys(cn).sort());
const pkg=require('./package.json');
for(const [,k] of JSON.stringify(pkg).matchAll(/"%([\w.]+)%"/g))assert.ok(en[k]&&cn[k],k);
const q={windows:[{left:42,mins:10080,reset:10000}],at:0};
const primary={usedPercent:100,windowDurationMins:43200,resetsAt:7200};
const result=clean({account:{planType:'pro'},rateLimits:{planType:'pro'},rateLimitsByLimitId:{codex:{primary,planType:'free',credits:{balance:'private'}}}},0);
assert.deepEqual(result,{at:0,windows:[{left:0,mins:43200,reset:7200000}],planType:'free'});
assert.equal(planSuffix(result),' · Free');
for(const planType of ['plus','pro','go','business','edu','prolite','promax']){
  assert.equal(clean({rateLimits:{planType,primary}}).planType,planType);
  assert.equal(clean({rateLimits:{planType},rateLimitsByLimitId:{codex:{primary}}}).planType,planType);
}
for(const planType of [null,'not-a-plan','unknown','constructor','__proto__','$(zap)',{},42]){
  assert.equal(planSuffix({planType}),'');
  assert.equal(clean({rateLimits:{primary,planType}}).planType,undefined);
}
assert.equal(planSuffix(q),'');
assert.equal(planSuffix(undefined),'');
for(const lang of ['en','zh-CN','en-GB','zh-cn','fr']){
  setLanguage(lang);
  const zh=lang.startsWith('zh');
  assert.match(describe(q,true,0),zh?/周 42%.*采样/:/Weekly 42%.*Checked/);
  const sample=clean({rateLimitsByLimitId:{codex:{primary:{usedPercent:100,windowDurationMins:43200,resetsAt:7200}}}},0);
  assert.equal(describe(sample,false,0),zh?'30 天 0%':'30d 0%');
  assert.match(describe(sample,true,0),zh?/30 天 0%.*重置/:/30d 0%.*resets/);
  assert.doesNotMatch(describe(sample,true,7200000),/0%/);
  for(const [mins,label] of [[300,'5h'],[1440,zh?'1 天':'1d'],[15,'15m'],[0,zh?'额度':'Usage']]){
    assert.equal(describe({windows:[{mins,left:8}]}),label+' 8%');
  }
  assert.equal(countdown(3600000),zh?'1时0分':'1h 0m');
  assert.match(describe(q,true,20000),zh?/待刷新/:/Refresh needed/);
}
console.log('PASS localized commands, fallback, timestamps, reset and countdown');