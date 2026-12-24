'use strict';
const v = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const quota=require('./quota');
const pin=require('./pinned');
const inline=require('./inline');
const dashboard=require('./dashboard');
const sandbox=require('./sandbox');
let home = process.env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex');
const legacy=process.env.CODEX_SWITCH_SLOT;
let fixed=legacy;
const root=legacy?process.env.CODEX_SWITCH_ROOT:home;
const vault = path.join(root, 'codex-global-switch.dpapi');
const win = v.window;
const reasons = {
  conflict:'两边登录都已改变，已停止同步，未覆盖冲突的登录。请使用独立登录模式重新验证。',
  signedout:'独立窗口已退出登录。为避免自动恢复已退出的账号，请重新验证。',
  wrongslot:'登录的账号和选中的账号不一致。请核对浏览器账号。',
  duplicate:'这个账号已保存。请在浏览器中选择另一个 ChatGPT 账号。',
  changed:'账号状态发生变化，请重新选择。',
  unknown:'当前账号与保存的两个账号均不匹配。未替换登录文件。',
  format:'只支持 ChatGPT 的文件登录模式，请检查官方 Codex 登录。',
  locked:'登录文件被占用、无法解密或不可写。请先结束任务并检查权限。'
};
function store(action, expected='', dir='', target='') {
  if(fixed&&action==='status')return store('verify',fixed,home);
  if(fixed&&!['verify','reuse','sync','list'].includes(action))throw Error('独立窗口不能切换全局登录。');
  const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const args=['-NoProfile','-NonInteractive','-File',path.join(__dirname,'store.ps1'),'-HomePath',root,'-Action',action];
  if(expected) args.push('-Expected',expected);
  if(dir) args.push('-LoginDir',dir);
  if(target)args.push('-Target',target);
  return new Promise((resolve,reject)=>cp.execFile(ps,args,{windowsHide:true,timeout:15000},(err,out)=>{
    const value=out.trim();
    if(err || !(action==='list'?/^[A-Z]{1,26}\|$/:/^[A-Z]\|([a-f0-9]{32})?$/).test(value)){
      const code=value.split('|')[1];
      return reject(Object.assign(new Error(reasons[code] || '无法运行本地账号助手，请检查 PowerShell 执行策略和 Codex 登录状态。'),{code}));
    }
    resolve(value);
  }));
}
async function login(expected) {
  const ext=v.extensions.getExtension('openai.chatgpt');
  if(!ext) throw new Error('请在当前配置中安装官方 Codex 扩展。');
  const cli=path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
  if(!fs.existsSync(cli)) throw new Error('未找到官方扩展内置的 Codex CLI。');
  const dir=fs.mkdtempSync(path.join(process.env.LOCALAPPDATA,'CodexSwitch-'));
  try {
    const env={...process.env,CODEX_HOME:dir,NODE_TLS_REJECT_UNAUTHORIZED:'1'};
    for(const k of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN']) delete env[k];
    fs.writeFileSync(path.join(dir,'config.toml'),'cli_auth_credentials_store = "file"\n');
    await win.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:'在浏览器登录新账号，确认选择另一个账号'},(_,token)=>new Promise((resolve,reject)=>{
      const child=cp.spawn(cli,['login'],{env,cwd:dir,windowsHide:true,stdio:'ignore',timeout:300000});
      token.onCancellationRequested(()=>{if(child.exitCode===null) child.kill();});
      child.on('error',()=>reject(new Error('无法启动官方登录程序。')));
      child.on('close',code=>code===0?resolve():reject(new Error('登录未完成或已取消，未切换账号。')));
    }));
    return await store('add',expected,dir);
  } finally {
    try {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
    catch {win.showWarningMessage('临时登录目录清理失败，请手动清理 '+dir);}
  }
}
exports.activate=ctx=>{
  if(process.platform!=='win32'||v.env.remoteName) return;
  const mode=legacy?{}:inline.start(v,ctx,root);
  if(mode.dir){home=mode.dir;fixed=mode.slot;}
  const bar=win.createStatusBarItem(v.StatusBarAlignment.Right,101);
  let unconfirmed=false,checking=!!mode.dir;
  async function follow(){
    if(legacy||!mode.slot)return win.showInformationMessage(legacy?'请回到原来的普通 VS Code 窗口。':'当前窗口已跟随全局账号。');
    if(await win.showWarningMessage('结束当前任务后，重载此窗口并恢复跟随全局账号？',{modal:true},'恢复跟随'))await mode.switchTo(null);
  }
  ctx.subscriptions.push(v.commands.registerCommand('codexGlobal.follow',()=>follow().catch(e=>win.showErrorMessage(e.message))));
  function blocked(message){
    unconfirmed=true;
    bar.text='$(warning) Codex · 未确认账号';bar.command='codexGlobal.follow';bar.show();
    return win.showErrorMessage('Codex · '+message+'。请先不要发送消息。','重试独立切换','恢复跟随全局').then(async choice=>{
      if(choice==='重试独立切换')await mode.switchTo(mode.slot,1);
      if(choice==='恢复跟随全局')await mode.switchTo(null);
    }).catch(e=>win.showErrorMessage(e.message));
  }
  if(mode.blocked){
    ctx.subscriptions.push(bar);
    bar.text='$(sync~spin) Codex · 重新初始化';bar.show();
    if(mode.repair)sandbox.upgrade(root,pin.layout(root,mode.slot).dir)
      .then(()=>mode.retry()).catch(e=>blocked(e.message));
    else blocked(mode.blocked);
    return;
  }
  bar.command='codexGlobal.choose';
  bar.tooltip='切换本机 Codex 账号 · Ctrl+Alt+Shift+G';
  const hasVault=fs.existsSync(vault);
  let state=(!hasVault && fs.existsSync(path.join(home,'auth.json')))?'A|':'';
  let busy=false,stale=false,pending=false,disposed=false;
  let opening;
  function cancel(){opening?.abort();}
  let diagnosing=false;
  async function checkSandbox(){
    if(!mode.dir||unconfirmed||checking)return win.showInformationMessage('请在已确认账号的原窗口独立模式中检查。');
    if(diagnosing||busy)return;
    diagnosing=true;
    try{
      const ext=v.extensions.getExtension('openai.chatgpt');
      const cli=ext&&path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
      if(!cli||!fs.existsSync(cli))throw Error('未找到官方 Codex CLI。');
      const folder=v.workspace.workspaceFolders?.[0]?.uri;
      const cwd=folder?.scheme==='file'&&v.workspace.isTrusted?folder.fsPath:home;
      const status=await win.withProgress({location:v.ProgressLocation.Notification,title:'检查独立账号 '+fixed+' 的 Windows 沙箱'},()=>sandbox.readiness(cli,home,cwd));
      if(status==='ready')return win.showInformationMessage('独立账号 '+fixed+' 的沙箱后端已就绪。当前对话仍可能只读。如需恢复「帮我批准」，请在 Codex 输入框下方的审批菜单中选择。');
      const reason=status==='updateRequired'?'需要更新':'尚未配置';
      return win.showWarningMessage('独立账号 '+fixed+' 的 Windows 沙箱'+reason+'。请在 Codex 面板完成 Windows 设置。聊天可用不代表能写入项目。');
    }finally{diagnosing=false;}
  }
  function setOpening(controller){
    opening=controller;
    v.commands.executeCommand('setContext','codexGlobal.opening',!!opening);
    if(!disposed)render();
  }
  const sampleFile=slot=>path.join(root,'codex-switch-usage-'+slot+'.json');
  const get=slot=>{
    try{
      const q=JSON.parse(fs.readFileSync(sampleFile(slot),'utf8'));
      if(Array.isArray(q.windows))return q;
    }catch{}
    return ctx.globalState?.get('quota.'+slot);
  };
  let slots=hasVault?['A','B']:['A'],redraw=()=>{},warned='',retryAfter=0;
  const settings=()=>{
    const conf=v.workspace.getConfiguration('codexGlobal');
    return {priority:conf.get('priority'),minutes:conf.get('refreshMinutes')??5,low:conf.get('lowPercent')??10};
  };
  const rows=()=>dashboard.summarize(slots,get,settings());
  async function list(){
    if(!fs.existsSync(vault)){slots=['A'];return;}
    const letters=(await store('list')).split('|')[0];
    slots=[...letters];
  }
  const details=()=>rows().map(k=>k.slot+(k.recommended?'（推荐）':'')+' 剩余 · '+k.detail).join('\n');
  async function priority(first){
    const ordered=dashboard.order(slots,settings().priority);
    const slot=first||await win.showQuickPick(ordered,{title:'选择优先使用的账号 · 其余账号保持相对顺序'});
    if(!ordered.includes(slot))return;
    await v.workspace.getConfiguration('codexGlobal').update('priority',[slot,...ordered.filter(s=>s!==slot)],v.ConfigurationTarget.Global);
    render();
  }
  function notifyLow(){
    if(!settings().low||stale||disposed||unconfirmed||!win.state?.focused)return;
    const all=rows(),cur=all.find(r=>r.slot===state[0]);
    if(!cur?.low){warned='';return;}
    const key=cur.slot+'-'+cur.reset;
    if(key===warned)return;
    warned=key;
    const best=all.find(r=>r.recommended);
    win.showWarningMessage('Codex 账号 '+cur.slot+' 剩余额度较低。'+(best?'建议使用账号 '+best.slot+'。':'可刷新全部账号后再选择。'),'查看额度').then(ok=>{if(ok)v.commands.executeCommand('codexGlobal.accounts.focus');});
  }
  async function sample(slot,dir,verify){
    const ext=v.extensions.getExtension('openai.chatgpt');
    const cli=ext&&path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
    if(!cli||!fs.existsSync(cli))throw Error('未找到官方 CLI。');
    const before=await verify();
    if(stale||before[0]!==slot)throw Error('登录状态变化，请重新打开菜单。');
    const result=await quota.query(cli,dir);
    if(stale||disposed||before!==await verify())throw Error('账号已改变，已丢弃查询结果。');
    const dest=sampleFile(slot),tmp=dest+'.'+process.pid+'.tmp';
    await fs.promises.writeFile(tmp,JSON.stringify({...result,revision:before}),{flag:'w'});
    await fs.promises.rename(tmp,dest);
    await ctx.globalState.update('quota.'+slot,result);
    render();
    if(slot===state[0]&&!busy)notifyLow();
  }
  let inflight;
  function refresh(){
    if(inflight)return inflight;
    inflight=sample(state[0],home,async()=>{
      const current=await store('status');
      if(current!==state)throw Error('账号已变化，已取消刷新。');
      return current;
    }).then(()=>{retryAfter=0;},e=>{
      retryAfter=Date.now()+Math.max(1,settings().minutes)*60000;
      throw e;
    }).finally(()=>{inflight=undefined;});
    return inflight;
  }
  async function refreshAll(){
    if(slots.length>1&&!await win.showWarningMessage('刷新所有账号的额度？',{modal:true,detail:'将依次调用官方 CLI。备用账号会按独立窗口的方式在本机用户目录保存登录文件。不会切换当前账号。'},'刷新全部'))return;
    const failed=[];
    await win.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:'刷新 Codex 额度'},async(progress,token)=>{
      for(const slot of slots){
        if(token.isCancellationRequested||disposed||stale)break;
        progress.report({message:'账号 '+slot});
        try{
          if(slot===state[0])await refresh();
          else{
            const dir=pin.layout(root,slot).dir;
            await pin.prepare(root,dir);
            await store('reuse',slot);
            try{await sample(slot,dir,()=>store('verify',slot,dir));}
            finally{await store('sync',slot);}
          }
        }catch{failed.push(slot);}
      }
    });
    if(failed.length)win.showWarningMessage('部分账号刷新或同步失败，请检查登录状态。账号 '+failed.join('、'));
    notifyLow();
    await v.commands.executeCommand('codexGlobal.accounts.focus');
  }
  function render(){
    redraw();
    if(unconfirmed)return;
    if(checking){bar.text='$(sync~spin) Codex · 核对账号';bar.command='codexGlobal.follow';bar.show();return;}
    bar.command=opening?'codexGlobal.cancel':'codexGlobal.choose';
    if(opening){
      bar.text='$(close) 取消独立切换';
      bar.tooltip='点击取消，保留原窗口和原账号';
      bar.show();return;
    }
    bar.text=busy?'$(sync~spin) Codex':stale?'$(refresh) Codex · 需重载':state?'$(account) Codex · '+state[0]:'$(account) Codex · 切换';
    if(fixed&&!busy&&!stale)bar.text=state?'$(pin) Codex · 独立 '+fixed:'$(sync~spin) Codex · 核对账号';
    bar.tooltip=details()+'\n切换账号 · Ctrl+Alt+Shift+G';
    if(state&&!busy&&!stale&&get(state[0]))bar.text+=' · '+quota.describe(get(state[0]));
    bar.show();
  }
  function reload(){return v.commands.executeCommand('workbench.action.reloadWindow');}
  function invalidate(){
    if(stale)return;
    stale=true; render();
    win.showWarningMessage('Codex 登录已在其他窗口切换。请结束旧任务并重载此窗口，再发送消息。','重载窗口').then(r=>{if(r)reload();});
  }
  async function choose(toggle,usageOnly=false,pinOnly=false,selected,action){
    if(unconfirmed||checking)return follow();
    if(busy)return;
    if(stale){if(await win.showInformationMessage('重载后使用最新账号。',{modal:true},'重载窗口'))return reload();return;}
    busy=true;render();
    try {
      if(v.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux')||v.workspace.getConfiguration('chatgpt').get('cliExecutable'))throw new Error('当前配置使用 WSL 或自定义 CLI，切换已暂停。');
      if(!fs.existsSync(path.join(home,'auth.json')))throw new Error('请先在官方 Codex 插件登录账号 A，需使用本地文件存储。');
      const now=await store('status');
      if(state && state[0]!==now[0]){invalidate();return;}
      state=now;
      await list();
      if(selected&&!slots.includes(selected))throw Error('账号列表已变化。');
      if(action==='all')return await refreshAll();
      if(action==='priority')return await priority();
      if(fixed&&action==='add')throw Error('请从跟随全局的窗口添加账号。');
      let adding=!fixed&&(now==='A|'||action==='add');
      let next=selected||slots[(slots.indexOf(now[0])+1)%slots.length];
      const title=adding?'添加并切换到新账号':slots.length>2?'全局切换账号…':'全局切换到账号 '+next;
      async function pickSlot(label,allowCurrent){
        if(selected)return selected;
        const items=rows().filter(r=>allowCurrent||r.slot!==now[0]).map(r=>({
          label:'账号 '+r.slot+(r.recommended?' · 推荐':'')+(r.slot===now[0]?' · 当前':''),
          description:r.desc,detail:r.detail,slot:r.slot
        }));
        if(items.length===1)return items[0].slot;
        return (await win.showQuickPick(items,{title:label}))?.slot;
      }
      if(pinOnly||fixed&&toggle)return await openPinned(!!legacy);
      async function switchHere(){
        if(adding)throw Error('请先添加全局账号 B。');
        if(!mode.id)throw Error('请从普通窗口打开本地项目。');
        const slot=await pickSlot('当前窗口独立使用哪个账号？',!fixed);
        if(!slot)return;
        if(!await win.showWarningMessage('仅将当前窗口切换到独立账号 '+slot+'？',{modal:true,detail:'请先结束任务。将复用本机登录、共享对话和技能，并重载当前窗口。完全退出 VS Code 后恢复全局账号。'},'切换并重载'))return;
        const dir=pin.layout(root,slot).dir;
        await pin.prepare(root,dir);
        const kept=await inline.inherit(root,dir);
        if(kept.length)win.showWarningMessage('保留独立目录已修改的文件 '+kept.join('、'));
        await store('reuse',slot);
        await store('verify',slot,dir);
        await mode.switchTo(slot);
      }
      async function openPinned(separate=false){
        if(!separate&&!legacy)return switchHere();
        if(adding)throw Error('请先添加全局账号 B。');
        const slot=await pickSlot('固定账号打开本项目 · 不跟随全局切换',!fixed);
        if(slot){
          try{await pin.open(v,ctx,root,slot,store,setOpening);}
          catch(e){
            if(e.name!=='AbortError')throw e;
            if(!disposed)win.showInformationMessage('已取消独立切换，原窗口和账号保持不变。');
          }
          finally{setOpening(undefined);}
        }
      }
      if(selected){
        const pick=await win.showQuickPick([
          ...!fixed&&selected!==now[0]?[{label:'全局切换到 '+selected}]:[],
          ...!legacy&&!adding&&selected!==fixed?[{label:'当前窗口独立使用 '+selected,pin:true}]:[],
          {label:'设为第一优先账号',priority:true},
          {label:'刷新全部账号额度',all:true}
        ],{title:'账号 '+selected+' · '+quota.describe(get(selected),true)});
        if(!pick)return;
        if(pick.priority)return await priority(selected);
        if(pick.all)return await refreshAll();
        if(pick.pin)return await openPinned();
      }else if(!toggle&&!action){
        const pick=usageOnly?{usage:true}:await win.showQuickPick([
          ...fixed?[]:[{label:title,description:'当前账号 '+now[0]}],
          ...adding||legacy?[]:[{label:'$(pin) 当前窗口独立切换账号',description:'原窗口重载，保留 VS Code 环境',pin:true}],
          ...mode.slot?[{label:'$(sync) 当前窗口恢复跟随全局账号',follow:true}]:[],
          ...adding?[]:[{label:'$(empty-window) 另开隔离窗口（旧模式）',description:'独立 VS Code 环境，可单独验证登录',separate:true}],
          {label:'$(graph) 账号与额度面板',description:'刷新当前账号，查看推荐和重置倒计时',usage:true},
          {label:'$(refresh) 刷新全部账号额度',all:true},
          {label:'$(list-ordered) 调整账号优先级',priority:true},
          ...fixed||adding||slots.length>=26?[]:[{label:'$(add) 添加并切换到新账号',add:true}]
        ],{title:fixed?'Codex · 固定账号 '+fixed:'Codex · 本机全局账号'});
        if(!pick)return;
        if(pick.priority)return await priority();
        if(pick.all)return await refreshAll();
        if(pick.add)adding=true;
        if(pick.follow)return await follow();
        if(pick.separate)return await openPinned(true);
        if(pick.pin)return await openPinned();
        if(pick.usage){
          await v.commands.executeCommand('codexGlobal.accounts.focus');
          await refresh();
          return;
        }
      }
      if(adding&&slots.length>=26)throw Error('已达到 26 个账号上限。');
      if(!adding&&!selected&&slots.length>2){
        next=await pickSlot('全局切换到哪个账号？',false);
        if(!next)return;
      }
      const confirm=await win.showWarningMessage(adding?'添加并切换到新账号？':'全局切换到账号 '+next+'？',{modal:true,detail:'请先结束跟随全局的 Codex 任务。将更新本机共享登录并重载当前窗口。其他全局窗口需各自重载，独立窗口保留原账号。各账号共用本地历史。'},'继续');
      if(!confirm)return;
      try{await refresh();}catch{win.showWarningMessage('当前账号额度未刷新，将保留上一次采样。');}
      state=adding?await login(now):await store('switch',now,'',next);
      try{await refresh();}catch{win.showWarningMessage('换号已完成，新账号额度采样失败，重载后将重试。');}
      stale=true;
      await reload();
    }catch(e){win.showErrorMessage('Codex · '+e.message);}
    finally{busy=false;render();if(pending) await checkChange();}
  }
  async function checkChange(){
    if(disposed||stale||unconfirmed||checking)return;
    if(busy){pending=true;return;}
    pending=false;
    try {
      const now=await store('status');
      if(disposed||stale)return;
      if(busy){pending=true;return;}
      if(state && state[0]!==now[0]){invalidate();return;}
      state=now;render();
    } catch { /* A locked or unreadable file is not evidence of a switch. */ }
  }
  const watch=(current,previous)=>{
    // watchFile reports ENOENT on first subscription before account B exists.
    if(!current.nlink && !previous.nlink)return;
    return checkChange();
  };
  if(!fixed)fs.watchFile(vault,{interval:1500,persistent:false},watch);
  const loginFile=path.join(home,'auth.json');
  let syncTimer;
  function syncLogin(cur,prev){
    if(mode.dir&&!checking&&!unconfirmed&&!disposed&&!cur.nlink&&prev.nlink){
      blocked('独立账号登录文件已移除');return;
    }
    if(!cur.nlink||disposed||!state||stale)return;
    const slot=state[0];
    clearTimeout(syncTimer);
    async function attempt(n){
      if(disposed||stale||slot!==state[0])return;
      try{await store('sync',slot);}
      catch(e){
        if(e.code==='locked'&&n<3)syncTimer=setTimeout(()=>attempt(n+1),1500);
        else if(mode.dir&&e.code==='wrongslot')blocked(e.message);
        else if(e.code==='conflict'||e.code==='wrongslot')win.showWarningMessage(e.message);
      }
    }
    syncTimer=setTimeout(()=>attempt(0),600);
  }
  if(ctx.globalState&&fs.existsSync(vault)){
    fs.watchFile(loginFile,{interval:2000,persistent:false},syncLogin);
    ctx.subscriptions.push({dispose:()=>{clearTimeout(syncTimer);fs.unwatchFile(loginFile,syncLogin);}});
  }
  ctx.subscriptions.push(bar,{dispose:()=>{disposed=true;cancel();fs.unwatchFile(vault,watch);}},
    v.commands.registerCommand('codexGlobal.sandbox',()=>checkSandbox().catch(e=>win.showErrorMessage(e.message))),
    v.commands.registerCommand('codexGlobal.add',()=>choose(false,false,false,null,'add')),
    v.commands.registerCommand('codexGlobal.priority',()=>choose(false,false,false,null,'priority')),
    v.commands.registerCommand('codexGlobal.refreshAll',()=>choose(false,false,false,null,'all')),
    v.commands.registerCommand('codexGlobal.cancel',cancel),
    v.commands.registerCommand('codexGlobal.pin',()=>choose(false,false,true)),
    v.commands.registerCommand('codexGlobal.usage',()=>choose(false,true)),
    v.commands.registerCommand('codexGlobal.choose',()=>choose(false)),
    v.commands.registerCommand('codexGlobal.toggle',()=>choose(true)));
  if(win.registerTreeDataProvider){
    redraw=dashboard.attach(v,ctx,()=>({rows:rows(),current:!checking&&!unconfirmed&&!stale&&state[0],independent:!!fixed}),choose);
    const tick=()=>{
      if(disposed||stale||busy||checking||unconfirmed||!win.state.focused)return;
      render();
      const mins=settings().minutes;
      if(!state||!mins||inflight||Date.now()<retryAfter)return;
      const cfg=v.workspace.getConfiguration('chatgpt');
      if(cfg.get('cliExecutable')||cfg.get('runCodexInWindowsSubsystemForLinux'))return;
      if(Date.now()-(get(state[0])?.at||0)>=mins*60000)refresh().catch(()=>{});
      else notifyLow();
    };
    const timer=setInterval(tick,60000);
    let lastList=0;
    ctx.subscriptions.push({dispose:()=>clearInterval(timer)},win.onDidChangeWindowState(s=>{
      if(!s.focused||checking||unconfirmed||busy||disposed)return;
      if(Date.now()-lastList<60000)return tick();
      lastList=Date.now();
      list().then(tick).catch(()=>{});
    }),v.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('codexGlobal'))render();}));
  }
  v.commands.executeCommand('setContext','codexGlobal.independent',!!fixed);
  v.commands.executeCommand('setContext','codexGlobal.ready',true);
  render();
  async function initial(){
    if(mode.dir){
      try{
        if(!await mode.finish()){
          if(mode.attempt)throw Error('官方扩展提前启动，未确认独立账号');
          await mode.switchTo(mode.slot,1);
          return;
        }
        state=await store('status');
        checking=false;
        render();
      }catch(e){blocked(e.message);return;}
    }else if(mode.pending)await mode.finish();
    if(hasVault){await checkChange();await list().catch(()=>{});render();}
    if(!ctx.globalState||!state||busy||disposed||stale)return;
    const cached=get(state[0]);
    if(mode.pending||fixed||cached?.revision!==state||Date.now()-cached.at>300000)refresh().catch(()=>{});
  }
  if(mode.pending){initial().catch(e=>win.showErrorMessage(e.message));return;}
  return initial();
};
