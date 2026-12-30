'use strict';
const {t}=require('./locale');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const pin=require('./pinned');
const key='inline.v1';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');

// Activation can still be in progress while Extension.isActive is false.
// Only inspect activation markers in this host's own log, never message logs.
async function confirmOrder(ctx){
  const file=path.join(ctx.logUri.fsPath,'..','exthost.log');
  for(let i=0;i<6;i++){
    await pause(250);
    const handle=await fs.promises.open(file,'r');
    try{
      const {size}=await handle.stat();
      const buf=Buffer.alloc(Math.min(size,512*1024));
      await handle.read(buf,0,buf.length,size-buf.length);
      const text=buf.toString();
      const pos=text.lastIndexOf('Extension host with pid '+process.pid+' started');
      if(pos<0)continue;
      const part=text.slice(pos).toLowerCase();
      const first=part.indexOf('_doactivateextension '+ctx.extension.id.toLowerCase()+',');
      const second=part.indexOf('_doactivateextension openai.chatgpt,');
      if(first>=0&&second>=0)return first<second;
    }finally{await handle.close();}
  }
  throw Error(t('Cannot confirm activation order. Check VS Code logging','无法确认扩展启动顺序，请检查 VS Code 日志级别'));
}

// The log directory identifies this window within this run of VS Code. Do not
// bind an account permanently to a folder or store the choice in the project.
function windowId(ctx,root){
  const log=ctx.logUri?.fsPath;
  if(!log||!ctx.storageUri||!ctx.workspaceState)return;
  const match=log.match(/^(.*[\\/]window\d+)[\\/]exthost[\\/]/i);
  if(match)return hash(match[1].toLowerCase()+'|'+root.toLowerCase());
}
function start(v,ctx,root){
  const id=windowId(ctx,root);
  const saved=id&&ctx.workspaceState.get(key);
  const record=saved?.id===id?saved:undefined;
  const slot=typeof record?.slot==='string'&&/^[A-Z]$/.test(record.slot)?record.slot:undefined;
  const run=(...args)=>v.commands.executeCommand(...args);
  const save=value=>ctx.workspaceState.update(key,value);
  async function switchTo(target,attempt=0){
    if(!id)throw Error(t('Open a folder or saved workspace in a local window.','请在普通本地窗口打开文件夹或已保存的工作区。'));
    const prior=ctx.workspaceState.get(key);
    if(attempt){
      await run('chatgpt.openSidebar');
      await pause(1600);
    }
    await run('workbench.action.closeAuxiliaryBar');
    await pause(500);
    await save({id,slot:target||null,pending:true,attempt});
    try{await run('workbench.action.reloadWindow');}
    catch(e){
      // The IPC request is normally canceled while the extension host exits.
      if(e.name==='Canceled'||e.message==='Canceled')return;
      await save(prior);throw e;
    }
  }
  const mode={id,slot,switchTo,pending:record?.pending,attempt:record?.attempt};
  if(!slot)return {...mode,finish:async()=>{
    if(record?.pending){await save(undefined);await run('chatgpt.openSidebar');}
  }};
  const dir=pin.layout(root,slot).dir;
  const problem=!fs.existsSync(path.join(dir,'auth.json'))?t('Missing independent login','独立登录文件缺失'):
    !fs.existsSync(path.join(dir,'config.toml'))?t('Missing independent configuration','独立配置缺失'):
    !v.extensions.getExtension('openai.chatgpt')?t('Official extension not found','未找到官方扩展'):
    v.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux')||
    (v.workspace.getConfiguration('chatgpt').get('cliExecutable')&&!require('./live').own(v.workspace.getConfiguration('chatgpt').get('cliExecutable')))?t('WSL and custom CLIs are unsupported','不能使用 WSL 或自定义 CLI'):null;
  // isActive alone can still be false during an in-progress activation.
  // Never accept an unplanned reload as successful without a clean restart.
  if(problem||!record.pending||v.extensions.getExtension('openai.chatgpt').isActive){
    return {...mode,blocked:problem||t('The independent account needs to restart','需要重新初始化独立账号'),repair:!problem&&!record.attempt,
      retry:()=>switchTo(slot,1)};
  }
  process.env.CODEX_HOME=dir;
  process.env.CODEX_SQLITE_HOME=root;
  return {...mode,dir,finish:async()=>{
    await run('chatgpt.openSidebar');
    if(!await confirmOrder(ctx))return false;
    await save({id,slot});
    return true;
  }};
}

// Shared directories use NTFS junctions. Preserve pre-existing content from
// the old, standalone window in a backup before linking a standard folder.
async function inherit(root,dir){
  const p=fs.promises;
  const stamp=path.join(dir,'codex-switch.inherit.json');
  const previous=fs.existsSync(stamp)?JSON.parse(await p.readFile(stamp,'utf8')):{};
  const next={...previous},kept=[];
  for(const name of ['config.toml','AGENTS.md','AGENTS.override.md']){
    const src=path.join(root,name),dst=path.join(dir,name);
    if(!fs.existsSync(src))continue;
    const original=await p.readFile(src);
    const data=name==='config.toml'?require('./sandbox').preferNative(original):original;
    if(name==='config.toml'&&/^\s*cli_auth_credentials_store\s*=\s*["'](?!file["'])/m.test(data.toString()))
      throw Error(t('Window switching requires file-based sign-in.','独立切换仅支持文件登录模式。'));
    if(fs.existsSync(dst)){
      if((await p.lstat(dst)).isSymbolicLink())throw Error(t('Unexpected independent configuration path.','独立配置路径异常。'));
      const current=await p.readFile(dst);
      if(current.equals(data)){next[name]=hash(data);continue;}
      if(previous[name]!==hash(current)&&!(name==='config.toml'&&!previous[name]&&current.toString().trim()==='cli_auth_credentials_store = "file"')){
        kept.push(name);continue;
      }
    }
    const tmp=dst+'.'+crypto.randomUUID()+'.tmp';
    await p.writeFile(tmp,data,{flag:'wx'});
    await p.rename(tmp,dst);
    next[name]=hash(data);
  }
  await p.writeFile(stamp,JSON.stringify(next));
  for(const name of ['skills','rules','plugins','attachments','generated_images']){
    const src=path.join(root,name),dst=path.join(dir,name);
    if(!fs.existsSync(src))continue;
    let backup;
    if(fs.existsSync(dst)){
      if(await p.realpath(src)===await p.realpath(dst))continue;
      const stat=await p.lstat(dst);
      if(!stat.isDirectory()||stat.isSymbolicLink())throw Error(t('Unexpected folder target: ','目录指向异常 ')+name);
      backup=dst+'.before-inline-'+Date.now();
      await p.rename(dst,backup);
    }
    try{await p.symlink(src,dst,'junction');}
    catch(e){if(backup)await p.rename(backup,dst);throw e;}
  }
  return kept;
}
module.exports={start,inherit,windowId};
