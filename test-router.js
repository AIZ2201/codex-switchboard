'use strict';
const assert=require('node:assert/strict');
const {Router,serverEnv}=require('./router');
const path=require('node:path');
const cli=path.resolve('cli','codex.exe'),bin=path.dirname(cli);
for(const spelling of ['Path','PATH','path']){
  const base={...process.env};
  for(const name of Object.keys(base))if(name.toUpperCase()==='PATH')delete base[name];
  const dirs=[path.dirname(process.execPath),path.resolve('tools with spaces'),path.resolve('测试')];
  const src={...base,[spelling]:dirs.join(path.delimiter),OpenAI_Api_Key:'mock',Switchboard_Nonce:'test'};
  const env=serverEnv(src,cli,'root','home',null);
  assert.deepEqual(Object.keys(env).filter(k=>k.toLowerCase()==='path'),['PATH']);
  assert.deepEqual(env.PATH.split(path.delimiter),[...dirs,bin]);
  assert(!env.Switchboard_Nonce&&!env.OpenAI_Api_Key);
  const seen=require('node:child_process').execFileSync('node',['-p','process.env.PATH'],{env,windowsHide:true,encoding:'utf8'});
  assert.equal(seen.trim(),env.PATH);
}
assert.equal(serverEnv({},cli,'root','home').PATH,bin);
assert.equal(serverEnv({Path:'one',PATH:'two'},cli,'root','home').PATH,['one','two',bin].join(path.delimiter));
console.log('PASS Windows Path casing, child executable lookup, spaces and Unicode');
const tick=()=>new Promise(r=>setImmediate(r));
function setup(opts={}){
  const output=[],writes=[],sessions={};
  const thread={id:'local',cwd:'work',status:{type:opts.status||'idle'}};
  const router=new Router({
    initial:'A',home:'a',output:x=>output.push(x),end(){},
    check:async()=>{if(opts.changed)throw Error('changed')},
    spawn(slot,home,receive){
      const s=sessions[slot]={receive,ids:new Set(),closed:false};
      return {close(){s.closed=true},send(m){
        writes.push([slot,m.method,m.id]);
        if(m.id==null||!m.method)return;
        const reply=result=>queueMicrotask(()=>receive({id:m.id,result}));
        switch(m.method){
          case 'initialize':return reply({});
          case 'account/read':return reply({account:{type:'chatgpt',email:slot+'@example.invalid',planType:'plus'}});
          case 'accountSession/list':return reply({sessions:[{isActive:true,userId:opts.duplicate?'x':slot,sessionId:slot}]});
          case 'thread/loaded/list':return reply({data:[...s.ids]});
          case 'thread/read':return reply({thread});
          case 'thread/queue/list':return reply({data:opts.queue?[{}]:[]});
          case 'thread/goal/get':return reply({goal:opts.goals?.[slot]??(opts.goal?{status:'active'}:null)});
          case 'thread/backgroundTerminals/list':return reply({terminals:opts.terminal?[{}]:[]});
          case 'thread/unsubscribe':
            s.ids.delete(m.params.threadId);
            receive({method:'thread/closed',params:{threadId:thread.id}});
            return reply({status:'unsubscribed'});
          case 'thread/resume':
            assert.deepEqual(m.params,{threadId:'local',cwd:'work',excludeTurns:true});
            if(opts.fail?.includes(slot))return queueMicrotask(()=>receive({id:m.id,error:{code:-1}}));
            s.ids.add(thread.id);return reply({thread});
          case 'turn/start':return reply({turn:{status:'inProgress',id:'run'}});
          case 'model/list':return;
          default:throw Error(m.method);
        }
      }};
    }
  });
  router.input({id:1,method:'initialize',params:{clientInfo:{name:'test'}}});
  router.input({method:'initialized'});
  sessions.A.ids.add(thread.id);
  sessions.A.receive({method:'thread/started',params:{thread}});
  return {r:router,output,writes,sessions};
}
async function run(){
  for(const slot of ['A','B']){
    const {r,sessions}=setup();await tick();
    const backend=slot==='A'?r.current:await r.prime('B','b');
    let reads=0,checks=0,lists=0;
    r.recheck=async b=>{assert.equal(b,backend);checks++};
    const call=backend.call.bind(backend);
    backend.call=async(method,params)=>{
      const result=await call(method,params);
      if(method==='account/read'&&++reads===1){
        sessions[slot].receive({method:'account/updated',params:{authMode:'chatgpt'}});
        result.account.email='discard@example.invalid';
      }
      if(method==='accountSession/list')lists++;
      return result;
    };
    if(slot==='A')await backend.identify();else await r.candidate('B','b');
    assert.equal(backend.email,slot+'@example.invalid');
    assert.deepEqual([reads,lists,checks],[2,2,1]);
    assert(backend.idle());r.stop();
  }
  for(const mode of ['storm','wrongSlot','newSession','handoff','burst']){
    const {r,sessions}=setup();await tick();
    const b=r.current,call=b.call.bind(b);
    if(!['storm','wrongSlot'].includes(mode))await b.identify();
    const original=b.identity;
    let count=0;
    const update=()=>sessions.A.receive({method:'account/updated',params:{}});
    b.call=async(method,params)=>{
      const result=await call(method,params);
      if(method==='accountSession/list'){
        count++;
        if(count===1||mode==='storm')update();
        if(mode==='newSession')result.sessions[0].sessionId='other';
      }
      return result;
    };
    if(mode==='wrongSlot')r.recheck=async()=>{throw Error('wrongslot')};
    if(mode==='newSession'||mode==='burst'){
      update();assert(b.checking);await tick();
      assert.equal(count,2);assert(!b.checking);
      assert.equal(!!b.invalid,mode==='newSession');
    }else{
      await assert.rejects(b.identify(),mode==='wrongSlot'?/wrongslot/:/changed/);
      assert.equal(count,mode==='storm'?3:1);
    }
    assert.equal(b.identity,original);r.stop();
  }
  console.log('PASS startup updates, bounded retries, slot verification, session mismatch and handoff guard');
  {
    const {r,sessions,writes}=setup();await tick();
    const events=[];
    r.onTurn=e=>events.push(e);
    const emit=(method,status,code,threadId='local')=>sessions.A.receive({method,params:{threadId,turn:{id:'test',status,error:{codexErrorInfo:code}}}});
    emit('turn/completed','completed');
    for(const [status,code] of [['interrupted'],['failed','serverError'],['completed'],['failed','usageLimitExceeded']]){
      emit('turn/started','inProgress');
      emit('turn/completed',status,code);
      emit('turn/completed',status,code);
    }
    emit('turn/started','inProgress',null,'ephemeral');emit('turn/completed','completed',null,'ephemeral');
    assert.deepEqual(events.map(e=>[e.thread,e.limited]),[['local',false],['local',true]]);
    r.current.continuing='local';
    emit('turn/started','inProgress');
    emit('turn/completed','failed','usageLimitExceeded');
    assert.equal(events.at(-1).continuation,true);
    const version=events.at(-1).version;
    await r.candidate('B','b');
    assert.equal(r.current.slot,'A');
    await assert.rejects(r.change('B','b',()=>false),/changed/);
    assert(!writes.some(x=>x[1]==='thread/unsubscribe'));
    assert.equal(r.current.slot,'A');
    r.input({method:'turn/start',id:87});
    assert.notEqual(r.version,version);
    r.stop();
    console.log('PASS only paired terminal events trigger auto, cancelled guard preserves the thread');
  }
  const {r,output,writes,sessions}=setup();
  await tick();
  r.input({method:'account/logout',id:7});
  assert(output.at(-1).error);
  r.input({method:'turn/start',id:8});await tick();
  await assert.rejects(r.change('B','b'),/busy/);
  sessions.A.receive({method:'turn/completed',params:{turn:{id:'run'}}});
  sessions.A.receive({id:4,method:'item/commandExecution/requestApproval',params:{}});
  await assert.rejects(r.change('B','b'),/busy/);
  r.input({id:4,result:{decision:'decline'}});
  r.input({method:'model/list',id:'stale'});
  const switching=r.change('B','b');
  r.input({method:'turn/start',id:9});
  assert(output.at(-1).error);
  await assert.rejects(r.change('B','b'),/busy/);
  assert.equal(await switching,'B');
  const n=output.length;
  sessions.A.receive({id:'stale',result:{old:true}});
  sessions.A.receive({method:'backgroundEvent',params:{}});
  assert.equal(output.length,n);
  assert.equal(output.filter(m=>m.id==='stale').length,1);
  assert(!output.some(m=>m.method==='thread/closed'));
  r.input({method:'turn/start',id:10});await tick();
  sessions.B.receive({method:'turn/completed',params:{turn:{id:'run'}}});
  assert.equal(await r.change('A','a'),'A');
  r.input({method:'turn/start',id:11});await tick();
  assert.deepEqual(writes.filter(x=>x[1]==='turn/start').map(x=>x[0]),['A','B','A']);
  assert.equal(writes.filter(x=>x[1]==='initialize').length,2);
  r.stop();
  for(const [flag,reason] of Object.entries({queue:/queued/,terminal:/terminal/,goal:/goal/,duplicate:/identity/,changed:/changed/})){
    const {r,writes}=setup({[flag]:true});await tick();
    await assert.rejects(r.change('B','b'),reason);
    assert(!writes.some(x=>x[1]==='thread/unsubscribe'));
    assert.equal(r.current.slot,'A');r.stop();
  }
  const many=setup();await tick();
  many.sessions.A.ids.add('extra');many.sessions.A.receive({method:'thread/started',params:{thread:{id:'extra'}}});
  await assert.rejects(many.r.change('B','b'),/multiple/);many.r.stop();
  for(const replace of [false,true]){
    const transient=setup();await tick();
    const a=transient.sessions.A;
    a.ids.add('warm');a.receive({method:'thread/started',params:{thread:{id:'warm'}}});
    const change=transient.r.change('B','b');await tick();
    a.ids.delete('warm');a.receive({method:'thread/closed',params:{threadId:'warm'}});
    if(replace){
      a.ids.delete('local');a.ids.add('replacement');
      a.receive({method:'thread/started',params:{thread:{id:'replacement'}}});
      await assert.rejects(change,/multiple/);
    }else assert.equal(await change,'B');
    transient.r.stop();
  }
  for(const variant of ['id','other','unanswered','resolved','second']){
    const {r,sessions}=setup();await tick();
    const emit=sessions.A.receive;
    const ask=id=>emit({method:'item/tool/requestUserInput',id,params:{threadId:'local'}});
    ask(0);if(variant==='second')ask(2);
    if(variant!=='unanswered')emit({method:'serverRequest/resolved',params:{
      requestId:variant==='id'?'0':0,threadId:variant==='other'?'other':'local'}});
    if(variant==='resolved')assert.equal(await r.change('B','b'),'B');
    else{assert.equal(r.current.blocker(),'approval');await assert.rejects(r.change('B','b'),/busy/)}
    r.stop();
  }
  const unknown=setup({status:'futureStatus'});await tick();
  await assert.rejects(unknown.r.change('B','b'),/unknownStatus/);unknown.r.stop();
  for(const method of ['thread/queue/changed','account/updated']){
    const {r,sessions,writes}=setup();await tick();
    const call=r.current.call.bind(r.current);let n=0;
    r.current.call=async(m,p)=>{
      const result=await call(m,p);
      if(m==='thread/goal/get'&&++n===2)sessions.A.receive({method,params:{threadId:'local'}});
      return result;
    };
    await assert.rejects(r.change('B','b'),/queued|changed/);
    assert(!writes.some(x=>x[1]==='thread/unsubscribe'));r.stop();
  }
  for(const method of ['thread/queue/changed','account/updated']){
    const {r,sessions,writes}=setup();await tick();
    const identify=r.current.identify.bind(r.current);
    r.current.identify=async()=>{
      sessions.B.receive({method,params:{threadId:'local'}});
      return identify();
    };
    await assert.rejects(r.change('B','b'),/queued|changed/);
    assert(!writes.some(x=>x[1]==='thread/unsubscribe'));r.stop();
  }
  const warm=setup();await tick();
  const [one,two]=await Promise.all([warm.r.prime('B','b'),warm.r.prime('B','b')]);
  assert.equal(one,two);
  assert.deepEqual(warm.writes.filter(x=>x[0]==='B').map(x=>x[1]),['initialize','initialized']);
  await warm.r.change('B','b');
  assert.equal(warm.r.current,one);assert.equal(one.viewReads,0);
  warm.r.input({id:45,method:'account/read'});await tick();assert.equal(one.viewReads,1);
  warm.r.stop();
  for(const status of ['active','paused','blocked','budgetLimited','unknown','usageLimited','changed']){
    const goal={status:status==='changed'?'usageLimited':status,threadId:'local',updatedAt:123};
    const {r,writes}=setup({goals:{A:goal,B:status==='changed'?{...goal,updatedAt:456}:goal}});await tick();
    if(status==='usageLimited'){
      assert.equal(await r.change('B','b'),'B');assert(r.lastSwitch.limitedGoal);
      await assert.rejects(r.current.inspect(),/goalLimited/);
    }else{
      await assert.rejects(r.change('B','b'),/goal/);assert.equal(r.current.slot,'A');
    }
    assert(!writes.some(x=>['turn/start','thread/goal/set'].includes(x[1])));r.stop();
  }
  console.log('PASS resolved requests, late events, prewarm reuse, UI reads and paused goal handoff');
  const failedQuota={method:'turn/completed',params:{threadId:'local',turn:{id:'limit',status:'failed',error:{codexErrorInfo:'usageLimitExceeded'}}}};
  for(const flag of ['ok','queue','goal','terminal','approval','running','other','unrelated','retry','errorOnly','noEvent']){
    const {r,sessions,writes}=setup({status:'systemError',[flag]:true});await tick();
    const notify=sessions.A.receive;
    if(flag==='errorOnly')notify({method:'error',params:{threadId:'local',willRetry:false,error:{codexErrorInfo:'usageLimitExceeded'}}});
    else if(flag==='other')notify({...failedQuota,params:{...failedQuota.params,threadId:'other'}});
    else if(flag==='unrelated')notify({method:'turn/completed',params:{threadId:'local',turn:{id:'limit',status:'failed',error:{codexErrorInfo:'serverError'}}}});
    else if(flag!=='noEvent')notify(failedQuota);
    if(flag==='approval')notify({method:'item/commandExecution/requestApproval',id:33,params:{}});
    if(flag==='running'||flag==='retry')notify({method:'turn/started',params:{threadId:'local',turn:{id:'later'}}});
    if(flag==='retry')notify({method:'turn/completed',params:{threadId:'local',turn:{id:'later',status:'failed'}}});
    if(flag==='ok')assert.equal(await r.change('B','b'),'B');
    else{
      const reason={queue:/queued/,goal:/goal/,terminal:/terminal/,approval:/busy/,running:/busy/}[flag]||/threadError/;
      await assert.rejects(r.change('B','b'),reason,flag);
      assert(!writes.some(x=>x[1]==='thread/unsubscribe'));
    }
    r.stop();
  }
  console.log('PASS quota failure handoff, unrelated errors, retry, approval and active work guards');
  const rollback=setup({fail:['B']});await tick();
  await assert.rejects(rollback.r.change('B','b'),/rpc/);
  assert(rollback.sessions.A.ids.has('local')&&rollback.sessions.B.closed);
  assert(rollback.r.current.idle());
  rollback.r.input({method:'turn/start',id:12});await tick();
  assert.deepEqual(rollback.writes.at(-1),['A','turn/start',12]);
  rollback.r.stop();
  const failed=setup({fail:['A','B']});await tick();
  await assert.rejects(failed.r.change('B','b'),/recovery/);
  assert(failed.r.stopped);
  console.log('PASS handoff, in-flight request isolation, busy guards, identity checks, rollback and fail-closed');
}
run().catch(e=>{console.error(e);process.exitCode=1});
