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
          case 'account/read':return reply({account:{type:'chatgpt',planType:'plus'}});
          case 'accountSession/list':return reply({sessions:[{isActive:true,userId:opts.duplicate?'x':slot,sessionId:slot}]});
          case 'thread/loaded/list':return reply({data:[...s.ids]});
          case 'thread/read':return reply({thread});
          case 'thread/queue/list':return reply({data:opts.queue?[{}]:[]});
          case 'thread/goal/get':return reply({goal:opts.goal?{status:'active'}:null});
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
