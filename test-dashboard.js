require('./locale').setLanguage('zh-cn');
'use strict';
const assert=require('node:assert/strict');
const {summarize,order,countdown}=require('./dashboard');
const now=Date.now(),slots=['A','B','C'];
const q=(left,week,age=0)=>({at:now-age*60000,windows:[
  {left,mins:300,reset:now+600000},{left:week,mins:10080,reset:now+86400000}]});
const samples={A:q(20,60),B:q(95,7),C:q(99,99,30)};
const rows=()=>summarize(slots,s=>samples[s],{low:10,minutes:5,priority:['C','B','A']},now);
const recommended=()=>rows().find(r=>r.recommended)?.slot;
assert.deepEqual(order(slots,['B','B','Z']),['B','A','C']);
assert.equal(recommended(),'A');
assert.match(rows().find(r=>r.slot==='A').desc,/最近重置 10分$/);
assert.ok(rows()[1].low);
samples.C=q(11,88);
assert.equal(recommended(),'C');
samples.C.windows[0].reset=now;
assert.equal(recommended(),'A');
delete samples.A;
assert.equal(recommended(),undefined);
assert.equal(countdown(3600000),'1时0分');
console.log('PASS priority, stale data, both limits, countdown');
let provider,command,chosen;
const v={EventEmitter:class{fire(){}},TreeItem:class{constructor(label){this.label=label;}},ThemeIcon:class{},
  window:{registerTreeDataProvider(id,p){provider=p;}},
  commands:{registerCommand(id,fn){command=fn;}}};
require('./dashboard').attach(v,{subscriptions:[]},()=>({rows:rows(),current:'B',independent:true}),(...args)=>{chosen=args.at(-1);})();
samples.B.planType='plus';
const items=provider.getChildren().map(r=>provider.getTreeItem(r));
assert.match(items[1].label,/账号 B · Plus · 独立使用中/);
assert.match(items[1].tooltip,/B · Plus/);
command(...items[0].command.arguments);
assert.equal(chosen,'C');
console.log('PASS dashboard labels and account actions');
