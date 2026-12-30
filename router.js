'use strict';
const {continuationOptions}=require('./automatic');
const cp=require('node:child_process'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const key=id=>JSON.stringify(id);
const handoffError=(message='busy')=>{throw Error(message)};
const protectedCalls=/^(account\/(?:login|logout|gatewayOAuth)|accountSession\/(?:add|switch)|config\/(?:value\/write|batchWrite))/;
const safeRead=/^(?:account\/(?:read|rateLimits\/read)|thread\/(?:read|list|loaded\/list|turns\/list|items\/list)|model\/list|config\/read|skills\/list)$/;
function lines(stream,fn,fail){
  let rest='';
  stream.setEncoding('utf8');
  stream.on('data',chunk=>{
    const parts=(rest+chunk).split('\n');
    rest=parts.pop();
    if(rest.length>64*1024*1024)return fail();
    for(const line of parts)if(line.trim())try{fn(JSON.parse(line))}catch{return fail()}
  });
}
// Windows treats Path and PATH as one variable. A spread env is a plain
// case-sensitive object, and Node keeps only the first spelling at spawn.
function serverEnv(source,cli,root,home,proxy){
  const env={...source};
  const paths=[];
  for(const name of Object.keys(env)){
    const k=name.toUpperCase();
    if(k==='PATH'&&env[name])paths.push(...env[name].split(path.delimiter));
    if(['PATH','OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN','SWITCHBOARD_NONCE','SWITCHBOARD_PIPE','CODEX_HOME','CODEX_SQLITE_HOME','NODE_TLS_REJECT_UNAUTHORIZED'].includes(k)||
       (proxy&&(k==='HTTP_PROXY'||k==='HTTPS_PROXY')))delete env[name];
  }
  const dirs=new Set();
  env.PATH=[...paths,path.dirname(cli)].filter(dir=>{
    const key=dir.trim().toLowerCase();
    if(!key||key==='undefined'||dirs.has(key))return false;
    dirs.add(key);return true;
  }).join(path.delimiter);
  if(proxy)env.HTTP_PROXY=env.HTTPS_PROXY=proxy;
  return {...env,CODEX_HOME:home,CODEX_SQLITE_HOME:root,NODE_TLS_REJECT_UNAUTHORIZED:'1'};
}
function spawnServer(cli,args,root,home,proxy,onMessage,onExit){
  const env=serverEnv(process.env,cli,root,home,proxy);
  const child=cp.spawn(cli,['-c','thread_unload_delay_secs=0',...args],{
    cwd:path.dirname(cli),env,windowsHide:true,stdio:['pipe','pipe','ignore']});
  child.on('error',onExit);child.on('exit',onExit);child.stdin.on('error',onExit);
  lines(child.stdout,onMessage,onExit);
  return {send:m=>child.stdin.write(JSON.stringify(m)+'\n'),close:()=>{
    child.stdin.end();
    setTimeout(()=>{if(child.exitCode===null)child.kill()},2500).unref();
  }};
}
class Backend{
  constructor(router,slot,home){
    this.router=router;this.slot=slot;this.home=home;
    this.pending=new Map();this.client=new Map();this.requests=new Set();
    this.options=new Map();this.observed=new Map();this.exhausted=new Set();this.running=new Set();this.threads=new Map();this.detaching=new Set();
    this.process=router.spawn(slot,home,m=>this.receive(m),()=>this.exit());
  }
  exit(){
    if(this.dead)return;
    this.dead=true;
    for(const job of this.pending.values())job.reject(Error('offline'));
    this.pending.clear();
    if(this.router.current===this)this.router.stop();
  }
  close(){if(!this.dead){this.process.close();this.exit()}}
  send(m){if(this.dead)handoffError('offline');this.process.send(m)}
  call(method,params){
    return new Promise((resolve,reject)=>{
      const id='sb-'+randomUUID();
      if(this.dead)return reject(Error('offline'));
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('timeout'))},12000);
      this.pending.set(id,{resolve:x=>{clearTimeout(timer);resolve(x)},reject:x=>{clearTimeout(timer);reject(x)}});
      try{this.send({id,method,params})}catch(err){clearTimeout(timer);this.pending.delete(id);reject(err)}
    });
  }
  forward(m){
    if(m.method&&m.id!=null)this.client.set(key(m.id),m.method);
    if(!m.method&&m.id!=null)this.requests.delete(key(m.id));
    this.send(m);
  }
  receive(m){
    if(this.dead)return;
    const d=m.params,r=this.router,internal=!m.method&&this.pending.get(m.id);
    if(internal){
      this.pending.delete(m.id);
      if(m.error)internal.reject(Error('rpc'));else internal.resolve(m.result);
      return;
    }
    if(!m.method){
      const method=this.client.get(key(m.id));
      this.client.delete(key(m.id));
      if(!method||this!==r.current)return;
      if(method==='initialize'&&!m.error)this.ready=true;
      if(/^thread\/(resume|start|fork)$/.test(method))this.track(m.result?.thread);
      if(method==='turn/start'&&m.result?.turn?.status==='inProgress')this.running.add(m.result.turn.id);
    }
    if(m.method==='thread/started')this.track(d.thread);
    // A quota failure leaves the thread in systemError even after turn/completed.
    // Track only the latest terminal result. A zero usage snapshot or an error
    // notification alone never authorizes moving a thread.
    let completed;
    if(m.method==='turn/started'){
      if(this===r.current&&!r.moving&&this.threads.has(d.threadId)&&d.turn.id){
        const continuation=this.continuing===d.threadId;
        this.continuing=undefined;
        this.observed.set(d.threadId,{id:d.turn.id,continuation,options:this.options.get(d.threadId)});
        this.options.delete(d.threadId);
        r.version++;r.activity++;
      }
      this.exhausted.delete(d.threadId);
      this.running.add(d.turn.id);
    }
    if(m.method==='turn/completed'){
      this.running.delete(d.turn.id);
      this.exhausted.delete(d.threadId);
      if(d.threadId&&d.turn.status==='failed'&&d.turn.error?.codexErrorInfo==='usageLimitExceeded')
        this.exhausted.add(d.threadId);
      const observed=this.observed.get(d.threadId);
      if(d.turn.id&&observed?.id===d.turn.id){
        this.observed.delete(d.threadId);
        const {options,continuation}=observed;
        const limited=this.exhausted.has(d.threadId);
        if(!r.moving&&(limited||d.turn.status==='completed'))
          completed={backend:this,version:r.version,thread:d.threadId,limited,options,continuation};
      }
    }
    if(m.method==='thread/status/changed'&&d.status?.type!=='systemError')this.exhausted.delete(d.threadId);
    if(m.method==='thread/closed'){
      this.options.delete(d.threadId);
      this.exhausted.delete(d.threadId);
      this.observed.delete(d.threadId);
      this.threads.delete(d.threadId);
      if(this.detaching.delete(d.threadId))return;
    }
    if(m.method==='thread/status/changed'&&this.detaching.has(d.threadId))return;
    if(m.method&&m.id!=null){
      if(this!==r.current||r.moving){
        this.send({id:m.id,error:{code:-32000,message:'Switchboard: inactive account'}});
        this.unsupported=true;
        return;
      }
      this.requests.add(key(m.id));
    }
    if(this===r.current&&!r.stopped){
      if(m.method==='account/updated'&&this.identity&&!r.moving)this.verifyIdentity();
      r.output(m);
      if(completed)r.onTurn?.(completed);
    }
  }
  track(t){if(t?.id&&!t.ephemeral)this.threads.set(t.id,{id:t.id,cwd:t.cwd})}
  idle(){
    return this.ready&&!this.dead&&!this.unsupported&&!this.checking&&!this.invalid&&!this.running.size&&!this.requests.size&&
      ![...this.client.values()].some(x=>!safeRead.test(x));
  }
  async verifyIdentity(){
    this.checking=true;
    try{await this.identify()}catch{this.invalid=true}
    finally{this.checking=false}
  }
  async identify(){
    const a=(await this.call('account/read',{refreshToken:false})).account;
    const sessions=await this.call('accountSession/list',{refreshWorkspaceMetadata:false});
    const active=sessions.sessions.filter(s=>s.isActive);
    const who=active[0]?.userId||a?.email;
    if(active.length!==1||!who||a?.type!=='chatgpt'||!active[0]?.sessionId)handoffError('identity');
    const id=JSON.stringify([who,active[0].sessionId,active[0].selectedWorkspaceAccountId]);
    if(this.identity&&this.identity!==id){this.invalid=true;handoffError('identity')}
    this.identity=id;this.who=who;this.plan=a.planType;
  }
  async loaded(){
    const list=await this.call('thread/loaded/list',{limit:100});
    if(!Array.isArray(list.data)||list.nextCursor)handoffError();
    return list.data;
  }
  async inspect(){
    if(!this.idle())handoffError();
    let ids=await this.loaded();
    let live=ids.filter(id=>this.threads.has(id));
    // A webview refresh can briefly leave an extra thread loaded. Only
    // proceed if the host removes it and one original thread remains.
    if(live.length>1){
      await pause(650);
      if(!this.idle())handoffError();
      ids=await this.loaded();
      if(ids.length!==1||!live.includes(ids[0])||!this.threads.has(ids[0]))handoffError('multiple');
      live=ids;
    }
    for(const id of ids){
      const {thread:t}=await this.call('thread/read',{threadId:id,includeTurns:false});
      if(t.status?.type==='active')handoffError();
      if(t.status?.type==='systemError'&&(!this.exhausted.has(id)||t.id!==id))handoffError('threadError');
      if(t.ephemeral)continue;
      if(!this.threads.has(id))handoffError();
      const {data}=await this.call('thread/queue/list',{threadId:id,limit:1});
      if(!Array.isArray(data)||data.length)handoffError('queued');
      const goal=await this.call('thread/goal/get',{threadId:id});
      if(goal.goal&&goal.goal.status!=='complete'&&goal.goal.status!=='completed')handoffError('goal');
      const bg=await this.call('thread/backgroundTerminals/list',{threadId:id});
      if(Object.values(bg).some(v=>Array.isArray(v)&&v.length))handoffError('terminal');
    }
    if(!this.idle()||live.some(id=>!this.threads.has(id)))handoffError();
    return live.map(id=>this.threads.get(id));
  }
  async release(thread){
    const id=thread.id;
    this.detaching.add(id);
    try{
      const r=await this.call('thread/unsubscribe',{threadId:id});
      if(r.status!=='unsubscribed')handoffError('detach');
      for(let n=0;n<50;n++){
        if(!(await this.loaded()).includes(id)){this.threads.delete(id);return}
        await pause(100);
      }
      handoffError('detach');
    }finally{this.detaching.delete(id)}
  }
  async resume(thread){
    const t=(await this.call('thread/resume',{threadId:thread.id,cwd:thread.cwd,excludeTurns:true})).thread;
    if(!t||t.id!==thread.id||t.ephemeral||t.status?.type==='active')handoffError('resume');
    this.track(t);
  }
}
class Router{
  constructor(options){
    Object.assign(this,options);
    this.version=0;this.activity=0;this.pool=new Map();this.stopped=false;this.moving=false;
    this.current=this.open(options.initial,options.home);
  }
  open(slot,home){
    const s=new Backend(this,slot,home);this.pool.set(slot,s);return s;
  }
  stop(){
    if(this.stopped)return;
    this.stopped=true;
    for(const s of this.pool.values())s.close();
    this.end();
  }
  input(m){
    if(this.stopped)return;
    if(['turn/start','turn/steer','turn/interrupt'].includes(m.method)){
      this.activity++;this.version++;
    }
    if(m.method==='initialize')this.init=m.params;
    if((this.current.invalid||this.current.checking)&&m.method&&!safeRead.test(m.method))return this.refuse(m,'Switchboard: account changed. Exit preview.');
    if(m.method&&protectedCalls.test(m.method))return this.refuse(m,'Manage sign-in and settings outside Switchboard preview.');
    if(this.moving&&m.method&&m.method!=='initialized'&&!safeRead.test(m.method))
      return this.refuse(m,'Switchboard is switching accounts. Please retry.');
    if(m.method?.startsWith('thread/realtime/')||m.method?.startsWith('command/exec'))this.current.unsupported=true;
    if(['thread/resume','thread/start','thread/fork'].includes(m.method))this.version++;
    if(m.method==='turn/start'&&this.wantsContinuation?.()&&this.current.threads.has(m.params?.threadId))
      this.current.options.set(m.params.threadId,continuationOptions(m.params));
    this.current.forward(m);
  }
  refuse(m,message){if(m.id!=null)this.output({id:m.id,error:{code:-32000,message}})}
  async candidate(slot,home){
    if(this.stopped||!this.init||slot===this.current.slot)handoffError();
    let next=this.pool.get(slot);
    try{
      if(!next||next.dead){
        next=this.open(slot,home);
        await next.call('initialize',this.init);
        next.send({method:'initialized'});next.ready=true;
      }
      await next.identify();
      return next;
    }catch(e){next?.close();throw e}
  }
  async change(slot,home,guard){
    const old=this.current;
    if(this.moving||this.stopped||!old.idle()||old.slot===slot||!this.init)handoffError();
    this.moving=true;
    let next,leaving,detached=false;
    try{
      const threads=await old.inspect();
      await old.identify();
      next=await this.candidate(slot,home);
      if(next.who===old.who)handoffError('identity');
      if(!next.idle()||(await next.loaded()).length)handoffError('busy');
      await this.check(old,next);
      if(!old.idle()||!next.idle()||this.stopped)handoffError();
      const confirmed=await old.inspect();
      if(confirmed.length!==threads.length||confirmed[0]?.id!==threads[0]?.id)handoffError('changed');
      if(guard&&!guard(confirmed))handoffError('changed');
      leaving=threads[0];
      if(leaving){
        await old.release(leaving);detached=true;
        await next.resume(leaving);
        await next.identify();
      }
      if(!old.idle()||!next.idle()||this.stopped)handoffError('changed');
      for(const [id] of old.client){
        this.output({id:JSON.parse(id),error:{code:-32000,message:'Switchboard: account changed, retry read.'}});
      }
      old.client.clear();
      this.current=next;
      this.output({method:'account/updated',params:{authMode:'chatgpt',planType:next.plan}});
      return next.slot;
    }catch(err){
      if(next&&next!==this.current)next.close();
      if(leaving){
        try{
          if(!detached||this.stopped)handoffError('detach');
          await old.resume(leaving);
          await old.identify();
        }catch{this.stop();handoffError('recovery')}
      }
      throw err;
    }finally{this.moving=false}
  }
}
module.exports={Router,spawnServer,lines,serverEnv};
