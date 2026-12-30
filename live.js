'use strict';
const automatic=require('./automatic');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),crypto=require('node:crypto');
const {Router,spawnServer,lines}=require('./router');
const {t}=require('./locale'),pin=require('./pinned'),inline=require('./inline');
const quota=require('./quota'),dashboard=require('./dashboard');
const executable=()=>path.join(process.env.LOCALAPPDATA,'CodexWindowAccounts','Switchboard-010.exe');
const own=value=>typeof value==='string'&&!!value&&path.resolve(value).toLowerCase()===executable().toLowerCase();
const pref='switchboard.live.1';
const marker=slotDir=>path.join(slotDir,'switchboard-'+process.pid+'.window');
// Only use explicit lookup results as UI diagnostics. They do not prove which
// account sent a turn. Never store, display or forward the source log lines.
function lookupResult(chunk){
  let result;
  for(const line of chunk.split(/\r?\n/)){
    if(!line.includes('[chatgpt-account-lookup]'))continue;
    if(line.includes('failureType=current_account_mismatch'))result='mismatch';
    else if(line.includes('authenticatedAccountPresent=true')&&line.includes('result=succeeded'))result='ok';
  }
  return result;
}
function lookupMonitor(dir,report){
  const file=path.join(dir,'..','openai.chatgpt','Codex.log');
  let offset=0,watching=false,rest='';
  function read(){
    let fd;
    try{
      fd=fs.openSync(file,'r');
      const size=fs.fstatSync(fd).size;
      if(size<offset){offset=0;rest=''}
      if(size-offset>65536){offset=size-65536;rest=''}
      if(size===offset)return;
      const buf=Buffer.alloc(size-offset);
      const count=fs.readSync(fd,buf,0,buf.length,offset);
      offset+=count;
      const text=rest+buf.toString('utf8',0,count),end=text.lastIndexOf('\n')+1;
      rest=text.slice(end).slice(-512);
      const outcome=lookupResult(text.slice(0,end));
      if(outcome)report(outcome);
    }catch{/* Logs may be disabled or rotating. */}
    finally{if(fd!==undefined)fs.closeSync(fd)}
  }
  return {
    start(){
      rest='';
      try{offset=fs.statSync(file).size}catch{offset=0}
      if(!watching){fs.watchFile(file,{persistent:false,interval:1500},read);watching=true}
    },
    poll:read,
    dispose(){if(watching)fs.unwatchFile(file,read);watching=false}
  };
}
const activity=/\[extension-app-server-manager\] thread_stream_view_activity_changed active=(true|false) conversationId=(\S+)/;
const localId=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
// Navigation is best effort. Never guess by title, history order or workspace.
function captureView(file,id){
  if(typeof id!=='string'||!localId.test(id))return;
  const fd=fs.openSync(file,'r');
  try{
    const offset=fs.fstatSync(fd).size;
    const buf=Buffer.alloc(Math.min(offset,128*1024));
    const n=fs.readSync(fd,buf,0,buf.length,offset-buf.length);
    let active;
    for(const line of buf.toString('utf8',0,n).split('\n')){
      if(line.includes('Activating Codex extension')||line.includes('[startup][renderer] app routes mounted'))active=undefined;
      const match=line.match(activity);
      if(match)active=match[1]==='true'?match[2]:undefined;
    }
    if(active===id)return {file,id,offset,rest:'',ready:false};
  }finally{fs.closeSync(fd)}
}
function viewStatus(view){
  const fd=fs.openSync(view.file,'r');
  try{
    const bytes=fs.fstatSync(fd).size-view.offset;
    if(bytes<0||bytes>65536)return 'skip';
    if(bytes){
      const buf=Buffer.alloc(bytes);
      const n=fs.readSync(fd,buf,0,bytes,view.offset);
      view.offset+=n;
      const lines=(view.rest+buf.toString('utf8',0,n)).split('\n');
      view.rest=lines.pop().slice(-512);
      for(const line of lines){
        const match=line.match(activity);
        if(match?.[1]==='true'||line.includes('Handling URI path=')||line.includes('Activating Codex extension')||
          line.includes('failureType=current_account_mismatch'))return 'skip';
        if(line.includes('[startup][renderer] app routes mounted'))view.ready=true;
      }
    }
    return view.ready?'ready':'wait';
  }finally{fs.closeSync(fd)}
}
async function returnToView(v,view,stillCurrent,run,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  const valid=()=>stillCurrent()&&v.window.state.focused;
  if(!view||!valid())return;
  const route='/local/'+view.id;
  const scheme=v.env.uriScheme;
  if(!['vscode','vscode-insiders'].includes(scheme))return;
  const uri=await v.env.asExternalUri(v.Uri.from({scheme,authority:'openai.chatgpt',path:route}));
  if(uri.scheme!==scheme||uri.authority!=='openai.chatgpt'||uri.path!==route||uri.fragment||!/^windowId=\d+$/.test(uri.query))return;
  const deadline=Date.now()+15000;
  while(valid()&&Date.now()<deadline){
    const status=viewStatus(view);
    if(status==='skip')return;
    if(status==='ready'){
      await delay(180);
      if(valid()&&viewStatus(view)==='ready'){await run('vscode.open',uri);return true}
      return;
    }
    await delay(150);
  }
}
async function refreshViews(router,store,run,restore){
  const b=router.current;
  if(router.stopped||router.moving||!b.idle())throw Error('busy');
  await b.identify();
  await store('verify',b.slot,b.home);
  const threads=await b.inspect(true);
  if(router.stopped||router.moving||router.current!==b||!b.idle())throw Error('busy');
  let view;
  try{
    if(restore&&threads?.length===1)view=captureView(restore.file,threads[0].id);
  }catch{/* No usable activity record. Refresh without navigation. */}
  if(restore?.beforeReload&&!restore.beforeReload(view))throw Error('changed');
  await run('workbench.action.webview.reloadWebviewAction');
  if(view){
    // A fresh activity event takes precedence, including manual navigation.
    const current=()=>!router.stopped&&!router.moving&&router.current===b&&!b.dead&&!b.invalid&&!b.unsupported&&
      !b.running.size&&!b.requests.size&&restore.valid();
    try{return await returnToView(restore.v,view,current,run)}catch{/* Leave the chat list open. */}
  }
}
async function confirmSwitch(win,label,scope){
  const action=t('Switch account','切换账号');
  const title=t('Switch this window to ','将当前窗口切换到 ')+label+t('?','？');
  const detail=t('The next message may share conversation history and project context with this account. Check the workspace and permissions before sending.','下一条消息可能将对话历史和项目上下文发送给该账号。发送前请核对工作区和权限。');
  return await win.showWarningMessage(title,{modal:true,detail:detail+'\n\n'+scope},action)===action;
}
function switchReason(code){
  return ({
    approval:t('Waiting for an approval or a reply','等待批准或用户回复'),
    running:t('Finish all tasks in this window first.','本窗口仍有任务正在运行，请先等待任务结束。'),
    pending:t('Codex is processing another request','Codex 正在处理其他请求'),
    checking:t('Account verification in progress','正在核验账号'),
    identity:t('Could not verify the selected account','无法核对所选账号身份'),
    queued:t('Queue changed or messages are waiting','队列已变化或存在排队消息'),
    goal:t('A goal is unfinished. Check its status in Codex.','持续任务尚未结束，请先在 Codex 检查目标状态。'),
    goalLimited:t('Quota paused a goal. Check the goal in Codex before resuming.','持续任务因额度暂停，请在 Codex 中核对目标后手动恢复。'),
    terminal:t('Background command running','仍有后台命令在运行'),
    multiple:t('Several conversations are loaded','加载了多条对话'),
    threadError:t('Cannot confirm that the failed turn stopped','无法确认异常任务是否停止'),
    unknownStatus:t('Unrecognized conversation state','无法识别当前对话状态'),
    changed:t('Account or conversation changed during the check','检查期间账号或对话发生了变化'),
    unsupported:t('Exit live mode to change accounts for this session','当前会话需要退出免重载模式才能换号'),
    busy:t('Codex is busy or its state changed','Codex 正忙或会话状态已变化')
  })[code];
}
// The account event alone cannot prove that the client queried the new backend.
// Require a fresh client account/read and a stable foreground chat. The host
// does not always perform a separate sidebar lookup when the plan is unchanged.
function canKeepView(move){
  return !!move?.thread&&move.differentEmail&&move.from===move.to&&['plus','pro'].includes(move.to);
}
async function viewDecision(router,move,status,focused,visible,delay=ms=>new Promise(r=>setTimeout(r,ms))){
  if(!canKeepView(move))return 'refresh';
  const b=router.current;
  for(let n=0;n<=12;n++){
    if(router.current!==b||router.stopped||router.activity!==move.activity||!focused()||
       !b.threads.has(move.thread)||!visible())return 'cancel';
    if(status()==='mismatch'||b.authEpoch!==move.epoch)return 'refresh';
    if(n>=3&&b.viewReads>move.reads&&b.idle()&&b.threads.size===1)return 'keep';
    if(n<12)await delay(75);
  }
  return 'refresh';
}
function canRecoverView(router,move,focused,visible,now=Date.now()){
  const b=router.current;
  return !!move&&router.lastSwitch===move&&now<=move.recoverUntil&&focused&&visible&&
    !router.stopped&&!router.moving&&router.activity===move.activity&&b.idle()&&
    b.authEpoch===move.epoch&&b.queueEpoch===move.queue&&b.threads.size===1&&b.threads.has(move.thread);
}
function runtime(v,ctx,root,store){
  const win=v.window, run=(cmd,...args)=>v.commands.executeCommand(cmd,...args);
  const register=(name,fn)=>ctx.subscriptions.push(v.commands.registerCommand('codexGlobal.'+name,
    (...args)=>Promise.resolve().then(()=>fn(...args)).catch(e=>win.showErrorMessage('Switchboard · '+e.message))));
  const cfg=()=>v.workspace.getConfiguration('chatgpt');
  const id=inline.windowId(ctx,root),record=ctx.workspaceState?.get(pref);
  const isLive=id&&record?.id===id&&/^[A-Z]$/.test(record.slot);
  const ext=v.extensions.getExtension('openai.chatgpt');
  const getCli=()=>path.join(ext.extensionPath,'bin','windows-x86_64','codex.exe');
  let router,connected=false,disposed=false,stopped=false,working=false;
  const update=value=>cfg().update('cliExecutable',value,v.ConfigurationTarget.Global);
  const leave=async reset=>{
    const value=cfg().get('cliExecutable');
    if(!isLive&&(!reset||!own(value)))return;
    if(isLive&&router&&!stopped&&(router.moving||router.current.running.size||router.current.requests.size))
      return win.showInformationMessage(t('Finish all tasks and approvals first.','请先结束任务和待批准操作。'));
    const ok=t('Reload this window','重载当前窗口');
    if(await win.showWarningMessage(reset?t('Reset the preview launcher for this VS Code installation?','恢复 VS Code 默认启动设置？'):t('Return to the global login?','退出免重载模式并恢复全局账号？'),
       {modal:true,detail:t('Finish your tasks first. Other open windows are not reloaded.','请先结束任务。其他已打开的窗口不会被重载。')},ok)!==ok)return;
    if(reset&&own(value))await update(undefined);
    if(isLive)await ctx.workspaceState.update(pref,undefined);
    await run('workbench.action.reloadWindow');
  };
  register('liveReset',()=>leave(true));
  register('liveEnable',async()=>{
    if(isLive)return run('codexGlobal.liveSwitch');
    const value=cfg().get('cliExecutable');
    if(!id||!ext||!v.workspace.isTrusted||process.arch!=='x64'||cfg().get('runCodexInWindowsSubsystemForLinux')||(value&&!own(value)))
      throw Error(t('Use a trusted local Windows x64 project with the default Codex CLI.','请在受信任的本地 Windows x64 项目中使用默认 Codex CLI。'));
    if(ctx.workspaceState.get('inline.v1')?.id===id)throw Error(t('First return this window to the global login.','请先让本窗口恢复跟随全局账号。'));
    const before=await store('status'),slot=before[0];
    if((await store('list')).split('|')[0].length<2)throw Error(t('Add another account first.','请先添加另一个账号。'));
    const ok=t('Enable and reload once','启用并重载一次');
    if(await win.showWarningMessage(t('Enable experimental switching in this window?','为当前窗口启用实验性免重载切换？'),{modal:true,
      detail:t('Finish all tasks. Sets the application-wide Codex development CLI path. The launcher forwards other windows to the bundled CLI. This window uses independent sign-ins and shared local history. Reset before uninstalling.','请先结束任务。将修改应用级 Codex 开发用 CLI 路径。其他窗口由启动器转交官方 CLI，本窗口使用独立登录并共享本地对话。卸载前请运行「恢复默认 CLI」。')},ok)!==ok)return;
    const dest=executable(),src=path.join(__dirname,'Switchboard.exe');
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    if(fs.lstatSync(path.dirname(dest)).isSymbolicLink())throw Error('Unexpected launcher folder');
    if(!fs.existsSync(dest))fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
    if(fs.lstatSync(dest).isSymbolicLink()||!fs.readFileSync(dest).equals(fs.readFileSync(src)))throw Error(t('Launcher mismatch. Reset the preview first.','启动器版本不匹配，请先恢复默认 CLI。'));
    if(before!==await store('status'))throw Error(t('Global account changed. Try again.','全局账号已改变，请重试。'));
    await run('workbench.action.closeAuxiliaryBar');
    await ctx.workspaceState.update(pref,{id,slot});
    try{if(!value)await update(dest)}
    catch(e){await ctx.workspaceState.update(pref,undefined);throw e}
    try{await run('workbench.action.reloadWindow')}
    catch(e){
      if(e.name==='Canceled'||e.message==='Canceled')return;
      await ctx.workspaceState.update(pref,undefined);
      if(!value&&own(cfg().get('cliExecutable')))await update(undefined);
      throw e;
    }
  });
  if(!isLive)return false;
  const bar=win.createStatusBarItem(v.StatusBarAlignment.Right,101);
  let slot=record.slot,slots=[];
  const marked=new Set(),timers=new Map();
  const get=k=>{try{return JSON.parse(fs.readFileSync(path.join(root,'codex-switch-usage-'+k+'.json'),'utf8'))}catch{}};
  const rows=()=>dashboard.summarize(slots,get,dashboard.settings(v.workspace.getConfiguration('codexGlobal')));
  let redraw=()=>{},notice,sidebar='initial';
  const syncLabel=t('Sync Codex sidebar account','同步 Codex 侧栏账号');
  const scope=t('May refresh all webviews, including other extensions. Save drafts first. Switchboard will try to reopen the current local conversation.','可能刷新本窗口的所有网页视图，包括其他扩展。请先保存草稿。刷新后会尝试自动返回当前本地对话。');
  const monitor=lookupMonitor(ctx.logUri.fsPath,result=>{
    if(stopped||disposed||result===sidebar)return;
    sidebar=result;render();
    if(result!=='mismatch')return;
    const expected=router.current;
    // A lookup may finish after the client has read the new account. Retry only
    // once, while the same conversation is idle and still in the foreground.
    const move=router.lastSwitch;
    if(move?.recoverUntil){
      let view;
      try{view=captureView(viewFile,move.thread)}catch{}
      if(!working&&!checking&&canRecoverView(router,move,win.state.focused,!!view)){
        working=true;sidebar='pending';monitor.start();render();
        void sync(current=>current?.id===move.thread&&sidebar!=='mismatch'&&
          canRecoverView(router,move,win.state.focused,true)).finally(()=>{
            delete move.recoverUntil;
            working=false;
            if(!disposed&&!stopped)render();
          });
        return;
      }
      delete move.recoverUntil;
    }
    win.showWarningMessage(t('Codex reported an account mismatch. Check the sidebar before sending more messages.','Codex 报告账号不一致，请先核对侧栏账号再发送消息。'),syncLabel).then(action=>{
      if(action===syncLabel&&!stopped&&!working&&router.current===expected&&sidebar==='mismatch')change(null,true);
    }).catch(()=>{});
  });
  ctx.subscriptions.push(monitor);
  async function sync(beforeReload){
    let lostFocus=!win.state.focused;
    const focus=win.onDidChangeWindowState(state=>{if(!state.focused)lostFocus=true});
    try{
      return await refreshViews(router,store,run,{
        v,file:path.join(ctx.logUri.fsPath,'..','openai.chatgpt','Codex.log'),
        beforeReload:view=>!lostFocus&&!disposed&&!stopped&&(!beforeReload||beforeReload(view)),
        valid:()=>!lostFocus&&!disposed&&!stopped&&sidebar!=='mismatch'
      });
    }
    catch{if(beforeReload)sidebar='mismatch';win.showWarningMessage(t('Current account ','当前账号 ')+slot+t('. Views could not refresh. When idle, select “Sync Codex sidebar account” before sending.','。视图刷新失败，请在空闲时选择「同步 Codex 侧栏账号」，核对后再发送消息。'))}
    finally{focus.dispose()}
  }
  function alertLow(){
    if(auto)return;
    const prefs=dashboard.settings(v.workspace.getConfiguration('codexGlobal'));
    const all=rows(),now=all.find(x=>x.slot===slot);
    if(!prefs.alerts||!now?.low){notice=undefined;return}
    const best=dashboard.recommend(all,prefs.strategy,slot);
    const key=now.alertKey+'|'+(best?.slot||'');
    if(notice===key)return;
    notice=key;
    const label=t('Choose account','选择账号');
    win.showWarningMessage(dashboard.warning(now,best,false),label).then(action=>{
      if(action===label&&!stopped&&!working&&slot===now.slot&&notice===key)change();
    }).catch(()=>{});
  }
  function render(){
    const q=get(slot);
    bar.text=stopped?t('$(warning) Codex · Exit preview','$(warning) Codex · 退出实验模式'):
      auto&&phase?'$(sync~spin) Codex · '+slot+' · '+phase:
      !connected||working?t('$(sync~spin) Codex · Connecting','$(sync~spin) Codex · 连接中'):
      '$(arrow-swap) Codex · '+(auto?t('Auto ','自动 '):t('Live ','免重载 '))+slot+quota.planSuffix(q)+(q?' · '+quota.describe(q):'');
    bar.tooltip=rows().map(x=>x.label+' · '+x.detail).join('\n')+t('\nCtrl+Alt+Shift+G · Switch this window','\nCtrl+Alt+Shift+G · 仅切换本窗口');
    if(auto)bar.tooltip+='\n'+t('Auto switching · ','自动切换 · ')+[...auto.homes.keys()].join(' ↔ ');
    if(auto&&(phase||lastResult))bar.tooltip+='\n'+(phase||lastResult);
    if(!stopped&&sidebar==='mismatch')bar.text='$(warning) '+bar.text+t(' · Check sidebar',' · 核对侧栏');
    if(!stopped&&sidebar==='read')bar.tooltip+='\n'+t('Codex read the new account. Check the sidebar before sending.','Codex 已读取新账号，发送前请核对侧栏。');
    if(!stopped&&(sidebar==='pending'||sidebar==='mismatch'))
      bar.tooltip+='\n'+t('The sidebar may still show the previous account. Choose “Sync Codex sidebar account” to refresh it.','侧栏可能仍显示上个账号。可在此菜单选择「同步 Codex 侧栏账号」。');
    bar.command=stopped?'codexGlobal.follow':'codexGlobal.liveSwitch';bar.show();redraw();
  }
  const pipe='sb-'+crypto.randomBytes(24).toString('hex'),nonce=crypto.randomBytes(32).toString('hex');
  let conn;
  function clearEnv(){
    if(process.env.SWITCHBOARD_PIPE===pipe){delete process.env.SWITCHBOARD_PIPE;delete process.env.SWITCHBOARD_NONCE}
  }
  const server=net.createServer(accept);
  function stop(){
    if(stopped)return;
    stopped=true;clearTimeout(guard);server.close();conn?.destroy();router?.stop();
    if(!disposed){
      render();
      win.showErrorMessage(t('Switchboard could not confirm the connection. Do not send messages. Exit preview or retry after reloading.','无法确认免重载连接，请暂勿发送消息。可退出实验模式或重载重试。'),t('Exit preview','退出实验模式')).then(x=>{if(x)leave(false)});
    }
  }
  const guard=setTimeout(()=>{if(!connected)stop()},40000);
  ctx.subscriptions.push(bar,{dispose(){
    disposed=true;clearEnv();clearTimeout(guard);stop();
    for(const [file,timer] of timers){fs.unwatchFile(file);clearTimeout(timer)}
    for(const dir of marked)try{fs.unlinkSync(marker(dir))}catch{}
  }});
  async function prepare(k){
    if(!slots.includes(k))throw Error('Unknown account');
    const dir=pin.layout(root,k).dir;
    if(!marked.has(dir)){
      await pin.prepare(root,dir);
      const kept=await inline.inherit(root,dir);
      if(kept.includes('config.toml'))throw Error(t('Independent configuration differs. Use the regular switch.','独立配置存在本地改动，请使用常规切换。'));
      if(disposed)throw Error('closed');
      fs.writeFileSync(marker(dir),'',{flag:'wx'});marked.add(dir);
    }
    await store('reuse',k);await store('verify',k,dir);
    if(stopped||disposed)throw Error('closed');
    const file=path.join(dir,'auth.json');
    if(!timers.has(file)){
      timers.set(file,null);
      fs.watchFile(file,{interval:1800,persistent:false},(cur,prev)=>{
        if(disposed||stopped)return;
        if(!cur.nlink)return stop();
        clearTimeout(timers.get(file));
        async function sync(attempt){
          if(stopped||disposed)return;
          try{await store('sync',k)}
          catch(e){
            if(e.code==='locked'&&attempt<3)timers.set(file,setTimeout(()=>sync(attempt+1),1300));
            else if(!stopped){
              if(router?.pool.get(k))router.pool.get(k).invalid=true;
              win.showWarningMessage(t('Could not verify account ','无法核对账号 ')+k+t('. Finish any active task and exit preview.','。请在任务结束后退出实验模式。'));
            }
          }
        }
        timers.set(file,setTimeout(()=>sync(0),800));
      });
    }
    return dir;
  }
  let auto,waiting,checking=false;
  const viewFile=path.join(ctx.logUri.fsPath,'..','openai.chatgpt','Codex.log');
  const autoLabel=()=>auto?t('Disable auto switching','关闭自动切换'):
    t('Enable auto switching…','开启自动切换…');
  function cancelPending(){
    clearTimeout(waiting);waiting=undefined;pending=undefined;phase='';lastResult='';
    if(router){router.version++;router.activity++}
  }
  let warmTimer,warmBackend;
  function releaseWarm(){
    clearTimeout(warmTimer);
    if(warmBackend&&warmBackend!==router?.current&&!router?.moving&&!checking&&!warmBackend.threads.size)warmBackend.close();
    warmBackend=undefined;
  }
  function scheduleWarm(){
    clearTimeout(warmTimer);
    const approved=auto;
    if(!approved||disposed||stopped)return;
    warmTimer=setTimeout(async()=>{
      const cfg=v.workspace.getConfiguration('codexGlobal');
      if(approved!==auto||disposed||stopped||!win.state.focused||!cfg.get('prewarm',true))return;
      if(working||checking)return;
      const order=dashboard.order([...approved.homes.keys()].sort(),cfg.get('priority'));
      const k=order.find(x=>x!==slot);
      if(!k||(router.pool.has(k)&&!router.pool.get(k).dead))return;
      try{
        const b=await router.prime(k,approved.homes.get(k));
        if(b===router.current||router.moving||checking||working)return;
        if(auto!==approved||stopped||disposed){if(!b.threads.size)b.close();return}
        releaseWarm();warmBackend=b;
      }catch{/* The regular candidate check will retry on demand. */}
    },350);
  }
  function disable(){
    auto=undefined;releaseWarm();cancelPending();render();
  }
  async function configure(items){
    if(auto)return disable();
    if(!items.length)return win.showInformationMessage(t('Add another account first.','请先添加另一个账号。'));
    const revision=await store('status');
    const selected=await win.showQuickPick(items,{canPickMany:true,
      title:t('Allow auto switching with ','允许与当前账号自动互切 · ')+slot,
      placeHolder:t('Choose trusted accounts for this project. The current account is included.','勾选可访问本项目的账号，当前账号已包含在内。')});
    if(!selected?.length)return;
    const keys=[slot,...selected.map(x=>x.slot)];
    const mode=preference();
    const enable=mode==='send'?t('Enable and allow sending “继续”','仅本次开启并允许发送「继续」'):t('Enable for this session','仅本次开启');
    const detail=t('Check quota now and after turns. After a manual switch, only 0% triggers another switch. Low or exhausted accounts may switch without further confirmation. Your next message may share conversation history and project context with the selected account.',
      '立即检查当前额度，此后每轮结束再检查。手动换号后仅在确认剩余 0% 时再次切换。额度较低或用尽时本窗口将自动切换，无需再次确认。下次发送消息时，对话历史和项目上下文可能会发送给选中的账号。')+'\n'+
      (mode==='send'?t('After a confirmed quota interruption, send “继续” once using the prior turn’s permissions. This can share history, run tools and consume quota.','因额度中断后将使用原任务权限自动发送一次「继续」，可能共享对话历史、执行工具并消耗新账号额度。'):
      mode==='ask'?t('Ask before sending “继续” after a quota interruption.','因额度中断后，先询问是否发送「继续」。'):
      t('No messages will be sent automatically.','不会自动发送消息。'));
    if(await win.showWarningMessage(t('Auto switch in this window · ','本窗口自动切换 · ')+keys.join(' ↔ '),
      {modal:true,detail:detail+'\n\n'+scope+(v.workspace.getConfiguration('codexGlobal').get('prewarm',true)?
        t(' One approved standby backend may start early.',' 将提前启动一个已授权的备用账号后台。'):'')},enable)!==enable||stopped||disposed)return;
    const homes=new Map();
    for(const k of keys)homes.set(k,await prepare(k));
    if(revision!==await store('status'))throw Error('changed');
    if(!stopped&&!disposed){auto={homes,continuation:mode};notice=undefined;return true}
  }
  const preference=()=>v.workspace.getConfiguration('codexGlobal').get('autoContinue','off');
  async function followUp(event,approved,visible,backend,serial){
    const mode=approved.continuation;
    const valid=()=>!disposed&&!stopped&&win.state.focused&&auto===approved&&preference()===mode&&
      router.current===backend&&router.activity===serial&&!router.moving&&sidebar!=='mismatch';
    if(!valid()||!event.limited||!['ask','send'].includes(mode))return;
    const skip=t('Check the conversation and continue manually.','请核对原对话后手动继续。');
    try{
      if(!event.options)throw Error('settings');
      for(let i=0;i<30&&valid()&&(sidebar!=='ok'||!visible()||!backend.idle());i++)
        await new Promise(r=>setTimeout(r,250));
      if(!valid())return;
      if(sidebar!=='ok'||!visible()||!backend.idle())throw Error('view');
      if(mode==='ask'){
        const action=t('Send “继续”','发送「继续」');
        if(await win.showInformationMessage(t('Continue the interrupted conversation on ','是否在新账号上继续中断的对话？账号 ')+backend.slot,action)!==action)return;
      }
      if(!valid()||!visible())return;
      const version=router.version;
      await backend.identify();
      await store('verify',backend.slot,backend.home);
      const threads=await backend.inspect();
      if(!valid()||router.version!==version||!backend.idle()||sidebar!=='ok'||!visible()||threads.length!==1||threads[0].id!==event.thread)return;
      backend.continuing=event.thread;
      await backend.call('turn/start',{...event.options,threadId:event.thread,input:[{type:'text',text:'继续',text_elements:[]}]});
    }catch{if(valid())win.showWarningMessage('Switchboard · '+skip)}
    finally{if(backend.continuing===event.thread)backend.continuing=undefined}
  }
  // Keep at most one decision. Re-check the original thread and login before releasing it.
  let pending,phase='',lastResult='';
  const checkingLabel=t('Checking quota','检查额度');
  const focusLabel=t('Waiting for focus','等待窗口回到前台');
  const busyLabel=t('Waiting for idle','等待空闲');
  function finish(job,reason){
    if(job!==pending)return;
    pending=undefined;clearTimeout(waiting);phase='';
    lastResult=reason;
    if(!disposed){render();scheduleWarm()}
  }
  function schedule(job,delay,label){
    if(job!==pending||stopped||disposed)return;
    clearTimeout(waiting);phase=label;render();
    waiting=setTimeout(()=>evaluate(job),delay);
  }
  function onTurn(event){
    if(!auto||stopped||disposed||event.continuation)return;
    clearTimeout(waiting);
    pending={...event,approved:auto,expires:Date.now()+120000,retries:0};
    schedule(pending,event.initial?0:event.limited?250:1200,checkingLabel);
  }
  function checkNow(manual=false){
    const backend=router.current;
    // Explicit enable/recheck can also switch an empty sidebar, but never sends a message.
    const ids=[...backend.threads.keys()];
    if(ids.length>1){
      lastResult=t('Several conversations loaded','加载了多条对话');
      win.showInformationMessage('Switchboard · '+lastResult);
      return;
    }
    onTurn({backend,thread:ids[0],version:router.version,initial:true,limited:false,manual,activity:router.activity});
  }
  const unchanged=job=>pending===job&&!stopped&&!disposed&&auto===job.approved&&
    router.current===job.backend&&(router.version===job.version||
      // Refreshing views may resume the same thread. Never follow a new turn or a different thread.
      job.manual&&router.activity===job.activity&&job.thread&&job.backend.threads.size===1&&job.backend.threads.has(job.thread))&&Date.now()<job.expires;
  function reschedule(job){
    if(!unchanged(job))return finish(job,t('Expired or conversation changed','检查超时或对话已变化'));
    if(!win.state.focused){
      job.deferred=true;
      return schedule(job,Math.max(1,job.expires-Date.now()),focusLabel);
    }
    if(checking)return schedule(job,350,checkingLabel);
    const why=switchReason(job.backend.blocker())||job.waitReason||busyLabel;
    if(++job.retries<=12)return schedule(job,500,why);
    finish(job,why+t('. Choose Check now to retry.','。可选择「立即检查并切换」重试。'));
    if(!stopped&&!disposed)win.showWarningMessage('Switchboard · '+lastResult);
  }
  async function evaluate(job){
    if(!unchanged(job)||!win.state.focused||working||checking||!job.backend.idle())return reschedule(job);
    const {thread,backend,limited,approved}=job;
    const valid=()=>unchanged(job)&&sidebar!=='mismatch'&&win.state.focused&&!job.paused;
    const visible=()=>{
      if(!thread)return job.initial&&!backend.threads.size;
      try{return !!captureView(viewFile,thread)}catch{return false}
    };
    if(sidebar==='mismatch')return finish(job,t('Verify the sidebar account first','请先核对侧栏账号'));
    if(!visible()){
      job.waitReason=t('Waiting for the original conversation','等待原对话显示');
      return reschedule(job);
    }
    job.waitReason=undefined;
    checking=true;job.paused=false;
    let switching=false,retry=false;
    const opened=new Set();
    try{
      phase=checkingLabel;render();
      const prefs=dashboard.settings(v.workspace.getConfiguration('codexGlobal'));
      const result=await automatic.choose({slots:[...approved.homes.keys()].sort(),current:slot,limited,exhaustedOnly:job.manual,prefs,valid,
        read:async k=>{
          if(k!==slot){phase=t('Checking account ','检查备用账号 ')+k;render()}
          if(!router.pool.get(k)?.ready||router.pool.get(k).dead)opened.add(k);
          const b=k===slot?backend:await router.candidate(k,approved.homes.get(k));
          if(!valid()||!b.idle())throw Error('busy');
          if(b!==backend&&(b.who===backend.who||(await b.loaded()).length))throw Error('busy');
          return await readUsage(b,valid);
        }});
      if(!valid()||working||!backend.idle()||!visible()){retry=true;return}
      if(!result)return finish(job,job.manual?t('Exhaustion not confirmed. Keeping this account.','未确认额度用尽，保留所选账号。'):t('No low allowance confirmed','未检测到低额度'));
      if(result.unavailable){
        finish(job,t('No selected account has verified quota above its threshold. Staying on ','所选账号中没有额度已核实且高于阈值的账号，保留当前账号 ')+slot);
        win.showWarningMessage('Switchboard · '+lastResult);
        return;
      }
      switching=working=true;phase=t('Switching to ','切换至 ')+result.slot;render();
      const serial=router.activity;
      const reopened=await commit(result.slot,approved.homes.get(result.slot),threads=>
        (thread?threads.length===1&&threads[0].id===thread:job.initial&&!threads.length)&&result.eligible()&&visible(),limited);
      finish(job,t('Auto switched to ','已自动切换到 ')+slot);
      if(router.lastSwitch?.limitedGoal){
        lastResult+=t(' · Goal paused. Review it in Codex before resuming.',' · 持续任务保持暂停，请在 Codex 核对后手动恢复。');
      }else if(reopened&&!job.deferred&&!stopped&&!disposed&&limited&&approved.continuation!=='off')
        void followUp(job,approved,visible,router.current,serial);
      if(!stopped&&!disposed)win.showInformationMessage('Switchboard · '+lastResult);
    }catch(e){
      if(!valid()||(!switching&&e.message==='busy')){retry=true;return}
      const reason=switchReason(e.message==='busy'?(backend.blocker()||'busy'):e.message);
      finish(job,t('Auto switch skipped · ','已跳过自动切换 · ')+(reason||t('Check usage and sign-in','请核对额度和登录状态')));
      win.showWarningMessage('Switchboard · '+lastResult);
    }finally{
      for(const k of opened){
        const b=router.pool.get(k);
        if(b&&b!==router.current&&!b.threads.size)b.close();
      }
      checking=false;
      if(switching){working=false;if(!disposed)render();if(!retry)sample().catch(()=>{})}
      if(retry&&pending===job)reschedule(job);
    }
  }
  ctx.subscriptions.push(win.onDidChangeWindowState(state=>{
    if(!state.focused){
      if(router)router.activity++;
      if(pending){
        pending.deferred=true;pending.paused=true;
        if(!checking)reschedule(pending);
      }
    }else if(pending&&!checking)schedule(pending,350,checkingLabel);
  }),{dispose:()=>{clearTimeout(waiting);clearTimeout(warmTimer)}});
  async function commit(k,dir,guard,interrupted=false){
    slot=await router.change(k,dir,guard);
    if(warmBackend===router.current)warmBackend=undefined;
    if(auto&&!auto.homes.has(slot))disable();
    const move=router.lastSwitch;
    notice=undefined;
    try{await ctx.workspaceState.update(pref,{id,slot})}
    catch{win.showWarningMessage(t('Switched, but the window choice could not be saved. Check the account after reload.','切换成功，但未保存窗口选择。重载后请核对账号。'))}
    if(stopped||disposed)return;
    const visible=()=>{try{return !!captureView(viewFile,move.thread)}catch{return false}};
    // A hard quota error can leave an old disabled composer. Always refresh it.
    if(!interrupted&&!move.failed&&!move.limitedGoal&&v.workspace.getConfiguration('codexGlobal').get('smartView',true)&&canKeepView(move)&&visible()){
      const decision=await viewDecision(router,move,()=>{monitor.poll();return sidebar},()=>win.state.focused,visible);
      if(decision==='cancel')return;
      if(decision==='keep'){
        move.recoverUntil=Date.now()+8000;
        if(sidebar==='pending')sidebar='read';
        return true;
      }
    }
    if(!stopped&&!disposed&&router.activity===move.activity&&win.state.focused){
      sidebar='pending';monitor.start();
      return await sync();
    }
  }
  async function sample(){
    const b=router?.current;
    if(!connected||working||checking||stopped||!b?.ready||b.slot!==slot)return;
    await readUsage(b,()=>!stopped&&!working&&router.current===b);
    if(!stopped&&!working&&router.current===b)alertLow();
  }
  async function readUsage(b,valid){
    const usage=quota.clean(await b.call('account/rateLimits/read',null));
    if(!valid())throw Error('changed');
    const revision=await store('verify',b.slot,b.home);
    if(!valid())throw Error('changed');
    const file=path.join(root,'codex-switch-usage-'+b.slot+'.json'),tmp=file+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify({...usage,revision}),{flag:'wx'});fs.renameSync(tmp,file);
    render();return usage;
  }
  function accept(socket){
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(6000,()=>socket.destroy());
    let buf='';
    function header(chunk){
      buf+=chunk.toString('ascii');
      if(buf.length>10000)return socket.destroy();
      if(!buf.includes('\n'))return;
      const [secret,exe,argv]=buf.trim().split(' ');
      if(secret!==nonce||!exe||!argv||conn)return socket.destroy();
      const args=Buffer.from(argv,'base64').toString().split('\0');
      if(path.resolve(Buffer.from(exe,'base64').toString()).toLowerCase()!==path.resolve(getCli()).toLowerCase()||
         !args.includes('app-server')||args.some(a=>!['app-server','--stdio','--analytics-default-enabled','-c','features.windows_sandbox_service=true','features.code_mode_host=true'].includes(a)))return socket.destroy();
      socket.off('data',header);socket.setTimeout(0);conn=socket;server.close();
      socket.once('close',stop);
      (async()=>{
        slots=[...(await store('list')).split('|')[0]];
        const home=await prepare(slot);
        if(stopped)return;
        router=new Router({onTurn,wantsContinuation:()=>['ask','send'].includes(auto?.continuation),initial:slot,home,output:m=>socket.write(JSON.stringify(m)+'\n'),end:stop,
          spawn:(k,h,msg,exit)=>spawnServer(getCli(),args,root,h,v.workspace.getConfiguration('http').get('proxy'),msg,exit),
          onCommit:()=>{sidebar='pending';monitor.start()},
          check:(a,b)=>store('verifyPair',a.slot,'',b.slot),
          recheck:a=>store('verify',a.slot,a.home)
        });
        lines(socket,m=>router.input(m),stop);
        socket.write('+');
        for(let i=0;i<120&&!router.current.ready;i++)await new Promise(r=>setTimeout(r,100));
        if(stopped||!router.current.ready)return stop();
        await router.current.identify();
        connected=true;clearTimeout(guard);render();sample().catch(()=>{});
      })().catch(stop);
    }
    socket.on('data',header);
  }
  async function change(selected,syncOnly=false){
    if(stopped)return leave(false);
    if(!connected||working)return;
    if(router.current.invalid||router.current.unsupported)return leave(false);
    if(!router.current.idle()){
      const busy=switchReason(router.current.blocker())||busyLabel;
      if(!auto)return win.showInformationMessage(busy);
      const current=auto,off=autoLabel();
      if(await win.showInformationMessage(busy,off)===off&&current===auto&&!disposed)disable();
      return;
    }
    let recheck=false,manual=false;
    cancelPending();working=true;render();
    try{
      slots=[...(await store('list')).split('|')[0]];
      const items=rows().filter(r=>r.slot!==slot).map(r=>({label:r.label,description:r.desc,slot:r.slot}));
      const pick=syncOnly?{sync:true}:selected?items.find(x=>x.slot===selected):await win.showQuickPick([...items,{label:autoLabel(),auto:true},...(auto?[{label:t('Check now and switch if needed','立即检查并切换'),check:true}]:[]),{label:syncLabel,sync:true},{label:t('Exit preview and reload','退出免重载模式并重载'),exit:true}],{title:t('Switch this window · ','免重载切换 · 当前账号 ')+slot});
      if(!pick)return;
      if(pick.auto){recheck=await configure(items);return}
      if(pick.check){recheck=true;return}
      if(checking)return win.showInformationMessage(t('Checking quotas. Try again shortly.','正在检查额度，请稍后重试。'));
      if(pick.exit)return await leave(false);
      if(pick.sync){
        const ok=t('Refresh views','刷新视图');
        if(await win.showWarningMessage(syncLabel+'?',{modal:true,detail:scope},ok)===ok&&!stopped&&!disposed){
          if(router.lastSwitch)delete router.lastSwitch.recoverUntil;
          sidebar='pending';monitor.start();await sync();
        }
        return;
      }
      if(!await confirmSwitch(win,pick.label,scope)||stopped||disposed)return;
      const dir=await prepare(pick.slot);
      await commit(pick.slot,dir);
      if(router.lastSwitch?.limitedGoal)win.showInformationMessage(switchReason('goalLimited'));
      manual=!!auto;
    }catch(e){
      if(!stopped)win.showWarningMessage('Switchboard · '+(switchReason(e.message==='busy'?(router.current.blocker()||'busy'):e.message)||t('Switch failed. Check sign-in and use the regular switch.','切换失败，请核对登录或使用常规切换。'))+t(' Current account ',' 当前账号 ')+slot);
    }finally{
      working=false;
      if(!disposed&&!stopped){
        if((recheck||manual)&&auto)checkNow(manual);else sample().catch(()=>{});
        render();
      }
    }
  }
  register('liveSwitch',()=>change());
  register('follow',()=>leave(false));
  for(const cmd of ['toggle','choose','pin'])register(cmd,()=>change());
  register('usage',()=>sample());
  register('refreshAll',async()=>{await sample();win.showInformationMessage(t('Manual refresh checks the current account only.','手动刷新仅查询当前账号。'))});
  register('preferences',()=>run('workbench.action.openSettings','@ext:AIZ2201.codex-switchboard'));
  register('recommended',()=>change(dashboard.recommend(rows(),dashboard.settings(v.workspace.getConfiguration('codexGlobal')).strategy,slot)?.slot));
  for(const cmd of ['sandbox','priority','add','remove'])register(cmd,()=>win.showInformationMessage(t('Exit preview to manage accounts.','请退出实验模式后管理账号。')));
  redraw=dashboard.attach(v,ctx,()=>({rows:rows(),current:slot,independent:true}),(_,u,p,k)=>change(k));
  render();run('setContext','codexGlobal.independent',true);run('setContext','codexGlobal.ready',true);
  process.env.SWITCHBOARD_PIPE=pipe;process.env.SWITCHBOARD_NONCE=nonce;
  if(!own(cfg().get('cliExecutable'))||!ext||ext.isActive||!fs.existsSync(executable())||!fs.readFileSync(executable()).equals(fs.readFileSync(path.join(__dirname,'Switchboard.exe')))||cfg().get('runCodexInWindowsSubsystemForLinux')){stop();return true}
  server.on('error',stop);
  server.listen('\\\\.\\pipe\\'+pipe,()=>run('chatgpt.openSidebar').catch(stop));
  const timer=setInterval(()=>{
    const mins=v.workspace.getConfiguration('codexGlobal').get('refreshMinutes',5);
    if(mins&&win.state.focused&&Date.now()-(get(slot)?.at||0)>=mins*60000)sample().catch(()=>{});
  },60000);
  ctx.subscriptions.push({dispose:()=>clearInterval(timer)});
  return true;
}
module.exports={canRecoverView,canKeepView,viewDecision,switchReason,runtime,own,confirmSwitch,lookupResult,lookupMonitor,refreshViews,captureView,viewStatus,returnToView};
