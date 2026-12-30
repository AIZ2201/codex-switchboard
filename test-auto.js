'use strict';
const assert=require('node:assert/strict');
const {choose,continuationOptions}=require('./automatic');
const usage=(left,planType='plus',mins=10080,reset=0)=>({at:Date.now(),planType,windows:[{left,mins,reset}]});
async function run(){
  // A manual choice is sticky below the threshold unless a fresh window has hit zero.
  for(const [reading,switches] of [[usage(1),false],[usage(0.4),false],[usage(0,'team',300),true],
      [usage(0),true],[usage(0,'pro',10080,Date.now()-1000),false],[undefined,false],
      [{...usage(0),at:Date.now()-3600000},false],[{...usage(84),windows:[...usage(84).windows,...usage(0,'plus',300).windows]},true]]){
    const calls=[];
    const result=await choose({slots:['A','B'],current:'B',prefs:{priority:['A','B'],strategy:'priority'},
      exhaustedOnly:true,valid:()=>true,read:async k=>{calls.push(k);return k==='B'?reading:usage(77)}});
    assert.deepEqual(calls,switches?['B','A']:['B']);
    assert.equal(result?.slot,switches?'A':undefined);
    if(switches){assert(result.eligible());reading.windows.forEach(w=>w.left=1);assert(!result.eligible())}
  }
  const request={approvalPolicy:'on-request',permissions:':read-only',model:'gpt-5'};
  assert.deepEqual(continuationOptions({...request,input:['private'],additionalContext:'secret'}),request);
  for(const unsafe of [{permissions:':danger-full-access'},{permissions:':unknown'},{approvalPolicy:'never'},
    {sandboxPolicy:{type:'dangerFullAccess'}},{outputSchema:{}},{collaborationMode:{}}])
    assert.equal(continuationOptions({...request,...unsafe}),undefined);
  let valid=true;
  const prefs={priority:['D','C','B'],strategy:'priority',thresholds:{fiveHour:{pro:50}}};
  const data={A:usage(11),B:usage(31),C:usage(5,'pro'),D:usage(3,'pro')};
  const reads=[];
  const input={slots:['A','B','C','D'],current:'A',prefs,valid:()=>valid,
    read:async k=>{reads.push(k);if(!data[k])throw Error('offline');return data[k]}};
  assert.equal(await choose(input),undefined);
  assert.deepEqual(reads,['A']);
  data.A=usage(10);
  const pick=await choose(input);
  assert.equal(pick.slot,'C'); // No five-hour period on this plan.
  assert.deepEqual(reads,['A','A','D','C']);
  assert(pick.eligible());valid=false;assert(!pick.eligible());valid=true;
  data.C.windows.push(...usage(40,'pro',300).windows);
  assert.equal((await choose(input)).slot,'B');
  data.A=usage(0,'team',300);data.D=usage(21);data.C=usage(14,'pro',10080,Date.now()+60000);
  for(const [strategy,winner] of Object.entries({priority:'D',lowest:'C',highest:'B',soonest:'C'})){
    prefs.strategy=strategy;
    assert.equal((await choose(input)).slot,winner);
  }
  data.C=usage(90,'pro',300,Date.now()-1);delete data.D;data.B=usage(0);
  assert((await choose(input)).unavailable);
  data.A=usage(90);data.B=usage(45);
  reads.length=0;
  assert.equal((await choose({...input,limited:true})).slot,'B');
  assert(!reads.includes('A')&&reads.includes('B'),'a quota failure must skip the exhausted account and verify the next one');
  reads.length=0;
  data.A=usage(0,'team',300);
  data.A.windows.push(...usage(84,'team').windows);
  assert.equal((await choose(input)).slot,'B');
  assert.equal(reads[0],'A','an initial or normal check still requires a current reading');
  delete data.A;
  await assert.rejects(choose(input),/offline/);
  assert.equal((await choose({...input,limited:true})).slot,'B');
  assert.equal(await choose({...input,limited:true,slots:['A','D','C']}).then(x=>x.unavailable),true);
  data.A=usage(0);
  assert.equal(await choose({...input,read:async k=>{if(k==='B')valid=false;return data[k]}}),undefined);
  console.log('PASS auto thresholds, actual periods, priority, four strategies, quota failures, stale/unavailable targets, cancellation');
}
run().catch(e=>{console.error(e);process.exitCode=1});
