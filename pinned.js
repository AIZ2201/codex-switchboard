'use strict';
const {t}=require('./locale');
const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const crypto=require('node:crypto');
const p=fs.promises;
function layout(root,slot){
  if(typeof slot!=='string'||!/^[A-Z]$/.test(slot))throw Error(t('Invalid account','无效账号'));
  const key=crypto.createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0,16);
  const base=path.join(process.env.LOCALAPPDATA,'CodexWindowAccounts',key,slot);
  return {base,dir:path.join(base,'home'),data:path.join(base,'data'),extensions:path.join(base,'extensions')};
}
async function prepare(root,dir){
  await p.mkdir(dir,{recursive:true});
  if((await p.lstat(dir)).isSymbolicLink())throw Error(t('Unexpected independent home path','独立目录路径异常'));
  for(const name of ['sessions','archived_sessions','thread-writer-locks']){
    const src=path.join(root,name),dst=path.join(dir,name);
    await p.mkdir(src,{recursive:true});
    try{await p.symlink(src,dst,'junction');}catch(e){if(e.code!=='EEXIST')throw e;}
    if(await p.realpath(src)!==await p.realpath(dst))throw Error(t('Conversation folders do not match. Cancelled.','对话目录不匹配，已取消。'));
  }
  const config=path.join(dir,'config.toml');
  if(!fs.existsSync(config))await p.writeFile(config,'cli_auth_credentials_store = "file"\n',{flag:'wx'});
}
function environment(root,dir,slot){
  const env={...process.env};
  for(const k of Object.keys(env))if(/^(VSCODE_|CODEX_|OPENAI_|ELECTRON_|NODE_OPTIONS$|NODE_TLS_REJECT_UNAUTHORIZED$)/i.test(k))delete env[k];
  return {...env,CODEX_HOME:dir,CODEX_SQLITE_HOME:root,CODEX_SWITCH_ROOT:root,CODEX_SWITCH_SLOT:slot};
}
async function installCopy(ext,dir,signal){
  signal.throwIfAborted();
  const name=ext.id+'-'+ext.packageJSON.version;
  const dest=path.join(dir,name);
  if(fs.existsSync(path.join(dest,'package.json')))return;
  await p.mkdir(dir,{recursive:true});
  const staging=await p.mkdtemp(path.join(path.dirname(dir),'staging-'));
  try{
    await p.cp(ext.extensionPath,staging,{recursive:true,filter:()=>{signal.throwIfAborted();return true;}});
    signal.throwIfAborted();
    await p.rename(staging,dest);
  } catch(e){
    await p.rm(staging,{recursive:true,force:true});throw e;
  }
}
async function open(v,ctx,root,slot,store,setOpening){
  const w=v.window,ws=v.workspace;
  const target=ws.workspaceFile??ws.workspaceFolders?.[0]?.uri;
  if(target?.scheme!=='file')throw Error(t('Open a local folder or save your workspace first.','请先打开本地项目或保存工作区。'));
  const ext=v.extensions.getExtension('openai.chatgpt');
  if(!ext)throw Error(t('The official extension was not found.','找不到官方扩展。'));
  const {dir,data,extensions}=layout(root,slot);
  const env=environment(root,dir,slot);
  const auth=path.join(dir,'auth.json');
  const ok=await w.showWarningMessage(t('Use account ','用独立账号 ')+slot+t(' in a separate window?',' 打开当前项目？'),{modal:true,detail:t('Reuse saves and syncs a local copy of your login. Separate sign-in opens a browser. Save files and finish tasks first. Both accounts can read local history.','默认复用已保存登录，在本机独立目录保存登录文件并同步刷新。独立验证可使用单独的浏览器登录。请先保存文件并结束原对话任务，两个账号可读共享的本地历史。')},t('Reuse sign-in','复用登录'),t('Sign in separately','独立验证'));
  if(!ok)return;
  const controller=new AbortController();
  const signal=controller.signal;
  setOpening(controller);
  await w.withProgress({location:v.ProgressLocation.Notification,cancellable:true,title:t('Preparing window ','准备独立窗口 ')+slot},async(progress,token)=>{
    const listener=token.onCancellationRequested(()=>controller.abort());
    try{
    if(token.isCancellationRequested)controller.abort();
    signal.throwIfAborted();
    await prepare(root,dir);
    signal.throwIfAborted();
    let tmp;
    try {
    const manual=ok===t('Sign in separately','独立验证');
    if(manual){
      progress.report({message:t('Sign in using the browser or select Cancel','请在浏览器登录，放弃登录请点取消')});
      const cli=path.join(ext.extensionPath,'bin',process.arch==='arm64'?'windows-aarch64':'windows-x86_64','codex.exe');
      tmp=await p.mkdtemp(path.join(path.dirname(dir),'login-'));
        await p.writeFile(path.join(tmp,'config.toml'),'cli_auth_credentials_store = "file"\n');
        const loginEnv={...env,CODEX_HOME:tmp};delete loginEnv.CODEX_SQLITE_HOME;
        signal.throwIfAborted();
        await new Promise((resolve,reject)=>{
          const child=cp.spawn(cli,['login'],{env:loginEnv,cwd:tmp,windowsHide:true,stdio:'ignore',timeout:300000});
          const stop=()=>{if(child.exitCode===null && !child.killed)child.kill();};
          signal.addEventListener('abort',stop,{once:true});
          child.once('error',err=>{signal.removeEventListener('abort',stop);reject(err);});
          child.once('close',code=>{
            signal.removeEventListener('abort',stop);
            if(signal.aborted)return reject(signal.reason);
            if(code===0)return resolve();
            reject(Error(t('Independent sign-in timed out or did not complete.','独立登录未完成或已超时。')));
          });
        });
        signal.throwIfAborted();
        await store('verify',slot,tmp);
    }
    progress.report({message:t('Preparing extensions','正在准备扩展')});
    await installCopy(ext,extensions,signal);
    await installCopy(ctx.extension,extensions,signal);
    await p.mkdir(path.join(data,'User'),{recursive:true});
    const settings=path.join(data,'User','settings.json');
    if(!fs.existsSync(settings))await p.writeFile(settings,JSON.stringify({'window.title':t('[Window ','[独立 ')+slot+'] ${rootName} - ${appName}','chatgpt.openOnStartup':true}),{flag:'wx'});
    signal.throwIfAborted();
    listener.dispose();
    setOpening(undefined);
    if(tmp){
      await p.rename(path.join(tmp,'auth.json'),auth);
      await p.rm(path.join(dir,'codex-switch.sync'),{force:true});
    }else await store('reuse',slot);
    const child=cp.spawn(process.execPath,['--user-data-dir',data,'--extensions-dir',extensions,'--new-window',target.fsPath],{env,cwd:dir,detached:true,stdio:'ignore'});
    await new Promise((resolve,reject)=>{child.once('error',reject);child.once('spawn',resolve);});
    child.unref();
    }finally{if(tmp)await p.rm(tmp,{recursive:true,force:true,maxRetries:4});}
    }finally{listener.dispose();}
  });
}
module.exports={layout,prepare,environment,open};
