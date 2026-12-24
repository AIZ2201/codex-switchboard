'use strict';
const {t}=require('./locale');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const readline=require('node:readline');

// Limit automatic changes to ordinary inherited TOML. Avoid parsing arbitrary
// inline tables, dotted keys, quoted keys, and multiline strings by guessing.
function preferNative(data){
  const text=data.toString('utf8');
  if(text.startsWith("\uFEFF")||!Buffer.from(text).equals(data)||/"""|'''|^\s*["']|^\s*features\s*[.=]|^\s*\[\s*["']|prefer_mxc/m.test(text))return data;
  const section=text.split(/^[ \t]*\[windows\][ \t]*(?:#[^\r\n]*)?\r?$/m)[1]?.split(/^[ \t]*\[/m)[0];
  if(!section||!/^[ \t]*sandbox[ \t]*=[ \t]*["']elevated["'][ \t]*(?:#[^\r\n]*)?\r?$/m.test(section))return data;
  const nl=text.includes('\r\n')?'\r\n':'\n';
  const header=/^[ \t]*\[features\][ \t]*(?:#[^\r\n]*)?(?=\r?$)/m;
  const line='prefer_mxc = true';
  if(header.test(text))return Buffer.from(text.replace(header,m=>m+nl+line));
  if(/^\s*\[\[?\s*features\b/m.test(text))return data;
  return Buffer.from(text+(text.endsWith('\n')?'':nl)+'[features]'+nl+line+nl);
}

// Migrate only a byte-for-byte inherited, unmodified per-slot configuration.
// Never copy setup markers, sandbox credentials, ACLs or approval settings.
async function upgrade(root,dir){
  const p=fs.promises;
  const config=path.join(dir,'config.toml'),stamp=path.join(dir,'codex-switch.inherit.json');
  const source=path.join(root,'config.toml');
  if(![config,stamp,source].every(f=>fs.existsSync(f)))return false;
  if((await p.realpath(dir)).toLowerCase()===(await p.realpath(root)).toLowerCase())throw Error(t('Invalid independent home','独立目录无效'));
  for(const f of [config,stamp,dir])if((await p.lstat(f)).isSymbolicLink())throw Error(t('Unexpected configuration path','独立配置路径异常'));
  const current=await p.readFile(config),next=preferNative(current);
  if(current.equals(next)||!current.equals(await p.readFile(source)))return false;
  const manifest=await p.readFile(stamp),meta=JSON.parse(manifest.toString('utf8'));
  const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
  if(meta['config.toml']!==hash(current))return false;
  const nonce=crypto.randomUUID(),a=config+'.'+nonce+'.tmp',b=stamp+'.'+nonce+'.tmp';
  meta['config.toml']=hash(next);
  try{
    await p.writeFile(a,next,{flag:'wx'});
    await p.writeFile(b,JSON.stringify(meta),{flag:'wx'});
    if(!current.equals(await p.readFile(config))||!manifest.equals(await p.readFile(stamp)))throw Error(t('Configuration changed. Try again.','配置已变化，请重试。'));
    await p.rename(a,config);
    await p.rename(b,stamp);
    return true;
  }finally{
    for(const f of [a,b])await p.unlink(f).catch(()=>{});
  }
}

// Report the backend's setup status, never infer workspace write access from it.
function readiness(cli,home,cwd){
  return new Promise((resolve,reject)=>{
    const env={...process.env,CODEX_HOME:home};
    for(const key of ['OPENAI_API_KEY','CODEX_API_KEY','CODEX_ACCESS_TOKEN'])delete env[key];
    const child=spawn(cli,['-c','features.windows_sandbox_service=true','app-server','--stdio'],
      {env,cwd,windowsHide:true,stdio:['pipe','pipe','ignore']});
    const lines=readline.createInterface({input:child.stdout});
    const timer=setTimeout(()=>finish(),12000);
    let done=false;
    function finish(status){
      if(done)return;
      done=true;clearTimeout(timer);lines.close();child.stdin.end();
      if(child.exitCode===null)child.kill();
      if(status)resolve(status);
      else reject(Error(t('Unable to check the sandbox. Check the installed Codex version.','无法读取沙箱状态，请检查官方 Codex 扩展版本。')));
    }
    child.on('error',()=>finish());child.on('close',()=>finish());
    child.stdin.on('error',()=>finish());
    const send=m=>child.stdin.write(JSON.stringify(m)+'\n');
    lines.on('line',line=>{
      if(done)return;
      let m;try{m=JSON.parse(line);}catch{return;}
      if(m.method)return;
      if(m.error)return finish();
      if(m.id===1){
        send({method:'initialized'});
        send({id:2,method:'windowsSandbox/readiness',params:null});
      }else if(m.id===2){
        const value=m.result?.status;
        finish(['ready','notConfigured','updateRequired'].includes(value)?value:undefined);
      }
    });
    send({id:1,method:'initialize',params:{clientInfo:{name:'local_codex_sandbox_check',version:'1.0.0'},capabilities:{experimentalApi:true}}});
  });
}
module.exports={preferNative,upgrade,readiness};
