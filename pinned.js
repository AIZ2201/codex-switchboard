'use strict';
const {t}=require('./locale');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const p=fs.promises;
function layout(root,slot){
  if(typeof slot!=='string'||!/^[A-Z]$/.test(slot))throw Error(t('Invalid account','无效账号'));
  const key=crypto.createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0,16);
  const base=path.join(process.env.LOCALAPPDATA,'CodexWindowAccounts',key,slot);
  return {base,dir:path.join(base,'home')};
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
module.exports={layout,prepare};
