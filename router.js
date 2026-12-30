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
    this.pending=new Map();this.client=new Map();this.requests=new Map();
    this.queueEpoch=0;this.authEpoch=0;this.viewReads=0;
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
      // Only a reply to the client (never an internal probe) can confirm a reread.
      if(method==='account/read'&&!m.error&&this.identity&&this.email){
        const a=m.result?.account;
        if(a?.type==='chatgpt'&&a.email===this.email&&a.planType===this.plan)this.viewReads++;
      }
      if(/^thread\/(resume|start|fork)$/.test(method))this.track(m.result?.thread);
      if(method==='turn/start'&&m.result?.turn?.status==='inProgress')this.running.add(m.result.turn.id);
    }
    // A cancelled server request may never get a reply from the renderer.
    if(m.method==='serverRequest/resolved'&&d?.requestId!=null&&d.threadId&&
        this.requests.get(key(d.requestId))===d.threadId)this.requests.delete(key(d.requestId));
    if(m.method==='thread/queue/changed')this.queueEpoch++;
    if(m.method==='account/updated')this.authEpoch++;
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
      this.requests.set(key(m.id),d?.threadId);
    }
    if(this===r.current&&!r.stopped){
      if(m.method==='account/updated'&&this.identity&&!r.moving)this.verifyIdentity();
      r.output(m);
      if(completed)r.onTurn?.(completed);
    }
  }
  track(t){if(t?.id&&!t.ephemeral)this.threads.set(t.id,{id:t.id,cwd:t.cwd})}
  blocker(){
    if(this.dead||!this.ready)return 'offline';
    if(this.invalid)return 'identity';
    if(this.unsupported)return 'unsupported';
    if(this.checking)return 'checking';
    if(this.requests.size)return 'approval';
    if(this.running.size)return 'running';
    if([...this.client.values()].some(x=>!safeRead.test(x)))return 'pending';
  }
  idle(){return !this.blocker()}
  async verifyIdentity(){
    if(this.checking)return;
    this.checking=true;
    try{
      await this.identify(true);
    }catch{this.invalid=true}
    finally{this.checking=false}
  }
  async identify(allowRetry=!this.identity){
    // The first account/read can itself cause account/updated. Discard a
    // mixed snapshot and require a complete, quiet pair of reads. A handoff
    // with an established identity must still abort on any concurrent change.
    const attempts=allowRetry?3:1;
    for(let attempt=0;attempt<attempts;attempt++){
      const authStamp=this.authEpoch;
      if(attempt&&!this.identity&&this.router.recheck)await this.router.recheck(this);
      const a=(await this.call('account/read',{refreshToken:false})).account;
      const sessions=await this.call('accountSession/list',{refreshWorkspaceMetadata:false});
      if(authStamp!==this.authEpoch)continue;
      const active=sessions.sessions.filter(s=>s.isActive);
      const who=active[0]?.userId||a?.email;
      if(active.length!==1||!who||a?.type!=='chatgpt'||!active[0]?.sessionId)handoffError('identity');
      const id=JSON.stringify([who,active[0].sessionId,active[0].selectedWorkspaceAccountId]);
      if(this.identity&&this.identity!==id){this.invalid=true;handoffError('identity')}
      this.identity=id;this.who=who;this.plan=a.planType;this.email=a.email;
      return;
    }
    handoffError('changed');
  }
  async loaded(){
    const list=await this.call('thread/loaded/list',{limit:100});
    if(!Array.isArray(list.data)||list.nextCursor)handoffError();
    return list.data;
  }
  async inspect(allowLimitedGoal=false){
    if(!this.idle())handoffError();
    const stamp=this.queueEpoch;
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
    let paused;
    for(const id of ids){
      const {thread:t}=await this.call('thread/read',{threadId:id,includeTurns:false});
      if(t?.id!==id||!['active','idle','systemError'].includes(t.status?.type))handoffError('unknownStatus');
      if(t.status.type==='active')handoffError();
      if(t.status?.type==='systemError'&&(!this.exhausted.has(id)||t.id!==id))handoffError('threadError');
      if(t.ephemeral)continue;
      if(!this.threads.has(id))handoffError();
      const {data,nextCursor}=await this.call('thread/queue/list',{threadId:id,limit:1});
      if(!Array.isArray(data)||data.length||nextCursor)handoffError('queued');
      const goal=await this.call('thread/goal/get',{threadId:id});
      if(goal.goal?.status==='usageLimited'){
        if(!allowLimitedGoal||goal.goal.threadId!==id||!Number.isFinite(goal.goal.updatedAt))handoffError('goalLimited');
        paused=goal.goal.updatedAt;
      }else if(goal.goal!==null&&!['complete','completed'].includes(goal.goal?.status))handoffError('goal');
      const bg=await this.call('thread/backgroundTerminals/list',{threadId:id});
      if(Object.values(bg).some(v=>Array.isArray(v)&&v.length))handoffError('terminal');
    }
    if(stamp!==this.queueEpoch)handoffError('queued');
    if(!this.idle()||live.some(id=>!this.threads.has(id)))handoffError();
    return live.map(id=>({...this.threads.get(id),paused}));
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
    if(!t||t.id!==thread.id||t.ephemeral||!['idle','systemError'].includes(t.status?.type))handoffError('resume');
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
  // Warm only the transport. No quota requests, conversation or prompts.
  async prime(slot,home){
    if(this.stopped||!this.init||slot===this.current.slot)handoffError();
    let b=this.pool.get(slot);
    if(!b||b.dead){
      b=this.open(slot,home);
      b.starting=b.call('initialize',this.init).then(()=>{
        b.send({method:'initialized'});b.ready=true;
      }).catch(err=>{b.close();throw err});
    }
    if(b.home!==home)handoffError('identity');
    await b.starting;
    if(this.stopped||b.dead||!b.ready)handoffError('offline');
    return b;
  }
  async candidate(slot,home){
    if(this.stopped||!this.init||slot===this.current.slot)handoffError();
    const next=await this.prime(slot,home);
    try{
      await next.identify();
      return next;
    }catch(e){next?.close();throw e}
  }
  async change(slot,home,guard){
    const old=this.current;
    if(this.moving||this.stopped||!old.idle()||old.slot===slot||!this.init)handoffError();
    const oldAuth=old.authEpoch,oldQueue=old.queueEpoch;
    this.lastSwitch=undefined;
    this.moving=true;
    let next,leaving,detached=false;
    try{
      const threads=await old.inspect(true);
      next=await this.candidate(slot,home);
      const targetAuth=next.authEpoch,targetQueue=next.queueEpoch;
      await old.identify();
      const stable=()=>{
        if(old.queueEpoch!==oldQueue||next.queueEpoch!==targetQueue)handoffError('queued');
        if(old.authEpoch!==oldAuth||next.authEpoch!==targetAuth)handoffError('changed');
      };
      if(next.who===old.who)handoffError('identity');
      if(!next.idle()||(await next.loaded()).length)handoffError('busy');
      await this.check(old,next);
      if(!old.idle()||!next.idle()||this.stopped)handoffError();
      const confirmed=await old.inspect(true);
      if(confirmed.length!==threads.length||confirmed[0]?.id!==threads[0]?.id||confirmed[0]?.paused!==threads[0]?.paused)handoffError('changed');
      if(guard&&!guard(confirmed))handoffError('changed');
      stable();
      leaving=threads[0];
      const failed=!!leaving&&old.exhausted.has(leaving.id);
      if(leaving){
        await old.release(leaving);detached=true;
        stable();
        await next.resume(leaving);
        if(leaving.paused!=null){
          const {goal}=await next.call('thread/goal/get',{threadId:leaving.id});
          if(goal?.status!=='usageLimited'||goal.threadId!==leaving.id||goal.updatedAt!==leaving.paused)handoffError('goalLimited');
        }
        await next.identify();
      }
      stable();
      if(!old.idle()||!next.idle()||this.stopped||(guard&&!guard(confirmed)))handoffError('changed');
      for(const [id] of old.client){
        this.output({id:JSON.parse(id),error:{code:-32000,message:'Switchboard: account changed, retry read.'}});
      }
      old.client.clear();
      this.lastSwitch={thread:leaving?.id,limitedGoal:leaving?.paused!=null,failed,from:old.plan,to:next.plan,
        differentEmail:!!old.email&&!!next.email&&old.email!==next.email,
        reads:next.viewReads,epoch:next.authEpoch,queue:next.queueEpoch,activity:this.activity};
      this.current=next;
      this.onCommit?.();
      this.output({method:'account/updated',params:{authMode:'chatgpt',planType:next.plan}});
      return next.slot;
    }catch(err){
      if(next&&next===this.current){this.stop();handoffError('recovery')}
      if(next)next.close();
      if(leaving){
        try{
          if(!detached||this.stopped)handoffError('detach');
          await old.identify();
          await old.resume(leaving);
          await old.identify();
          if(!old.idle()||!(await old.loaded()).includes(leaving.id))handoffError('recovery');
          if(this.recheck)await this.recheck(old);
        }catch{this.stop();handoffError('recovery')}
      }
      if(!leaving&&old.authEpoch!==oldAuth&&!this.stopped){
        try{await old.identify()}catch{this.stop();handoffError('recovery')}
      }
      throw err;
    }finally{this.moving=false}
  }
}
module.exports={Router,spawnServer,lines,serverEnv};
