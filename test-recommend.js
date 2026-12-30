'use strict';
const assert=require('node:assert/strict');
const dashboard=require('./dashboard');
const {clean}=require('./quota');
require('./locale').setLanguage('zh-cn');
const now=Date.now();
const config={fiveHourPercent:{pro:70,plus:55},weeklyPercent:{pro:3,plus:10},otherPercent:{pro:2},strategy:'priority',priority:['C','B','A']};
const prefs=dashboard.settings({get:k=>config[k],inspect:k=>({globalValue:config[k]})});
function sample(plan,mins,left,reset=now+60000){
  return clean({rateLimits:{planType:plan,primary:{windowDurationMins:mins,usedPercent:100-left,resetsAt:reset/1000}}},now);
}
const row=q=>dashboard.summarize(['A'],()=>q,prefs,now)[0];
for(const mins of [10080,43200,undefined,301,60,0]){
  const r=row(sample('pro',mins,5));
  assert.equal(r.low,false);
  assert.doesNotMatch(r.desc,/5h/);
  assert.equal(row(sample('pro',mins,0)).exhausted,true);
}
const weeklyOnly=clean({rateLimitsByLimitId:{codex:{planType:'pro',primary:null,secondary:{windowDurationMins:10080,usedPercent:95}}}},now);
assert.equal(row(weeklyOnly).low,false);
assert.equal(row(weeklyOnly).left,5);
assert.equal(row(sample('free',43200,19)).low,true);
assert.equal(row(sample('plus',300,55)).low,true);
assert.equal(row(sample('pro',10080,3)).cause,'周 3%');
assert.equal(row(sample('pro',43200,3)).low,false);
assert.equal(row(sample('pro',300,70)).low,true);
assert.equal(row(sample('plus',300,56)).low,false);
assert.equal(row(sample('plus',10080,11)).low,false);
const both=sample('plus',10080,50);
both.windows.push(...sample('plus',300,20).windows);
assert.equal(row(both).cause,'5h 20%');
assert.equal(row({...both,windows:both.windows.slice().reverse()}).cause,'5h 20%');
assert.equal(row({...both,windows:[null]}).fresh,false);
assert.equal(row({...both,windows:[]}).low,false);
assert.equal(row(sample('pro',300,0,now)).low,false);
assert.notEqual(row(sample('pro',10080,3)).alertKey,row(sample('pro',10080,0)).alertKey);
assert.equal(row(sample('pro',10080,3)).alertKey,row(sample('pro',10080,2)).alertKey);
for(const [plan,expected] of [['free',20],['pro',3],['prolite',3],['promax',3],['plus',10],['unknown',10],['business',10]]){
  assert.equal(dashboard.threshold(plan,10080,{}),expected);
}
assert.equal(dashboard.threshold('pro',10080,{low:17}),17);
assert.equal(dashboard.threshold('pro',300,{...prefs,low:17}),70);
assert.equal(dashboard.threshold('pro',10080,{thresholds:{weekly:{pro:0}}}),0);
assert.equal(dashboard.settings({get:()=>0}).alerts,false);
const data={A:sample('pro',10080,35,now+10),B:sample('plus',10080,25,now+20),C:sample('plus',43200,60,now+30)};
const best=strategy=>dashboard.summarize(['A','B','C'],k=>data[k],{...prefs,strategy},now).find(r=>r.recommended)?.slot;
assert.equal(best('priority'),'C');assert.equal(best('highest'),'C');
assert.equal(best('lowest'),'B');assert.equal(best('soonest'),'A');
data.A.windows[0].reset=0;
assert.equal(best('soonest'),'B');
data.C.windows[0].left=25;
assert.equal(best('lowest'),'C');
data.B.windows.push({left:1,mins:300});
data.A.at-=3600000;data.C.windows[0].left=0;
for(const s of ['priority','highest','lowest','soonest'])assert.equal(best(s),undefined);
console.log('PASS actual periods, plan defaults, legacy settings, stale and zero usage, four strategies');

const vm=require('node:vm');
const source=require('node:fs').readFileSync('extension.js','utf8');
async function exercise(answer){
  const events=[],commands={},prompts=[],errors=[];
  const q={A:sample('pro',10080,3),B:sample('plus',300,60),C:sample('plus',10080,99)};
  q.C.at=0;
  const v={env:{language:'zh-cn'},StatusBarAlignment:{Right:1},extensions:{getExtension:()=>({extensionPath:'mock'})},
    workspace:{getConfiguration:()=>({get:k=>config[k],inspect:k=>({globalValue:config[k]})})},
    window:{state:{focused:true},createStatusBarItem:()=>({show(){}}),showErrorMessage:e=>errors.push(e),
      showWarningMessage:async(msg,...buttons)=>{
        prompts.push(msg);assert.match(msg,/周 [03]%/);assert.doesNotMatch(msg,/5h/);assert.match(buttons[0],/B.*重载/);
        if(answer==='planChanged')q.B.planType='free';
        if(answer==='expired')q.B.windows[0].left=0;
        return answer==='dismiss'?undefined:buttons[0];
      }},
    commands:{registerCommand(k,f){commands[k]=f},executeCommand(){}}
  };
  const mocks={vscode:v,'./inline':{start:()=>({id:'local',switchTo:async k=>events.push('pin '+k)}),inherit:async()=>[]},
    './quota':{...require('./quota'),query:async()=>q.A},
    './pinned':{prepare:async()=>{},layout:()=>({dir:'dir'})},
    'node:fs':{existsSync:()=>true,watchFile(){},readFileSync:f=>JSON.stringify(q[f.match(/([ABC])\.json$/)?.[1]]),
      promises:{writeFile:async()=>{},rename:async()=>{}}},
    'node:child_process':{execFile(_,args,opts,cb){
      const action=args[args.indexOf('-Action')+1];events.push(action);
      cb(null,action==='list'?'ABC|':action==='verify'?'B|':'A|');
    }}};
  const api={};
  vm.runInNewContext(source,{exports:api,process:{platform:'win32',env:{CODEX_HOME:'mock',SystemRoot:'mock'}},__dirname:'.',require:k=>mocks[k]||require(k)});
  await api.activate({subscriptions:[],globalState:{}});
  const settle=()=>new Promise(r=>setImmediate(r));await settle();
  assert.equal(prompts.length,1);
  assert.equal(events.includes('switch'),false);
  assert.equal(events.includes('pin B'),answer==='yes');
  assert.equal(errors.length,['expired','planChanged'].includes(answer)?1:0);
  if(answer==='dismiss'){
    await commands['codexGlobal.usage']();await settle();
    assert.equal(prompts.length,1);
    q.A.windows[0].left=0;
    await commands['codexGlobal.usage']();await settle();
    assert.equal(prompts.length,2);
    assert.match(prompts[1],/已用尽/);
  }
}
(async()=>{for(const a of ['yes','dismiss','expired','planChanged'])await exercise(a);
console.log('PASS explicit window confirmation, cancellation, changed target and escalation at zero');
})().catch(e=>{console.error(e);process.exitCode=1});
