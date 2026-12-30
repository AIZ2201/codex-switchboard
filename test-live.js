'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {runtime,confirmSwitch,lookupResult,lookupMonitor,refreshViews,captureView,viewStatus,returnToView}=require('./live');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'switchboard-enable-'));
const original=process.env.LOCALAPPDATA;
process.env.LOCALAPPDATA=tmp;
const stub=path.resolve('Switchboard.exe');
const read=fs.readFileSync,copy=fs.copyFileSync;
fs.readFileSync=(f,...a)=>f===stub?Buffer.from('mock'):read(f,...a);
fs.copyFileSync=(f,d,flags)=>f===stub?fs.writeFileSync(d,'mock',{flag:'wx'}):copy(f,d,flags);
async function check(){
  for(const lang of ['zh-cn','en']){
    require('./locale').setLanguage(lang);
    const action=lang==='en'?'Switch account':'切换账号';
    for(const result of [undefined,'Switch','确认切换',action]){
      const win={showWarningMessage:async(title,options,...actions)=>{
        assert(title.includes('B'));assert(options.modal&&options.detail.includes('scope'));
        assert.deepEqual(actions,[action]);return result;
      }};
      assert.equal(await confirmSwitch(win,'B','scope'),result===action);
    }
  }
  console.log('PASS single switch action, cancel and obsolete action rejection');
  const {viewDecision,canKeepView,canRecoverView}=require('./live');
  const move={thread:'local',from:'plus',to:'plus',differentEmail:true,reads:1,epoch:0,activity:2};
  const ui={viewReads:2,authEpoch:0,idle:()=>true,threads:new Map([['local',{}]])};
  const state={current:ui,activity:2};
  const decide=(status='pending',focused=true)=>viewDecision(state,move,()=>status,()=>focused,()=>true,async()=>{});
  assert.equal(await decide(),'keep');
  assert.equal(await decide('mismatch'),'refresh');
  assert.equal(await decide('ok',false),'cancel');
  ui.viewReads=1;assert.equal(await decide('ok'),'refresh');
  state.lastSwitch=move;move.recoverUntil=500;move.queue=ui.queueEpoch=1;
  assert(canRecoverView(state,move,true,true,400));
  for(const args of [[true,true,501],[true,false,400],[false,true,400]])
    assert(!canRecoverView(state,move,...args));
  assert(!canRecoverView({...state,activity:3},move,true,true,400));
  assert(!canRecoverView(state,{...move},true,true,400));
  ui.queueEpoch++;assert(!canRecoverView(state,move,true,true,400));
  ui.queueEpoch--;ui.authEpoch++;assert(!canRecoverView(state,move,true,true,400));
  assert(canKeepView({...move,from:'pro',to:'pro'}));
  for(const diff of [{to:'pro'},{differentEmail:false},{from:'team',to:'team'},{thread:null}])
    assert(!canKeepView({...move,...diff}));
  console.log('PASS view eligibility, client read, stale lookup, account mismatch and focus loss');
  const miss='[chatgpt-account-lookup] completed authenticatedAccountPresent=false failureType=current_account_mismatch result=failed\n';
  const ok='[chatgpt-account-lookup] completed authenticatedAccountPresent=true result=succeeded\n';
  assert.equal(lookupResult('unrelated failureType=current_account_mismatch'),undefined);
  assert.equal(lookupResult(miss+ok),'ok');
  assert.equal(lookupResult(ok+miss),'mismatch');
  const folder=path.join(tmp,'openai.chatgpt'), file=path.join(folder,'Codex.log');
  fs.mkdirSync(folder);fs.writeFileSync(file,miss);
  const results=[],watch=lookupMonitor(path.join(tmp,'switchboard'),x=>results.push(x));
  const waitFor=async n=>{
    for(let i=0;i<50&&results.length<n;i++)await new Promise(r=>setTimeout(r,100));
    assert.equal(results.length,n);
  };
  try{
    watch.start();
    fs.appendFileSync(file,'unrelated\n'+ok);
    await waitFor(1);
    fs.appendFileSync(file,miss);
    await waitFor(2);
    fs.writeFileSync(file,ok);
    await waitFor(3);
    assert.deepEqual(results,['ok','mismatch','ok']);
  }finally{watch.dispose()}
  const id='01234567-abcd-7aaa-8234-fedcba987654',other=id.replace('01','02');
  const active=x=>'[extension-app-server-manager] thread_stream_view_activity_changed active=true conversationId='+x+' historyAttached=true\n';
  const ready='[startup][renderer] app routes mounted after 1989ms\n';
  const nav=[],fake={window:{state:{focused:true}},Uri:{from:x=>x},env:{uriScheme:'vscode',asExternalUri:async x=>({...x,query:'windowId=3'})}};
  const open=(...args)=>nav.push(args);
  const capture=()=>{fs.writeFileSync(file,ready+active(id));return captureView(file,id)};
  assert.equal(captureView(file,id),undefined);
  let view=capture();
  assert(!captureView(file,other)&&!captureView(file,'../../wrong'));
  assert.equal(viewStatus(view),'wait');
  fs.appendFileSync(file,ready.slice(0,14));
  assert.equal(viewStatus(view),'wait');
  fs.appendFileSync(file,ready.slice(14));
  await returnToView(fake,view,()=>true,open,async()=>{});
  assert.deepEqual(nav,[['vscode.open',{scheme:'vscode',authority:'openai.chatgpt',path:'/local/'+id,query:'windowId=3'}]]);
  for(const line of [active(other),active(id),miss,'Handling URI path=/local/'+other+'\n']){
    view=capture();fs.appendFileSync(file,ready);
    await returnToView(fake,view,()=>true,open,async()=>fs.appendFileSync(file,line));
  }
  view=capture();fs.appendFileSync(file,ready);
  await returnToView(fake,view,()=>false,open);
  fake.window.state.focused=false;
  await returnToView(fake,view,()=>true,open);
  fake.window.state.focused=true;fake.env.asExternalUri=async x=>x;
  await returnToView(fake,view,()=>true,open);
  assert.equal(nav.length,1);
  console.log('PASS scoped return, renderer readiness, user navigation, focus loss and identity mismatch');
  let idle=true;
  const calls=[],b={slot:'B',home:'b',idle:()=>idle,identify:async()=>{},inspect:async()=>{}};
  const router={current:b},sync=()=>refreshViews(router,async(...args)=>calls.push(args),command=>calls.push(command));
  await sync();
  assert.deepEqual(calls,[['verify','B','b'],'workbench.action.webview.reloadWebviewAction']);
  await assert.rejects(refreshViews(router,async()=>{},command=>calls.push(command),{beforeReload:()=>false}),/changed/);
  idle=false;await assert.rejects(sync(),/busy/);
  idle=true;b.inspect=async()=>{idle=false};await assert.rejects(sync(),/busy/);
  idle=true;b.inspect=async()=>{throw Error('queued')};await assert.rejects(sync(),/queued/);
  assert.equal(calls.filter(c=>typeof c==='string').length,1);
  console.log('PASS sidebar mismatch, recovery, log rotation, idle guards and refresh scope');
  const cmds={},saved=new Map(),events=[],errors=[];
  let accept=false,custom=null,refuse=false;
  const cfg={get:k=>k==='cliExecutable'?custom:false,update:async(k,x)=>{if(refuse)throw Error('denied');custom=x}};
  const v={extensions:{getExtension:()=>({})},workspace:{isTrusted:true,getConfiguration:()=>cfg},
    ConfigurationTarget:{Global:1},commands:{registerCommand:(k,f)=>{cmds[k]=f},executeCommand:k=>events.push(k)},
    window:{showErrorMessage:s=>errors.push(s),showWarningMessage:async(s,opt,answer)=>accept?answer:undefined}};
  const ctx={logUri:{fsPath:path.join(tmp,'window1','exthost','publisher')},storageUri:{},subscriptions:[],
    workspaceState:{get:k=>saved.get(k),update:async(k,x)=>saved.set(k,x)}};
  const run=k=>cmds['codexGlobal.'+k]();
  assert.equal(runtime(v,ctx,tmp,async k=>k==='status'?'B|':'AB|'),false);
  await run('liveEnable');assert.deepEqual(events,[]);assert.equal(custom,null);
  accept=true;custom='other.exe';
  await run('liveEnable');assert.equal(custom,'other.exe');assert.equal(errors.length,1);
  await run('liveReset');assert.equal(custom,'other.exe');
  custom=null;refuse=true;
  await run('liveEnable');assert.equal(saved.get('switchboard.live.1'),undefined);assert.equal(errors.length,2);
  refuse=false;await run('liveEnable');
  assert.equal(saved.get('switchboard.live.1').slot,'B');
  assert.equal(custom,path.join(tmp,'CodexWindowAccounts','Switchboard-010.exe'));
  assert.equal(events.at(-1),'workbench.action.reloadWindow');
  await run('liveReset');assert.equal(custom,undefined);
  console.log('PASS preview consent, custom CLI protection, failed setup cleanup, enable and restore');
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  fs.readFileSync=read;fs.copyFileSync=copy;
  if(original===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=original;
  fs.rmSync(tmp,{recursive:true,force:true});
});
