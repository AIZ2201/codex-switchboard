'use strict';
const v = require('vscode');
const {t}=require('./locale');
require('./locale').setLanguage(v.env.language || 'en');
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
  inuse:t('Close all windows using this account and retry.','请先关闭使用此账号的独立窗口，再重试。'),
  conflict:t('Both sign-ins changed. Sync paused to preserve both copies. Check the sign-in in each window before retrying.','两边登录都已改变，已停止同步，未覆盖冲突的登录。请核对各窗口的登录状态后再试。'),
  signedout:t('The independent window signed out. Sign in again to continue.','独立窗口已退出登录。为避免自动恢复已退出的账号，请重新验证。'),
  wrongslot:t('The browser login does not match the selected account.','登录的账号和选中的账号不一致。请核对浏览器账号。'),
  duplicate:t('This account is already saved. Choose a different ChatGPT account.','这个账号已保存。请在浏览器中选择另一个 ChatGPT 账号。'),
  changed:t('Account state changed. Select the account again.','账号状态发生变化，请重新选择。'),
  unknown:t('The active sign-in does not match a saved account. No login was replaced.','当前登录与已保存的账号均不匹配，未替换登录文件。'),
  format:t('Use ChatGPT file-based sign-in in the official Codex extension.','只支持 ChatGPT 的文件登录模式，请检查官方 Codex 登录。'),
  locked:t('The account file is busy, unreadable or locked. Finish running tasks and check permissions.','登录文件被占用、无法解密或不可写。请先结束任务并检查权限。')
};
function store(action, expected='', dir='', target='') {
  if(fixed&&action==='status')return store('verify',fixed,home);
  if(fixed&&!['verify','reuse','sync','list'].includes(action))throw Error(t('An independent window cannot change the global sign-in.','独立窗口不能切换全局登录。'));
  const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const args=['-NoProfile','-NonInteractive','-File',path.join(__dirname,'store.ps1'),'-HomePath',root,'-Action',action];
  if(expected) args.push('-Expected',expected);
  if(dir) args.push('-LoginDir',dir);
  if(target)args.push('-Target',target);
  return new Promise((resolve,reject)=>cp.execFile(ps,args,{windowsHide:true,timeout:15000},(err,out)=>{
    const value=out.trim();
    if(err || !(action==='list'?/^[A-Z]{1,26}\|$/:/^[A-Z]\|([a-f0-9]{32})?$/).test(value)){
      const code=value.split('|')[1];
      return reject(Object.assign(new Error(reasons[code] || t('Check Windows PowerShell script permissions and your Codex sign-in.','无法运行本地账号助手，请检查 PowerShell 执行策略和 Codex 登录状态。')),{code}));
    }
    resolve(value);
  }));
}
async function login(expected) {
  const ext=v.extensions.getExtension('openai.chatgpt');
  if(!ext) throw new Error(t('Install the official Codex extension in this profile.','请在当前配置中安装官方 Codex 扩展。'));
  const cli=path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
  if(!fs.existsSync(cli)) throw new Error(t('The bundled Codex CLI was not found.','未找到官方扩展内置的 Codex CLI。'));
  const dir=fs.mkdtempSync(path.join(process.env.LOCALAPPDATA,'CodexSwitch-'));
  try {
    const env={...process.env,CODEX_HOME:dir,NODE_TLS_REJECT_UNAUTHORIZED:'1'};
    for(const k of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN']) delete env[k];
    fs.writeFileSync(path.join(dir,'config.toml'),'cli_auth_credentials_store = "file"\n');
    await win.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:t('Sign in to a different ChatGPT account in the browser','在浏览器登录新账号，确认选择另一个账号')},(_,token)=>new Promise((resolve,reject)=>{
      const child=cp.spawn(cli,['login'],{env,cwd:dir,windowsHide:true,stdio:'ignore',timeout:300000});
      token.onCancellationRequested(()=>{if(child.exitCode===null) child.kill();});
      child.on('error',()=>reject(new Error(t('Could not start the official sign-in flow.','无法启动官方登录程序。'))));
      child.on('close',code=>code===0?resolve():reject(new Error(t('Sign-in was cancelled or incomplete. The account is unchanged.','登录未完成或已取消，未切换账号。'))));
    }));
    return await store('add',expected,dir);
  } finally {
    try {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
    catch {win.showWarningMessage(t('Remove the temporary sign-in folder manually: ','临时登录目录清理失败，请手动清理 ')+dir);}
  }
}
exports.activate=ctx=>{
  if(process.platform!=='win32'||v.env.remoteName) return;
  if(v.extensions.getExtension('local-tools.codex-global-switch')?.id==='local-tools.codex-global-switch'){
    win.showWarningMessage(t('Disable the previous local-tools.codex-global-switch extension and reload before using Switchboard.','请先禁用旧版 local-tools.codex-global-switch，再重载窗口。'));
    return;
  }
  const live=!legacy&&ctx.workspaceState&&v.workspace.isTrusted&&require('./live');
  if(live&&live.runtime(v,ctx,root,store))return;
  if(live)ctx.subscriptions.push(v.commands.registerCommand('codexGlobal.liveSwitch',()=>v.commands.executeCommand('codexGlobal.liveEnable')));
  const custom=value=>value&&!live?.own?.(value);
  const mode=legacy?{}:inline.start(v,ctx,root);
  if(mode.dir){home=mode.dir;fixed=mode.slot;}
  // Let other windows detect an independent login in use without exposing its identity.
  if(fixed && !mode.blocked){
    const marker=path.join(home,'switchboard-'+process.pid+'.window');
    try{
      fs.writeFileSync(marker,'',{flag:'wx'});
      ctx.subscriptions.push({dispose(){try{fs.unlinkSync(marker);}catch{}}});
    }catch(e){
      if(e.code!=='EEXIST'){
        win.showErrorMessage(t('Cannot protect this independent login. Check folder permissions and reload.','无法保护独立登录，请检查目录权限后重载。'));
        return;
      }
    }
  }
  const bar=win.createStatusBarItem(v.StatusBarAlignment.Right,101);
  let unconfirmed=false,checking=!!mode.dir;
  async function follow(){
    if(legacy||!mode.slot)return win.showInformationMessage(legacy?t('Return to the original VS Code window.','请回到原来的普通 VS Code 窗口。'):t('This window already follows the global account.','当前窗口已跟随全局账号。'));
    if(await win.showWarningMessage(t('Finish running tasks, then reload this window to follow the global account?','结束当前任务后，重载此窗口并恢复跟随全局账号？'),{modal:true},t('Follow global','恢复跟随')))await mode.switchTo(null);
  }
  ctx.subscriptions.push(v.commands.registerCommand('codexGlobal.follow',()=>follow().catch(e=>win.showErrorMessage(e.message))));
  function blocked(message){
    unconfirmed=true;
    bar.text=t('$(warning) Codex · Account unconfirmed','$(warning) Codex · 未确认账号');bar.command='codexGlobal.follow';bar.show();
    return win.showErrorMessage('Codex · '+message+t('. Wait before sending a message.','。请先不要发送消息。'),t('Retry window switch','重试独立切换'),t('Follow global account','恢复跟随全局')).then(async choice=>{
      if(choice===t('Retry window switch','重试独立切换'))await mode.switchTo(mode.slot,1);
      if(choice===t('Follow global account','恢复跟随全局'))await mode.switchTo(null);
    }).catch(e=>win.showErrorMessage(e.message));
  }
  if(mode.blocked){
    ctx.subscriptions.push(bar);
    bar.text=t('$(sync~spin) Codex · Restarting','$(sync~spin) Codex · 重新初始化');bar.show();
    if(mode.repair)sandbox.upgrade(root,pin.layout(root,mode.slot).dir)
      .then(()=>mode.retry()).catch(e=>blocked(e.message));
    else blocked(mode.blocked);
    return;
  }
  bar.command='codexGlobal.choose';
  bar.tooltip=t('Switch Codex accounts · Ctrl+Alt+Shift+G','切换本机 Codex 账号 · Ctrl+Alt+Shift+G');
  const hasVault=fs.existsSync(vault);
  let state=(!hasVault && fs.existsSync(path.join(home,'auth.json')))?'A|':'';
  let busy=false,stale=false,pending=false,disposed=false;
  let diagnosing=false;
  async function checkSandbox(){
    if(!mode.dir||unconfirmed||checking)return win.showInformationMessage(t('Check from a window with a confirmed independent account.','请在已确认账号的原窗口独立模式中检查。'));
    if(diagnosing||busy)return;
    diagnosing=true;
    try{
      const ext=v.extensions.getExtension('openai.chatgpt');
      const cli=ext&&path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
      if(!cli||!fs.existsSync(cli))throw Error(t('The official Codex CLI was not found.','未找到官方 Codex CLI。'));
      const folder=v.workspace.workspaceFolders?.[0]?.uri;
      const cwd=folder?.scheme==='file'&&v.workspace.isTrusted?folder.fsPath:home;
      const status=await win.withProgress({location:v.ProgressLocation.Notification,title:t('Checking Windows sandbox for account '+fixed,'检查独立账号 '+fixed+' 的 Windows 沙箱')},()=>sandbox.readiness(cli,home,cwd));
      if(status==='ready')return win.showInformationMessage(t('Independent account ','独立账号 ')+fixed+t(' sandbox is ready. This conversation may still be read-only. Choose the desired approval mode below the Codex input.',' 的沙箱后端已就绪。当前对话仍可能只读。如需恢复「帮我批准」，请在 Codex 输入框下方的审批菜单中选择。'));
      const reason=status==='updateRequired'?t('needs an update','需要更新'):t('is not set up','尚未配置');
      return win.showWarningMessage(t('Windows sandbox for '+fixed+' ','独立账号 '+fixed+' 的 Windows 沙箱')+reason+t('. Complete Windows setup in the Codex panel. Chat may work without project write access.','。请在 Codex 面板完成 Windows 设置。聊天可用不代表能写入项目。'));
    }finally{diagnosing=false;}
  }
  const sampleFile=slot=>path.join(root,'codex-switch-usage-'+slot+'.json');
  const get=slot=>{
    try{
      const q=JSON.parse(fs.readFileSync(sampleFile(slot),'utf8'));
      if(Array.isArray(q.windows))return q;
    }catch{}
    return undefined;
  };
  let slots=hasVault?[]:['A'],redraw=()=>{},warned='',retryAfter=0;
  const settings=()=>dashboard.settings(v.workspace.getConfiguration('codexGlobal'));
  const rows=()=>dashboard.summarize(slots,get,settings());
  async function list(){
    if(!fs.existsSync(vault)){slots=['A'];return;}
    const letters=(await store('list')).split('|')[0];
    slots=[...letters];
  }
  const accountLabel=slot=>slot+quota.planSuffix(get(slot));
  const details=()=>rows().map(k=>k.label+(k.recommended?t(' (recommended)','（推荐）'):'')+t(' remaining · ',' 剩余 · ')+k.detail+(k.fresh?'':t(' · Refresh needed',' · 待刷新'))).join('\n');
  async function priority(first){
    const ordered=dashboard.order(slots,settings().priority);
    const slot=first||await win.showQuickPick(ordered,{title:t('Move an account to the top and keep the others in order','选择优先使用的账号 · 其余账号保持相对顺序')});
    if(!ordered.includes(slot))return;
    await v.workspace.getConfiguration('codexGlobal').update('priority',[slot,...ordered.filter(s=>s!==slot)],v.ConfigurationTarget.Global);
    render();
  }
  async function removeSaved(now,selected){
    if(fixed)throw Error(t('Remove accounts from a global window.','请从跟随全局账号的窗口移除。'));
    const available=slots.filter(x=>x!==now[0]);
    if(!available.length)return win.showInformationMessage(t('Only the current account remains. Add or switch to another account first.','只剩当前账号。请先添加或切换到其他账号。'));
    const target=selected||await win.showQuickPick(available,{title:t('Remove a saved account from this PC','从这台电脑移除已保存的账号')});
    if(!target||!available.includes(target))return;
    const confirm=t('Remove from this PC','从本机移除');
    const answer=await win.showWarningMessage(
      t('Remove saved account '+target+'?','移除已保存的账号 '+target+'？'),
      {modal:true,detail:t('Close all windows and CLI sessions using this account first. Removes its local saved login, independent sign-in and usage snapshot. Keeps shared conversations and settings. This does not revoke online access.',
      '请先关闭使用该账号的所有窗口和命令行会话。将清除本机备份、独立窗口登录文件及额度快照，保留共享对话与设置。不会撤销在线授权。')},confirm);
    if(answer!==confirm)return;
    state=await store('remove',now,'',target);
    slots=slots.filter(s=>s!==target);
    warned='';
    render();
    try{
      await ctx.globalState?.update('quota.'+target,undefined);
      const order=settings().priority;
      if(Array.isArray(order)&&order.includes(target)){
        await v.workspace.getConfiguration('codexGlobal').update('priority',order.filter(x=>x!==target),v.ConfigurationTarget.Global);
      }
    }catch{
      return win.showWarningMessage(t('Login removed. Check cached usage and account priority settings.','登录已移除，请检查额度缓存与账号优先级设置。'));
    }
    win.showInformationMessage(t('Removed local login for '+target+'.','已移除账号 '+target+' 的本机登录。'));
  }
  const offer=()=>dashboard.recommend(rows(),settings().strategy,state[0]);
  function notifyLow(){
    const prefs=settings();
    if(!prefs.alerts||!state||stale||disposed||checking||unconfirmed||!win.state?.focused)return;
    const all=rows(),cur=all.find(r=>r.slot===state[0]);
    if(!cur?.low){warned='';return;}
    const best=dashboard.recommend(all,prefs.strategy,cur.slot);
    const key=cur.alertKey;
    if(warned?.key===key&&(warned.target||!best))return;
    const notice=warned={key,target:best?.slot};
    const view=t('View usage','查看额度');
    const accept=best&&mode.id&&!legacy?t('Switch this window to ','当前窗口切换到 ')+best.slot+t(' and reload',' 并重载'):null;
    const message=dashboard.warning(cur,best,accept);
    const source=state;
    win.showWarningMessage(message,...(accept?[accept,view]:[view])).then(answer=>{
      if(disposed)return;
      if(answer===view)return v.commands.executeCommand('codexGlobal.accounts.focus');
      if(accept&&answer===accept&&!busy&&!stale&&source===state&&!unconfirmed&&warned===notice)
        return choose(false,false,true,best.slot,{key,source,label:best.label});
    }).catch(e=>win.showErrorMessage('Codex · '+e.message));
  }
  async function sample(slot,dir,verify){
    const ext=v.extensions.getExtension('openai.chatgpt');
    const cli=ext&&path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
    if(!cli||!fs.existsSync(cli))throw Error(t('The official CLI was not found.','未找到官方 CLI。'));
    const before=await verify();
    if(stale||before[0]!==slot)throw Error(t('Sign-in changed. Reopen the menu.','登录状态变化，请重新打开菜单。'));
    const result=await quota.query(cli,dir);
    if(stale||disposed||before!==await verify())throw Error(t('The account changed. Usage results were discarded.','账号已改变，已丢弃查询结果。'));
    const dest=sampleFile(slot),tmp=dest+'.'+require('node:crypto').randomUUID()+'.tmp';
    await fs.promises.writeFile(tmp,JSON.stringify({...result,revision:before}),{flag:'wx'});
    await fs.promises.rename(tmp,dest);

    render();
    if(slot===state[0]&&!busy)notifyLow();
  }
  let inflight;
  function refresh(){
    if(inflight)return inflight;
    inflight=sample(state[0],home,async()=>{
      const current=await store('status');
      if(current!==state)throw Error(t('Account changed. Refresh cancelled.','账号已变化，已取消刷新。'));
      return current;
    }).then(()=>{retryAfter=0;},e=>{
      retryAfter=Date.now()+Math.max(1,settings().minutes)*60000;
      throw e;
    }).finally(()=>{inflight=undefined;});
    return inflight;
  }
  async function refreshAll(){
    if(slots.length>1&&!await win.showWarningMessage(t('Refresh usage for all accounts?','刷新所有账号的额度？'),{modal:true,detail:t('The official CLI checks each account in turn. Other sign-ins are stored in local independent folders. The active account stays the same.','将依次调用官方 CLI。备用账号会按独立窗口的方式在本机用户目录保存登录文件。不会切换当前账号。')},t('Refresh all','刷新全部')))return;
    const failed=[];
    await win.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:t('Refreshing Codex usage','刷新 Codex 额度')},async(progress,token)=>{
      for(const slot of slots){
        if(token.isCancellationRequested||disposed||stale)break;
        progress.report({message:t('Account ','账号 ')+slot});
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
    if(failed.length)win.showWarningMessage(t('Check sign-in for these accounts after a refresh or sync failure: ','部分账号刷新或同步失败，请检查登录状态。账号 ')+failed.join(t(', ','、')));
    await v.commands.executeCommand('codexGlobal.accounts.focus');
  }
  function render(){
    redraw();
    if(unconfirmed)return;
    if(checking){bar.text=t('$(sync~spin) Codex · Checking account','$(sync~spin) Codex · 核对账号');bar.command='codexGlobal.follow';bar.show();return;}
    bar.command='codexGlobal.choose';
    bar.text=busy?'$(sync~spin) Codex':stale?t('$(refresh) Codex · Reload required','$(refresh) Codex · 需重载'):state?'$(account) Codex · '+state[0]:t('$(account) Codex · Switch','$(account) Codex · 切换');
    if(fixed&&!busy&&!stale)bar.text=state?t('$(pin) Codex · Window ','$(pin) Codex · 独立 ')+fixed:t('$(sync~spin) Codex · Checking account','$(sync~spin) Codex · 核对账号');
    bar.tooltip=details()+t('\nSwitch account · Ctrl+Alt+Shift+G','\n切换账号 · Ctrl+Alt+Shift+G');
    if(state&&!busy&&!stale){
      const sample=get(state[0]);
      if(sample)bar.text+=quota.planSuffix(sample)+' · '+quota.describe(sample);
    }
    bar.show();
  }
  function reload(){return v.commands.executeCommand('workbench.action.reloadWindow');}
  function invalidate(){
    if(stale)return;
    stale=true; render();
    win.showWarningMessage(t('Another window switched accounts. Finish your tasks and reload before sending messages.','Codex 登录已在其他窗口切换。请结束旧任务并重载此窗口，再发送消息。'),t('Reload window','重载窗口')).then(r=>{if(r)reload();});
  }
  async function choose(toggle,usageOnly=false,pinOnly=false,selected,action){
    if(unconfirmed||checking)return follow();
    if(busy)return;
    if(stale){if(await win.showInformationMessage(t('Reload to use the latest account.','重载后使用最新账号。'),{modal:true},t('Reload window','重载窗口')))return reload();return;}
    let refreshed=false;
    busy=true;render();
    try {
      if(v.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux')||custom(v.workspace.getConfiguration('chatgpt').get('cliExecutable')))throw new Error(t('Switching is unavailable with WSL or a custom CLI.','当前配置使用 WSL 或自定义 CLI，切换已暂停。'));
      if(!fs.existsSync(path.join(home,'auth.json')))throw new Error(t('Sign in to the official Codex extension with file storage first.','请先在官方 Codex 插件登录账号 A，需使用本地文件存储。'));
      const now=await store('status');
      if(state && state[0]!==now[0]){invalidate();return;}
      state=now;
      await list();
      if(selected&&!slots.includes(selected))throw Error(t('The account list changed.','账号列表已变化。'));
      if(action==='remove')return await removeSaved(now,selected);
      if(action==='all'){await refreshAll();refreshed=true;return;}
      if(action==='priority')return await priority();
      if(fixed&&action==='add')throw Error(t('Add accounts from a window that follows the global account.','请从跟随全局的窗口添加账号。'));
      let adding=!fixed&&(slots.length===1||action==='add');
      let next=selected||slots[(slots.indexOf(now[0])+1)%slots.length];
      const title=adding?t('Add and switch to a new account','添加并切换到新账号'):slots.length>2?t('Switch global account…','全局切换账号…'):t('Switch global account to ','全局切换到账号 ')+accountLabel(next);
      async function pickSlot(label,allowCurrent){
        if(selected)return selected;
        const items=rows().filter(r=>allowCurrent||r.slot!==now[0]).map(r=>({
          label:t('Account ','账号 ')+r.label+(r.recommended?t(' · Recommended',' · 推荐'):'')+(r.slot===now[0]?t(' · Current',' · 当前'):''),
          description:r.desc,detail:r.detail,slot:r.slot
        }));
        if(items.length===1)return items[0].slot;
        return (await win.showQuickPick(items,{title:label}))?.slot;
      }
      const fromAlert=action&&typeof action==='object';
      let recommended=action==='recommended'||fromAlert;
      function checkRecommendation(){
        const all=rows(),current=all.find(r=>r.slot===now[0]);
        const best=dashboard.recommend(all,settings().strategy,now[0]);
        if(disposed||stale||state!==now||best?.slot!==selected||
          (fromAlert&&(best.label!==action.label||!settings().alerts||!current?.low||current.alertKey!==action.key||action.source!==now)))
          throw Error(t('Recommendation changed. Check usage again.','推荐结果已变化，请重新查看额度。'));
      }
      if(recommended){
        if(!fromAlert)selected=offer()?.slot;
        if(!selected)return win.showInformationMessage(t('No other account has fresh usage above its thresholds. Refresh all accounts to compare.','暂无其他账号的额度数据有效且高于各周期阈值，请刷新全部账号后再试。'));
        checkRecommendation();
        return await switchHere();
      }
      if(usageOnly){
        await v.commands.executeCommand('codexGlobal.accounts.focus');
        await refresh();refreshed=true;return;
      }
      if(pinOnly||fixed&&toggle)return await switchHere();
      async function switchHere(){
        if(legacy)return follow();
        if(adding)throw Error(t('Add another account in a global window first.','请先在全局窗口添加另一个账号。'));
        if(!mode.id)throw Error(t('Open a local project in a regular window.','请从普通窗口打开本地项目。'));
        const slot=await pickSlot(t('Which account should this window use?','当前窗口独立使用哪个账号？'),!fixed);
        if(!slot)return;
        if(!fromAlert&&!await win.showWarningMessage(t('Use account '+slot+' in this window only?','仅将当前窗口切换到独立账号 '+slot+'？'),{modal:true,detail:t('Finish running tasks first. This window will reload with the saved login and shared conversations and skills. Fully quitting VS Code resets this choice.','请先结束任务。将复用本机登录、共享对话和技能，并重载当前窗口。完全退出 VS Code 后恢复全局账号。')},t('Switch and reload','切换并重载')))return;
        if(recommended)checkRecommendation();
        const dir=pin.layout(root,slot).dir;
        await pin.prepare(root,dir);
        const kept=await inline.inherit(root,dir);
        if(kept.length)win.showWarningMessage(t('Kept local changes to ','保留独立目录已修改的文件 ')+kept.join(t(', ','、')));
        await store('reuse',slot);
        await store('verify',slot,dir);
        if(recommended){
          if(await store('status')!==now)throw Error(reasons.changed);
          checkRecommendation();
        }
        await mode.switchTo(slot);
      }
      if(selected){
        const pick=await win.showQuickPick([
          ...!fixed&&selected!==now[0]?[{label:t('Switch globally to ','全局切换到 ')+selected}]:[],
          ...!legacy&&!adding&&selected!==fixed?[{label:t('Use in this window only: ','当前窗口独立使用 ')+selected,pin:true}]:[],
          {label:t('Make first choice','设为第一优先账号'),priority:true},
          {label:t('Refresh all accounts','刷新全部账号额度'),all:true},
          ...!fixed&&selected!==now[0]?[{label:t('$(trash) Remove saved account…','$(trash) 移除已保存的账号…'),remove:true}]:[]
        ],{title:t('Account ','账号 ')+accountLabel(selected)+' · '+quota.describe(get(selected),true)});
        if(!pick)return;
        if(pick.remove)return await removeSaved(now,selected);
        if(pick.priority)return await priority(selected);
        if(pick.all){await refreshAll();refreshed=true;return;}
        if(pick.pin)return await switchHere();
      }else if(!toggle&&!action){
        const suggestion=mode.id&&!legacy?offer():undefined;
        const pick=await win.showQuickPick([
          ...suggestion?[{label:t('$(star-full) Recommended for this window','$(star-full) 当前窗口使用推荐账号'),description:suggestion.label,recommend:true}]:[],
          ...fixed?[]:[{label:title,description:t('Current account ','当前账号 ')+accountLabel(now[0])}],
          ...adding||legacy?[]:[{label:t('$(pin) Switch only this window','$(pin) 当前窗口独立切换账号'),description:t('Reload in place and keep your VS Code setup','原窗口重载，保留 VS Code 环境'),pin:true}],
          ...live&&mode.id&&!fixed&&slots.length>1?[{label:t('$(arrow-swap) Enable live switching (experimental)','$(arrow-swap) 启用免重载切换（实验）'),description:t('One setup reload','首次启用需重载一次'),preview:true}]:[],
          ...mode.slot?[{label:t('$(sync) Follow the global account','$(sync) 当前窗口恢复跟随全局账号'),follow:true}]:[],
          {label:t('$(refresh) Refresh all accounts','$(refresh) 刷新全部账号额度'),all:true},
          {label:t('$(list-ordered) Set account priority','$(list-ordered) 调整账号优先级'),priority:true},
          ...fixed||slots.length<2?[]:[{label:t('$(trash) Remove saved account…','$(trash) 移除已保存的账号…'),remove:true}],
          ...fixed||adding||slots.length>=26?[]:[{label:t('$(add) Add and switch to a new account','$(add) 添加并切换到新账号'),add:true}]
        ],{title:fixed?t('Codex · Window account ','Codex · 固定账号 ')+accountLabel(fixed):t('Codex · Global account','Codex · 本机全局账号')});
        if(!pick)return;
        if(pick.remove)return await removeSaved(now);
        if(pick.priority)return await priority();
        if(pick.all){await refreshAll();refreshed=true;return;}
        if(pick.preview)return await v.commands.executeCommand('codexGlobal.liveEnable');
        if(pick.recommend){
          selected=offer()?.slot;
          if(!selected||accountLabel(selected)!==pick.description)throw Error(reasons.changed);
          recommended=true;
          return await switchHere();
        }
        if(pick.add)adding=true;
        if(pick.follow)return await follow();
        if(pick.pin)return await switchHere();
      }
      if(adding&&slots.length>=26)throw Error(t('You can save up to 26 accounts.','已达到 26 个账号上限。'));
      if(!adding&&!selected&&slots.length>2){
        next=await pickSlot(t('Which global account should be used?','全局切换到哪个账号？'),false);
        if(!next)return;
      }
      const confirm=await win.showWarningMessage(adding?t('Add and switch to a new account?','添加并切换到新账号？'):t('Switch global account to ','全局切换到账号 ')+next+t('?','？'),{modal:true,detail:t('Finish tasks in global windows first. This updates the shared sign-in and reloads this window. Reload other global windows manually. Independent windows keep their accounts. Local history is shared.','请先结束跟随全局的 Codex 任务。将更新本机共享登录并重载当前窗口。其他全局窗口需各自重载，独立窗口保留原账号。各账号共用本地历史。')},t('Continue','继续'));
      if(!confirm)return;
      try{await refresh();}catch{win.showWarningMessage(t('Could not refresh usage. Keeping the last snapshot.','当前账号额度未刷新，将保留上一次采样。'));}
      state=adding?await login(now):await store('switch',now,'',next);
      try{await refresh();}catch{win.showWarningMessage(t('Switched accounts. Usage will refresh after reload.','换号已完成，新账号额度采样失败，重载后将重试。'));}
      stale=true;
      await reload();
    }catch(e){win.showErrorMessage('Codex · '+e.message);}
    finally{busy=false;render();if(pending)await checkChange();if(refreshed)notifyLow();}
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
      state=now;await list();render();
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
      blocked(t('Independent login file removed','独立账号登录文件已移除'));return;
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
  ctx.subscriptions.push(bar,{dispose:()=>{disposed=true;fs.unwatchFile(vault,watch);}},
    v.commands.registerCommand('codexGlobal.recommended',()=>choose(false,false,true,null,'recommended')),
    v.commands.registerCommand('codexGlobal.preferences',()=>v.commands.executeCommand('workbench.action.openSettings','@ext:AIZ2201.codex-switchboard')),
    v.commands.registerCommand('codexGlobal.sandbox',()=>checkSandbox().catch(e=>win.showErrorMessage(e.message))),
    v.commands.registerCommand('codexGlobal.remove',()=>choose(false,false,false,null,'remove')),
    v.commands.registerCommand('codexGlobal.add',()=>choose(false,false,false,null,'add')),
    v.commands.registerCommand('codexGlobal.priority',()=>choose(false,false,false,null,'priority')),
    v.commands.registerCommand('codexGlobal.refreshAll',()=>choose(false,false,false,null,'all')),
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
      if(custom(cfg.get('cliExecutable'))||cfg.get('runCodexInWindowsSubsystemForLinux'))return;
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
    }),v.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('codexGlobal')){warned='';render();if(!busy)notifyLow();}}));
  }
  v.commands.executeCommand('setContext','codexGlobal.independent',!!fixed);
  v.commands.executeCommand('setContext','codexGlobal.ready',true);
  render();
  async function initial(){
    if(mode.dir){
      try{
        if(!await mode.finish()){
          if(mode.attempt)throw Error(t('Codex started first. Could not confirm the independent account','官方扩展提前启动，未确认独立账号'));
          await mode.switchTo(mode.slot,1);
          return;
        }
        state=await store('status');
        checking=false;
        render();
      }catch(e){blocked(e.message);return;}
    }else if(mode.pending)await mode.finish();
    if(hasVault){await checkChange();render();}
    if(!ctx.globalState||!state||busy||disposed||stale)return;
    const cached=get(state[0]);
    if(mode.pending||fixed||!cached?.planType||cached?.revision!==state||Date.now()-cached.at>300000)refresh().catch(()=>{});
    else notifyLow();
  }
  if(mode.pending){initial().catch(e=>win.showErrorMessage(e.message));return;}
  return initial();
};
